import 'server-only';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  getFeatureRegistry,
  compactFeatureRegistry,
  restoreFeatureRegistry,
} from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureRegistry.utils';
import { researchFeatureVersion } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/contextMeasurements.utils';
import { ResearchDataError } from '../researchDataError';
import { digest, readSource } from '../probabilistic/receipts.repository';
import { runResearchConnectionOperation } from '../research.connection';

// Only the offline worker writes this derived store. One vector is shared
// across a checkpoint's heads. The immutable notes contain no outcome data.
const schema = `CREATE TABLE IF NOT EXISTS feature_intelligence_pages (
  page TEXT PRIMARY KEY, as_of INTEGER NOT NULL, checksum TEXT NOT NULL, payload BLOB NOT NULL
)`;
const keyOf = (page, text) => digest(page + '\n' + text);
const projectionKey = (hash) => researchFeatureVersion + ':' + hash;
export const projectionReader = async (client) => {
  const { rows } = await client.execute(
    "SELECT 1 FROM sqlite_master WHERE name='feature_intelligence_pages'",
  );
  return async (hashes) => {
    const values = new Map();
    if (!rows.length) return values;
    for (let offset = 0; offset < hashes.length; offset += 64) {
      const args = hashes.slice(offset, offset + 64).map(projectionKey);
      const records = await client.execute({
        sql:
          'SELECT page,checksum,payload FROM feature_intelligence_pages WHERE page IN (' +
          args.map(() => '?').join(',') +
          ')',
        args,
      });
      for (const record of records.rows)
        values.set(
          record.page.slice(researchFeatureVersion.length + 1),
          decodePage(record.page, record),
        );
    }
    return values;
  };
};
const decodePage = (page, row) => {
  const text = gunzipSync(row.payload).toString();
  if (keyOf(page, text) !== row.checksum) throw new Error('Damaged feature evidence.');
  return JSON.parse(text);
};
const readPage = async (client, page, optional = false) => {
  const {
    rows: [row],
  } = await client.execute({
    sql: 'SELECT checksum,payload FROM feature_intelligence_pages WHERE page=?',
    args: [page],
  });
  if (!row) {
    if (optional) return null;
    throw new ResearchDataError('Feature evidence unavailable for this selection.', 404);
  }
  return decodePage(page, row);
};

const readFit = async (client, note) => {
  if (note.name) {
    const artifact = await readSource(client, note.artifactId);
    if (artifact.modelVersion !== note.version || artifact.publishedAt > note.decisionAt)
      throw new Error('Invalid checkpoint reference.');
    return artifact.checkpoints[note.checkpoint].models[note.name];
  }
  const {
    rows: [row],
  } = await client.execute({
    sql: `SELECT artifact FROM probabilistic_pretraining WHERE artifact_id=:id UNION ALL
      SELECT artifact FROM probabilistic_training WHERE artifact_id=:id`,
    args: { id: note.artifactId },
  });
  if (!row || digest(row.artifact) !== note.artifactId) throw new Error('Invalid fit reference.');
  return JSON.parse(row.artifact);
};

const readNote = async (client, id) => {
  const note = await readPage(client, 'note:' + id);
  if (note.id !== id) throw new Error('Mismatched issue reference.');
  const ref = await readPage(client, 'settled:' + id, true);
  const review = ref ? await readPage(client, 'review:' + ref) : null;
  let registry = null;
  if (note.explanation) {
    const features = await readPage(client, 'vector:' + note.vector);
    const model = await readFit(client, note);
    registry = getFeatureRegistry({
      model,
      receipt: note,
      name: note.name,
      features,
      decisionAt: note.decisionAt,
      contributions: note.explanation.terms,
    });
  }
  const events = note.eventRef ? await readPage(client, 'events:' + note.eventRef) : null;
  return { ...note, observedAt: note.decisionAt, registry, review, events };
};

export const readFeatureIntelligence = (client, { model, id } = {}) =>
  runResearchConnectionOperation(client, async () => {
    if (
      (model != null && id != null) ||
      (id != null && !/^[0-9a-f]{64}$/.test(id)) ||
      (model != null && !/^[a-zA-Z0-9.+_-]{1,120}$/.test(model))
    )
      throw new ResearchDataError('Invalid feature selection.');
    if (
      !(await client.execute("SELECT 1 FROM sqlite_master WHERE name='feature_intelligence_pages'"))
        .rows.length
    )
      return { asOf: null };
    if (id) return readNote(client, id);
    if (!model) return (await readPage(client, 'summary', true)) ?? { asOf: null };
    const page = await readPage(client, 'model:' + model);
    const research = page.researchKey
      ? await readPage(client, 'research:' + page.researchKey)
      : null;
    return { ...page, registry: restoreFeatureRegistry(page.registry), research };
  });

export const saveFeatureIntelligence = async (
  client,
  { summary, pages, research, calls, audit, projections },
) => {
  const start = performance.now();
  await client.execute(schema);
  const written = new Set();
  const known = new Map();
  const { asOf } = summary;
  const keys = [...pages.keys()].map((key) => 'model:' + key);
  keys.push('summary', ...[...research.keys()].map((key) => 'research:' + key));
  for (const call of calls) keys.push('note:' + call.id, 'settled:' + call.id);
  for (let i = 0; i < keys.length; i += 256) {
    const args = keys.slice(i, i + 256);
    const manifest = await client.execute({
      sql:
        'SELECT page,checksum FROM feature_intelligence_pages WHERE page IN (' +
        args.map(() => '?').join(',') +
        ')',
      args,
    });
    for (const row of manifest.rows) known.set(row.page, row.checksum);
  }
  let bytes = 0,
    writeMs = 0;
  // Small batches bound the writer lock and avoid a separate synchronous
  // commit for every record during an initial archive review.
  const batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const at = performance.now();
    const results = await client.batch(batch, 'write');
    writeMs += performance.now() - at;
    results.forEach(({ rowsAffected }, i) => {
      if (rowsAffected) {
        const [page, , , payload] = batch[i].args;
        bytes += payload.byteLength;
        written.add(page);
      }
    });
    batch.length = 0;
  };
  const put = async (page, value, immutable = false) => {
    if (written.has(page) || batch.some((item) => item.args[0] === page)) return;
    const text = JSON.stringify(value);
    const hash = keyOf(page, text);
    if (known.get(page) === hash) return;
    if (immutable && known.has(page)) throw new Error('Changed immutable explanation.');
    const payload = gzipSync(text, { level: 3 });
    batch.push({
      sql:
        `INSERT INTO feature_intelligence_pages(page,as_of,checksum,payload) VALUES(?,?,?,?)
        ON CONFLICT(page) DO ` +
        (immutable
          ? 'NOTHING'
          : `UPDATE SET as_of=excluded.as_of,checksum=excluded.checksum,payload=excluded.payload
        WHERE excluded.as_of>=feature_intelligence_pages.as_of`),
      args: [page, asOf, hash, payload],
    });
    if (batch.length === 16) await flush();
  };
  for (const [hash, features] of projections ?? []) await put(projectionKey(hash), features, true);
  for (const call of calls) {
    const { features, review, outcome, events, ...note } = call;
    if (!known.has('note:' + call.id)) {
      const vector = call.explanation ? digest(JSON.stringify(features)) : null;
      if (vector) await put('vector:' + vector, features, true);
      if (events) {
        note.eventRef = digest(JSON.stringify(events));
        await put('events:' + note.eventRef, events, true);
      }
      await put('note:' + call.id, { ...note, vector }, true);
    }
    const ref = review ? digest(JSON.stringify(review)) : null;
    const pointer = 'settled:' + call.id;
    if (known.get(pointer) !== keyOf(pointer, JSON.stringify(ref)) && (ref || known.has(pointer))) {
      if (ref) await put('review:' + ref, review, true);
      await put(pointer, ref);
    }
  }
  for (const [key, study] of research) await put('research:' + key, study);
  for (const [key, page] of pages) {
    if (key === 'archive') page.audit = audit;
    // Preserve access to issued calls after the 40-day checkpoint study rolls.
    if (key.startsWith('context-') && known.has('model:' + key)) {
      const prior = await readPage(client, 'model:' + key);
      const ids = new Set(page.predictions.map((item) => item.id));
      page.predictions.push(
        ...prior.predictions.filter(
          (item) => item.startsAt < summary.contextComparisonStart && !ids.has(item.id),
        ),
      );
    }
    await put('model:' + key, { ...page, registry: compactFeatureRegistry(page.registry) });
  }
  await put('summary', summary);
  await flush();
  return {
    pages: written.size,
    compressedBytes: bytes,
    writeMs,
    storageMs: performance.now() - start,
  };
};
