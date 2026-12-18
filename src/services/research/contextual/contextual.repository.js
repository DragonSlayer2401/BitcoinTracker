import 'server-only';
import { gzipSync, gunzipSync } from 'node:zlib';
import { BASELINE_FEATURES } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/training.config';
import { CONTEXT_FAMILIES } from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config';
import { buildContextForecast } from '@/features/Forecasting/features/ContextualForecast/utils/contextForecast.utils';
import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import {
  contextFeatureSchemaVersion,
  predictContextModels,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.utils';
import { digest, readSource, storeSource } from '../probabilistic/receipts.repository';
import {
  getResearchWriteTransaction,
  runResearchConnectionOperation,
} from '../research.connection';

const checksum = (row) =>
  digest(
    JSON.stringify([
      row.starts_at,
      row.checkpoint,
      row.provenance,
      row.decision_at,
      row.issued_at,
      row.recorded_at,
      row.schema_version,
      row.source_hash,
      row.artifact_id,
      row.history_hash,
      row.payload,
    ]),
  );

export const decodeContextSnapshot = (record) => {
  if (
    !record ||
    record.content_hash !== checksum(record) ||
    record.schema_version !== contextFeatureSchemaVersion
  )
    return null;
  const row = JSON.parse(record.payload);
  return validContextTiming(row) &&
    row.startsAt === record.starts_at &&
    row.checkpoint === record.checkpoint &&
    row.provenance === record.provenance &&
    row.decisionAt === record.decision_at &&
    row.issuedAt === record.issued_at &&
    row.featureSchemaVersion === record.schema_version &&
    row.artifactId === record.artifact_id
    ? row
    : null;
};

// Keep learning reads small. The complete explanation and frozen packet
// remain authoritative for replay. Never cache outcomes or future bars.
const inputKeys = [...BASELINE_FEATURES, ...Object.values(CONTEXT_FAMILIES).flat()];
export const compactContext = ({
  technical,
  clocks,
  opening,
  hypotheses,
  analogs,
  features,
  ...row
}) => ({
  ...row,
  features: Object.fromEntries(inputKeys.map((name) => [name, features[name]])),
  probabilities: Object.fromEntries(
    Object.entries(analogs.outcomes).map(([name, event]) => [name, event.probability]),
  ),
});

export const readTrainingInput = (record) => {
  if (!record.input) return null;
  try {
    const text = gunzipSync(record.input).toString();
    if (digest(record.content_hash + text) !== record.checksum) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const insertContextSnapshot = async (
  tx,
  row,
  { sourceHash, artifactId = null, historyHash = null, recordedAt },
) => {
  if (!validContextTiming(row) || recordedAt < row.issuedAt) return false;
  const record = {
    starts_at: row.startsAt,
    checkpoint: row.checkpoint,
    provenance: row.provenance,
    decision_at: row.decisionAt,
    issued_at: row.issuedAt,
    recorded_at: recordedAt,
    schema_version: row.featureSchemaVersion,
    source_hash: sourceHash,
    artifact_id: artifactId,
    history_hash: historyHash,
    payload: JSON.stringify({ ...row, artifactId }),
  };
  const hash = checksum(record);
  const saved = await tx.execute({
    sql: `INSERT INTO contextual_snapshots
 (starts_at,checkpoint,provenance,decision_at,issued_at,recorded_at,schema_version,source_hash,artifact_id,history_hash,payload,content_hash)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    args: [...Object.values(record), hash],
  });
  if (saved.rowsAffected > 0) {
    const text = JSON.stringify(compactContext({ ...row, artifactId }));
    await tx.execute({
      sql: 'INSERT INTO contextual_training_inputs(receipt_hash,source_hash,payload,checksum) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
      args: [hash, sourceHash, gzipSync(text, { level: 1 }), digest(hash + text)],
    });
  }
  return saved.rowsAffected > 0;
};

export const latestContextRun = async (tx, at) =>
  (
    await tx.execute({
      sql: 'SELECT * FROM contextual_runs WHERE schema_version=? AND published_at<=? ORDER BY sequence DESC LIMIT 1',
      args: [contextFeatureSchemaVersion, at],
    })
  ).rows[0];

export const readContextDisplay = async (tx, startsAt, at) => {
  const { rows } = await tx.execute({
    sql: `SELECT * FROM contextual_snapshots WHERE starts_at=? AND issued_at<=? AND provenance='prospective' AND schema_version=? ORDER BY issued_at,checkpoint`,
    args: [startsAt, at, contextFeatureSchemaVersion],
  });
  const list = rows.map(decodeContextSnapshot).filter(Boolean);
  if (!list.length) return null;
  const { features, signature, ...contextual } = list[0];
  return {
    contextual,
    contextualCheckpoints: list.map(({ checkpoint, decisionAt, issuedAt, predictions }) => ({
      checkpoint,
      decisionAt,
      issuedAt,
      direction: predictions.G?.direction ?? null,
      probabilityUp: predictions.G?.probabilityUp ?? null,
    })),
  };
};

export const readContextReport = async (tx, at) => {
  if (!(await tx.execute("SELECT 1 FROM sqlite_master WHERE name='contextual_runs'")).rows.length)
    return null;
  const run = await latestContextRun(tx, at);
  if (!run) return null;
  try {
    return { ...(await readSource(tx, run.report_hash)), publishedAt: run.published_at };
  } catch {
    return { status: 'damaged_report', publishedAt: run.published_at };
  }
};

// All inference runs before reserving the recorder's write connection. Each
// worker can compute the same candidate. Only the first committed one survives.
export const createContextWriter = ({ client, initialize, runWriteOperation, now }) => {
  let cached = null;
  return async (packet, checkpoint) => {
    const { decisionAt, round } = packet;
    await initialize();
    const dependencies = await runResearchConnectionOperation(client, async () => {
      const run = await latestContextRun(client, decisionAt);
      if (!run) return {};
      const historyHash = JSON.parse(run.history_hashes)[checkpoint] ?? null;
      if (cached?.sequence !== run.sequence)
        cached = {
          sequence: run.sequence,
          artifact: run.artifact_id ? await readSource(client, run.artifact_id) : null,
        };
      if (cached.artifact && cached.artifact.publishedAt !== run.published_at)
        throw new Error('Context publication clock mismatch.');
      return {
        history: historyHash ? await readSource(client, historyHash) : [],
        historyHash,
        artifact: cached.artifact,
        artifactId: run.artifact_id,
      };
    });
    const start = performance.now();
    const row = buildContextForecast(packet, checkpoint, dependencies.history);
    if (!row) return false;
    row.predictions = predictContextModels(dependencies.artifact, row, packet);
    row.computationMs = performance.now() - start;
    return runWriteOperation(async () => {
      const tx = await getResearchWriteTransaction(client);
      try {
        const sourceHash = await storeSource(tx, packet);
        row.issuedAt = now();
        if (!validContextTiming(row) || row.startsAt !== round.startsAt) return false;
        const saved = await insertContextSnapshot(tx, row, {
          ...dependencies,
          recordedAt: row.issuedAt,
          sourceHash,
        });
        const commitAt = now();
        if (commitAt < row.issuedAt || !validContextTiming({ ...row, issuedAt: commitAt }))
          return false;
        if (saved) await tx.commit();
        return true;
      } finally {
        tx.close();
      }
    });
  };
};

export const replayContext = async (tx, startsAt, checkpoint) => {
  const record = (
    await tx.execute({
      sql: 'SELECT * FROM contextual_snapshots WHERE starts_at=? AND checkpoint=? AND schema_version=? ORDER BY provenance LIMIT 1',
      args: [startsAt, checkpoint, contextFeatureSchemaVersion],
    })
  ).rows[0];
  if (!record) {
    const earlier = (
      await tx.execute({
        sql: 'SELECT * FROM contextual_snapshots WHERE starts_at=? AND checkpoint=? ORDER BY recorded_at DESC LIMIT 1',
        args: [startsAt, checkpoint],
      })
    ).rows[0];
    if (!earlier) return { status: 'unavailable' };
    if (checksum(earlier) !== earlier.content_hash) throw new Error('Invalid contextual receipt.');
    await readSource(tx, earlier.source_hash);
    return {
      status: 'archived_schema',
      featureSchemaVersion: earlier.schema_version,
      provenance: earlier.provenance,
      decisionAt: earlier.decision_at,
      issuedAt: earlier.issued_at,
    };
  }
  const saved = decodeContextSnapshot(record);
  if (!saved) throw new Error('Invalid contextual receipt.');
  const packet = await readSource(tx, record.source_hash);
  const history = record.history_hash ? await readSource(tx, record.history_hash) : [];
  const artifact = record.artifact_id ? await readSource(tx, record.artifact_id) : null;
  const row = buildContextForecast(packet, checkpoint, history, record.provenance);
  if (!row) return { status: 'unavailable' };
  const predictions = predictContextModels(artifact, row, packet);
  const matches =
    Object.keys(row).every((key) => JSON.stringify(row[key]) === JSON.stringify(saved[key])) &&
    JSON.stringify(predictions) === JSON.stringify(saved.predictions);
  return {
    status: matches ? 'exact' : 'mismatch',
    provenance: saved.provenance,
    featureSchemaVersion: saved.featureSchemaVersion,
    decisionAt: saved.decisionAt,
    issuedAt: saved.issuedAt,
  };
};
