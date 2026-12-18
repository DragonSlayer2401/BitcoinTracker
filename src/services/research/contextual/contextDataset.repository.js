import 'server-only';
import {
  contextCheckpoints,
  contextFeatureSchemaVersion,
  contextModelVersion,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config';
import { contextExecution } from '@/features/ForecastResearch/features/ContextualLearning/utils/contextExecution.utils';
import { buildContextForecast } from '@/features/Forecasting/features/ContextualForecast/utils/contextForecast.utils';
import { contextOutcomes } from '@/features/Forecasting/features/ContextualForecast/utils/contextOutcomes.utils';
import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import { readDataset, readLabel, damagedSources } from '../probabilistic/dataset.repository';
import { readSource } from '../probabilistic/receipts.repository';
import {
  compactContext,
  readTrainingInput,
  decodeContextSnapshot,
  insertContextSnapshot,
} from './contextual.repository';
import { getResearchWriteTransaction } from '../research.connection';

const duration = 900000;
const key = (start, slot) => start + '/' + slot;

// Reconstruct only earlier V3 packets whose original timestamps fit the
// T-60 slot. A chart-only archive cannot certify the missing receipt clocks.
export const reconstructContext = async (client, now) => {
  const at = now();
  const { rows } = await client.execute({
    sql: `SELECT p.starts_at,p.issued_at,p.source_hash,p.decision_at FROM probabilistic_openings p
 WHERE p.issued_at<:at AND p.issued_at<p.starts_at-30000 AND p.decision_at>=p.starts_at-60000
 AND p.starts_at>=:floor AND json_valid(p.payload) AND json_extract(p.payload,'$.valid')=1
 AND p.starts_at<COALESCE((SELECT MIN(starts_at) FROM contextual_snapshots WHERE provenance='prospective' AND schema_version=:schema),:at)
 AND NOT EXISTS(SELECT 1 FROM contextual_snapshots c WHERE c.starts_at=p.starts_at AND c.checkpoint='T-60' AND c.schema_version=:schema)
 ORDER BY p.starts_at DESC`,
    args: {
      at,
      floor: (Math.floor(at / 86400000) - 40) * 86400000,
      schema: contextFeatureSchemaVersion,
    },
  });
  if (!rows.length) return { available: 0, added: 0 };
  const originals = await readDataset(client, at, { from: rows.at(-1).starts_at });
  const eligible = new Map(
    originals.filter((item) => item.valid).map((item) => [item.startsAt, item]),
  );
  let added = 0;
  for (const original of rows) {
    if (added >= 96) break;
    const row = eligible.get(original.starts_at);
    if (!row || row.sourceHash !== original.source_hash) continue;
    let rebuilt;
    try {
      const packet = await readSource(client, row.sourceHash);
      if (packet.decisionAt !== row.decisionAt || packet.round?.startsAt !== row.startsAt) continue;
      rebuilt = buildContextForecast(packet, 'T-60', [], 'reconstructed');
    } catch {
      continue;
    }
    if (!rebuilt) continue;
    const tx = await getResearchWriteTransaction(client);
    try {
      const inserted = await insertContextSnapshot(
        tx,
        { ...rebuilt, predictions: {}, issuedAt: row.issuedAt },
        { sourceHash: row.sourceHash, recordedAt: now() },
      );
      if (inserted) {
        await tx.commit();
        added++;
      }
    } finally {
      tx.close();
    }
  }
  return { available: rows.length, added };
};

const readLabels = async (tx, from, at) => {
  const labels = new Map();
  const { rows } = await tx.execute({
    sql: `SELECT r.starts_at,r.expires_at,r.outcome,json_extract(r.payload,'$.officialAvailableAt') AS official_at,
 json_extract(r.payload,'$.officialReceipt.observedPrice') AS price,json_extract(r.payload,'$.officialReceipt.target') AS target,
 json_extract(r.payload,'$.officialReceipt.marketTicker') AS ticker,s.receipt,s.digest,s.recorded_at,
 EXISTS (SELECT 1 FROM round_learning_dirty d WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||r.starts_at||'/'||r.expires_at AND d.refresh_at<=:at)
 OR EXISTS (SELECT 1 FROM forecast_journal_dirty d WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||r.starts_at||'/'||r.expires_at AND d.refresh_at<=:at) AS dirty
 FROM round_learning_reviews r JOIN probabilistic_settlements s ON s.rowid=(SELECT rowid FROM probabilistic_settlements WHERE starts_at=r.starts_at AND recorded_at<=:at ORDER BY recorded_at DESC,rowid DESC LIMIT 1)
 WHERE r.starts_at>=:from AND r.expires_at<=:at AND r.outcome_status='verified'`,
    args: { from, at },
  });
  for (const row of rows) {
    const label = readLabel(row, at);
    if (label)
      labels.set(row.starts_at, { ...label, ticker: row.ticker, settlementHash: row.digest });
  }
  return labels;
};

const readSnapshots = async (tx, from, at, expand, cached, detailSince) => {
  const snapshots = new Map();
  let after = 0;
  let damaged = 0;
  for (;;) {
    const { rows } = await tx.execute({
      sql: `SELECT c.rowid,c.content_hash,c.source_hash,i.payload AS input,i.checksum,
 EXISTS(SELECT 1 FROM probabilistic_sources WHERE digest=c.source_hash) AS has_source
 FROM contextual_snapshots c LEFT JOIN contextual_training_inputs i ON i.receipt_hash=c.content_hash AND i.source_hash=c.source_hash
 WHERE c.starts_at>=? AND c.recorded_at<=? AND c.schema_version=? AND c.rowid>? ORDER BY c.rowid LIMIT 256`,
      args: [from, at, contextFeatureSchemaVersion, after],
    });
    const projections = cached ? await cached(rows.map((row) => row.content_hash)) : null;
    for (const record of rows) {
      const compact = readTrainingInput(record);
      const prior = compact && projections?.get(record.content_hash);
      let row = expand ? null : compact;
      if (expand && prior && compact.startsAt < detailSince)
        row = { ...compact, features: { ...prior, ...compact.features } };
      if (!row && record.has_source) {
        const full = (
          await tx.execute({
            sql: 'SELECT * FROM contextual_snapshots WHERE rowid=?',
            args: [record.rowid],
          })
        ).rows[0];
        const decoded = decodeContextSnapshot(full);
        if (decoded && expand) row = await expand(decoded, full, prior);
        else if (decoded && !(await damagedSources(tx, [full])).size) row = compactContext(decoded);
      }
      if (!row || !record.has_source) {
        damaged++;
        continue;
      }
      const id = key(row.startsAt, row.checkpoint);
      if (!snapshots.has(id) || row.provenance === 'prospective')
        snapshots.set(id, {
          ...row,
          receiptHash: record.content_hash,
        });
    }
    if (rows.length < 256) break;
    after = rows.at(-1).rowid;
  }
  return { snapshots, damaged };
};

const group = (rows, project) => {
  const groups = new Map();
  for (const row of rows) {
    const values = groups.get(row.starts_at) ?? [];
    values.push(project(row));
    groups.set(row.starts_at, values);
  }
  return groups;
};
const readExecution = async (tx, from, at) => {
  const minutes = await tx.execute({
    sql: `SELECT starts_at,ticker,start_at AS startAt,high_micros AS highMicros,low_micros AS lowMicros FROM contextual_trade_minutes WHERE starts_at>=? AND recorded_at<=? ORDER BY starts_at,start_at`,
    args: [from, at],
  });
  const books = await tx.execute({
    sql: `SELECT starts_at,json_extract(payload,'$.quote') AS quote FROM recovery_observations o WHERE starts_at>=? AND issued_at<=?
 AND (observed_at<starts_at+61000 OR EXISTS(SELECT 1 FROM contextual_snapshots c WHERE c.starts_at=o.starts_at
 AND c.checkpoint='target' AND o.observed_at BETWEEN c.issued_at AND c.issued_at+15250))
 AND json_extract(payload,'$.quote') IS NOT NULL ORDER BY starts_at,observed_at`,
    args: [from, at],
  });
  return {
    trades: group(minutes.rows, (item) => item),
    quotes: group(books.rows, (item) => JSON.parse(item.quote)),
  };
};

export const readContextDataset = async (
  tx,
  at,
  { expand, openings, cached, detailSince } = {},
) => {
  const { first, live } = (
    await tx.execute({
      sql: `SELECT MIN(starts_at) AS first,MIN(CASE WHEN provenance='prospective' THEN starts_at END) AS live FROM contextual_snapshots WHERE schema_version=? AND recorded_at<=?`,
      args: [contextFeatureSchemaVersion, at],
    })
  ).rows[0];
  if (!first) return { rows: [], damaged: 0, from: null };
  // Bound the detailed study by whole UTC days; retain all original receipts.
  const from = Math.max(first, (Math.floor(at / 86400000) - 40) * 86400000);
  const controls =
    openings ?? (await readDataset(tx, at, { from, includeContext: true, checkpointStudy: true }));
  const originals = new Map(controls.map((row) => [row.startsAt, row]));
  const { snapshots, damaged } = await readSnapshots(tx, from, at, expand, cached, detailSince);
  const labels = await readLabels(tx, from, at);
  const { quotes, trades } = await readExecution(tx, from, at);
  const rows = [];
  // An explanation can be recorded before settlement. Training still reads
  // only completed rounds and never sees the expanded research projection.
  const through = expand ? at + 60000 : at - duration;
  for (let startsAt = from; startsAt <= through; startsAt += duration) {
    const original = originals.get(startsAt);
    const settled = labels.get(startsAt);
    const candidates = contextCheckpoints.map((name) => snapshots.get(key(startsAt, name)));
    const books = [
      ...(quotes.get(startsAt) ?? []),
      ...candidates.map((row) => row?.quote).filter(Boolean),
    ].sort((a, b) => a.observedAt - b.observedAt);
    const minuteRows = trades.get(startsAt) ?? [];
    const tickers = new Set([
      ...candidates.map((row) => row?.ticker).filter(Boolean),
      ...minuteRows.map((row) => row.ticker),
    ]);
    const ticker = settled?.ticker ?? (tickers.size === 1 ? [...tickers][0] : null);
    const minutes = minuteRows.filter((item) => item.ticker === ticker);
    const execution = (issuedAt) =>
      ticker && issuedAt
        ? contextExecution({
            startsAt,
            issuedAt,
            ticker,
            direction: settled?.outcome,
            quotes: books,
            minutes,
          })
        : null;
    const reference = {
      startsAt,
      expiresAt: startsAt + duration,
      issuedAt: original?.issuedAt,
      execution: execution(original?.issuedAt),
    };
    const base = {
      startsAt,
      studyStartsAt: live,
      expiresAt: reference.expiresAt,
      settledAt: settled?.settledAt,
      direction: settled?.outcome,
      settlementHash: settled?.settlementHash,
      v2: {
        ...reference,
        ...(original?.v2IssuedAt && {
          issuedAt: original.v2IssuedAt,
          execution: execution(original.v2IssuedAt),
        }),
        direction: original?.v2Direction ?? null,
        modelVersion: original?.v2Version,
      },
      v3: {
        ...reference,
        direction: original?.valid ? original.direction : null,
        modelVersion: original?.reconstructed
          ? 'bitcoin-probabilistic-v3-archive'
          : 'bitcoin-probabilistic-v3',
        probabilityUp: original?.probabilityUp,
        artifactId: original?.artifactId,
      },
    };
    for (const [i, checkpoint] of contextCheckpoints.entries()) {
      const row = candidates[i];
      if (!row) {
        if (live && startsAt >= live) rows.push({ ...base, checkpoint, provenance: 'prospective' });
        continue;
      }
      const valid =
        validContextTiming(row) &&
        row.modelVersion === contextModelVersion &&
        (!settled ||
          !row.target ||
          (row.ticker === settled.ticker && row.target === settled.target));
      const outcomes =
        valid && settled
          ? contextOutcomes(
              row,
              {
                ...settled,
                pathBars: original?.pathBars,
                pathAvailableAt: original?.pathAvailableAt,
              },
              at,
            )
          : {};
      rows.push({
        ...base,
        ...row,
        valid,
        execution: execution(row.issuedAt),
        ...outcomes,
        ...(expand && {
          officialTarget: settled?.target,
          pathBars: original?.pathAvailableAt <= at ? original.pathBars : null,
        }),
      });
    }
  }
  return { rows, from, damaged };
};
