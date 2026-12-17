import 'server-only';
import { gunzipSync } from 'node:zlib';
import {
  getOpeningRound,
  openingRoundDurationMs as duration,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { isVerifiedKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { forecastTiming } from '@/features/Forecasting/features/ProbabilisticForecast/utils/forecastTiming.utils';
import { isIntactOpening } from './opening.repository';
import { digest } from './receipts.repository';

// Use only the current verified journal resolution and its immutable original
// exchange receipt. A correction, conflict or pending refresh disqualifies a label.
export const readLabel = (row, asOf) => {
  if (!row.receipt || digest(row.receipt) !== row.digest || row.dirty || !row.outcome) return null;
  const { contract, outcome, availableAt, status } = JSON.parse(row.receipt);
  if (
    status !== 'verified' ||
    !contract ||
    contract.startsAt !== row.starts_at ||
    !Number.isSafeInteger(availableAt) ||
    row.recorded_at < availableAt ||
    outcome?.observedPrice >= contract.target !== (outcome?.result === 'yes') ||
    contract.expiresAt !== row.expires_at ||
    !isVerifiedKalshiOutcome(outcome, contract, availableAt) ||
    availableAt > asOf ||
    availableAt !== row.official_at ||
    row.outcome !== (outcome.result === 'yes' ? 'UP' : 'DOWN') ||
    row.price !== outcome.observedPrice ||
    row.target !== outcome.target ||
    row.ticker !== contract.ticker
  )
    return null;
  return {
    outcome: row.outcome,
    settledAt: Math.max(row.recorded_at, availableAt),
    target: row.target,
    close: row.price,
  };
};

const inputProblem = (saved, row) => {
  if (
    saved.decisionAt !== row.decision_at ||
    saved.issuedAt !== row.issued_at ||
    row.decision_at > row.issued_at ||
    row.issued_at >= row.starts_at ||
    row.expires_at !== row.starts_at + duration
  )
    return 'invalid_clocks';
  if (saved.artifactId !== row.artifact_id || !row.source_present)
    return 'missing_or_damaged_receipt';
  if (!saved.valid) return saved.reason ?? 'invalid_features';
  if (saved.featureSchemaVersion !== openingFeatureVersion) return 'incompatible_feature_schema';
  if (!forecastTiming(getOpeningRound(row.starts_at), row.decision_at, saved.anchor))
    return 'invalid_observation_time';
  const f = saved.features;
  if (
    !f ||
    !(saved.anchor.price > 0) ||
    !(f.timing_candleCount >= 2) ||
    ![
      f.timing_observationAge,
      f.timing_forecastLead,
      f.timing_observationHorizon,
      f.momentum_return1,
    ].every(Number.isFinite) ||
    Object.values(f).some((value) => value !== null && !Number.isFinite(value))
  )
    return 'invalid_features';
  return null;
};

const labelProblem = (row, asOf) => {
  if (row.expires_at > asOf) return 'round_in_progress';
  if (row.dirty) return 'pending_resolution_refresh';
  if (!row.receipt) return 'awaiting_official_receipt';
  if (digest(row.receipt) !== row.digest) return 'damaged_settlement';
  if (!row.outcome) return 'unverified_or_disputed';
  return 'inconsistent_official_receipt';
};

// Verify compressed inputs in the worker and the detailed audit. Avoid
// transferring every candle packet on a dashboard poll.
export const damagedSources = async (tx, rows) => {
  const damaged = new Set();
  for (let index = 0; index < rows.length; index += 8) {
    const keys = rows.slice(index, index + 8).map((row) => row.source_hash);
    const batch = await tx.execute({
      sql:
        'SELECT digest,compressed FROM probabilistic_sources WHERE digest IN (' +
        keys.map(() => '?').join(',') +
        ')',
      args: keys,
    });
    for (const source of batch.rows) {
      try {
        if (digest(gunzipSync(source.compressed)) !== source.digest) damaged.add(source.digest);
      } catch {
        damaged.add(source.digest);
      }
    }
  }
  return damaged;
};

const readProxy = async (tx, from, asOf) => {
  const samples = new Map();
  let after = from - 1;
  for (;;) {
    const { rows } = await tx.execute({
      sql: `SELECT starts_at,issued_at,json_extract(payload,'$.openingWindow.coinbaseAverage') AS average,
 json_extract(payload,'$.openingWindow.coinbaseTwap') AS twap,
 json_extract(payload,'$.openingSamples') AS samples FROM recovery_observations
 WHERE starts_at>? AND observed_at<starts_at+60000 AND issued_at<=?
 AND json_extract(payload,'$.openingWindow.coinbaseCount')=60
 AND json_extract(payload,'$.openingSamples') IS NOT NULL ORDER BY starts_at,issued_at LIMIT 64`,
      args: [after, asOf],
    });
    for (const row of rows) {
      if (samples.has(row.starts_at) || !Number.isFinite(row.average)) continue;
      const paired = JSON.parse(row.samples);
      if (!paired) continue;
      const official = new Map(paired.brti.map((tick) => [tick.eventAt, Number(tick.value)]));
      const pairs = paired.coinbase.flatMap((tick) => {
        const brti = official.get(tick.eventAt);
        if (
          !brti ||
          paired.brti.some(
            (other) => other.eventAt === tick.eventAt && Number(other.value) !== brti,
          )
        )
          return [];
        return [{ eventAt: tick.eventAt, coinbase: tick.price, brti, availableAt: row.issued_at }];
      });
      samples.set(row.starts_at, {
        average: row.average,
        twap: row.twap,
        availableAt: row.issued_at,
        pairs,
      });
    }
    if (rows.length < 64) break;
    after = rows.at(-1).starts_at;
  }
  return samples;
};

export const readDataset = async (
  tx,
  asOf,
  { from = 0, includeContext = false, checkpointStudy = false } = {},
) => {
  const openings = new Map();
  const bars = new Map();
  let after = from - 1;
  const lastOpen = getOpeningRound(asOf).startsAt;
  // Keep reads bounded on remote libSQL. Never use receipt order as market order.
  for (;;) {
    const { rows } = await tx.execute({
      sql: `SELECT p.*,EXISTS(SELECT 1 FROM probabilistic_sources WHERE digest=p.source_hash) AS source_present,r.outcome,json_extract(r.payload,'$.officialAvailableAt') AS official_at,
 json_extract(r.payload,'$.officialReceipt.observedPrice') AS price,json_extract(r.payload,'$.officialReceipt.target') AS target,
 json_extract(r.payload,'$.officialReceipt.marketTicker') AS ticker,
 s.receipt,s.digest,s.recorded_at,
 EXISTS (SELECT 1 FROM round_learning_dirty d WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||p.starts_at||'/'||p.expires_at AND d.refresh_at<=:at)
 OR EXISTS (SELECT 1 FROM forecast_journal_dirty d WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||p.starts_at||'/'||p.expires_at AND d.refresh_at<=:at) AS dirty
 FROM probabilistic_openings p LEFT JOIN round_learning_reviews r ON r.starts_at=p.starts_at AND r.expires_at=p.expires_at AND r.outcome_status='verified'
 LEFT JOIN probabilistic_settlements s ON s.rowid=(SELECT rowid FROM probabilistic_settlements WHERE starts_at=p.starts_at AND recorded_at<=:at ORDER BY recorded_at DESC,rowid DESC LIMIT 1)
 WHERE p.starts_at>:after AND p.issued_at<=:at ORDER BY p.starts_at LIMIT 64`,
      args: { after, at: asOf },
    });
    const damaged = includeContext ? await damagedSources(tx, rows) : null;
    for (const row of rows) {
      if (!isIntactOpening(row)) {
        openings.set(row.starts_at, {
          startsAt: row.starts_at,
          expiresAt: row.expires_at,
          snapshot: true,
          reason: 'missing_or_damaged_receipt',
        });
        continue;
      }
      const saved = JSON.parse(row.payload);
      const label = readLabel(row, asOf);
      const problem = damaged?.has(row.source_hash) ? 'damaged_source' : inputProblem(saved, row);
      openings.set(row.starts_at, {
        snapshot: true,
        schema: saved.featureSchemaVersion,
        reconstructed: saved.training?.origin === 'reconstructed',
        exclusion: problem ?? (label ? null : labelProblem(row, asOf)),
        startsAt: row.starts_at,
        expiresAt: row.expires_at,
        decisionAt: row.decision_at,
        issuedAt: row.issued_at,
        ...label,
        features: includeContext || row.starts_at > asOf - 14 * 86400000 ? saved.features : null,
        evidence: includeContext
          ? saved.evidence
          : { regime: saved.evidence?.regime, pattern: saved.evidence?.pattern },
        anchor: saved.anchor,
        valid: !problem,
        reason: problem ?? saved.reason,
        v2Direction: saved.v2Direction,
        v2Version: saved.v2Version,
        direction: saved.direction,
        probabilityUp: saved.probabilityUp,
        rawProbabilityUp: saved.rawProbabilityUp,
        plattProbabilityUp: saved.plattProbabilityUp,
        marketProbability: saved.marketProbability,
        artifactId: row.artifact_id,
        role: saved.role,
        sourceHash: row.source_hash,
        settlementHash: label ? row.digest : null,
      });
      if (includeContext && !problem)
        for (const bar of saved.recentBars ?? [])
          if (!bars.has(bar.startAt)) bars.set(bar.startAt, bar);
    }
    if (rows.length < 64) break;
    after = rows.at(-1).starts_at;
  }
  const attempts = await tx.execute({
    sql: 'SELECT MIN(starts_at) AS first FROM probabilistic_attempts WHERE recorded_at<=?',
    args: [asOf],
  });
  const first =
    from || Math.min(openings.keys().next().value ?? Infinity, attempts.rows[0].first ?? Infinity);
  if (!Number.isFinite(first)) return [];
  const missing = new Map();
  let nextIssue = first - 60000;
  for (;;) {
    const live = await tx.execute({
      sql: `SELECT d.issued_at,json_extract(d.decision,'$.roundKey') AS round_key,
 json_extract(d.decision,'$.side') AS side,json_extract(d.decision,'$.modelVersion') AS version,r.outcome,r.outcome_status,
 json_extract(r.payload,'$.officialAvailableAt') AS known FROM round_opening_decisions d
 JOIN round_openings o ON d.round_key=o.round_key AND o.issued_at=d.issued_at
 LEFT JOIN round_learning_reviews r ON r.starts_at=(CAST(d.issued_at/900000 AS INTEGER)+1)*900000
 WHERE d.issued_at BETWEEN ? AND ? AND json_extract(d.decision,'$.schemaVersion')='round-opening-decision-v2'
 ORDER BY d.issued_at LIMIT 512`,
      args: [nextIssue, asOf],
    });
    for (const record of live.rows) {
      const round = getOpeningRound(getOpeningRound(record.issued_at).expiresAt);
      if (record.round_key !== round.key || record.issued_at < round.startsAt - 60000) continue;
      if (openings.get(round.startsAt)?.reason === 'missing_or_damaged_receipt') {
        Object.assign(openings.get(round.startsAt), {
          v2Direction: record.side,
          v2Version: record.version,
          ...(checkpointStudy && { v2IssuedAt: record.issued_at }),
        });
      }
      if (openings.has(round.startsAt)) continue;
      missing.set(round.startsAt, {
        ...round,
        ...(checkpointStudy && { v2IssuedAt: record.issued_at }),
        v2Direction: record.side,
        v2Version: record.version,
        outcome:
          record.outcome_status === 'verified' &&
          record.known >= round.expiresAt &&
          record.known <= asOf
            ? record.outcome
            : null,
        reason: 'missing_or_damaged_receipt',
      });
    }
    if (live.rows.length < 512) break;
    nextIssue = live.rows.at(-1).issued_at + 1;
  }
  const proxy = includeContext && !checkpointStudy ? await readProxy(tx, first, asOf) : new Map();
  const schedule = [];
  const through = openings.has(lastOpen + duration) ? lastOpen + duration : lastOpen;
  for (let at = first; at <= through; at += duration) {
    const row = openings.get(at) ??
      missing.get(at) ?? { startsAt: at, expiresAt: at + duration, reason: 'no_original_receipt' };
    if (includeContext && row.snapshot) {
      const open = proxy.get(at),
        close = proxy.get(at + duration);
      row.proxyOpeningComplete = Boolean(open);
      row.proxyClosingComplete = Boolean(close);
      if (open && close)
        Object.assign(row, {
          proxyOpen: open.average,
          proxyTwapOpen: open.twap,
          proxyTwapClose: close.twap,
          proxyClose: close.average,
          proxyAvailableAt: Math.max(open.availableAt, close.availableAt),
          basisPairs: close.pairs,
        });
      const path = Array.from({ length: 15 }, (_, i) => bars.get(at + i * 60_000));
      if (path.every(Boolean))
        Object.assign(row, {
          pathBars: path,
          pathAvailableAt: Math.max(...path.map((bar) => bar.availableAt)),
        });
    }
    schedule.push(row);
  }
  return schedule;
};
