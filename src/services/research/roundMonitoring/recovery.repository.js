import 'server-only';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { scoreProbabilities } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/probabilityScores.utils';
import {
  estimateRecovery,
  minimumExamples,
} from '@/features/ForecastResearch/features/RecoveryResearch/utils/recoveryModel.utils';
import {
  assessContextRecovery,
  contextMonitorVersion,
} from '@/features/Forecasting/features/ContextualForecast/utils/technical/contextRecovery.utils';
import { simulateRoundExecution } from '@/features/ForecastResearch/features/RecoveryResearch/utils/executionSimulation.utils';
import {
  getResearchWriteTransaction,
  runResearchConnectionOperation,
} from '../research.connection';
import { getCanonicalResearchJson } from '../research.validation';
import { readShadow } from '../probabilistic/opening.repository';
import { readSource } from '../probabilistic/receipts.repository';
import { latestContextRun } from '../contextual/contextual.repository';
import { buildRecoveryObservation } from './recoveryInputs.service';

const verified = `r.outcome_status='verified' AND r.outcome IN ('UP','DOWN')
  AND json_extract(r.payload,'$.officialAvailableAt') BETWEEN r.expires_at AND ?
  AND r.expires_at=r.starts_at+900000
  AND json_extract(r.payload,'$.officialReceipt.marketTicker') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM round_learning_dirty d
    WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||r.starts_at||'/'||r.expires_at AND d.refresh_at<=?)
  AND NOT EXISTS (SELECT 1 FROM forecast_journal_dirty d
    WHERE d.round_key='kalshi/KXBTC15M/BTC-USD/'||r.starts_at||'/'||r.expires_at AND d.refresh_at<=?)`;
const matching = `json_extract(r.payload,'$.officialReceipt.marketTicker')=json_extract(o.payload,'$.ticker') AND
  json_extract(r.payload,'$.officialReceipt.target')=json_extract(o.payload,'$.target')`;

const loadComparisons = async (client, current) => {
  const { rows } = await client.execute({
    sql: `SELECT o.starts_at,r.expires_at,r.outcome,json_extract(r.payload,'$.officialAvailableAt') AS known,
       json_extract(o.payload,'$.features') AS features, o.issued_at,
       json_extract(o.payload,'$.contextFeatures') AS contextual,
       json_extract(o.payload,'$.contextObservation.version') AS version,
       json_extract(o.payload,'$.contextObservation.price') AS price,
       json_extract(o.payload,'$.remainingVolatility') AS volatility
       FROM recovery_observations o JOIN round_learning_reviews r USING(starts_at)
       WHERE o.checkpoint=? AND r.expires_at<=? AND ${verified} AND ${matching}
       ORDER BY o.starts_at DESC LIMIT 2048`,
    args: [
      current.checkpoint,
      current.startsAt,
      current.observedAt,
      current.observedAt,
      current.observedAt,
    ],
  });
  return rows.map((row) => ({
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    checkpoint: current.checkpoint,
    knownAt: row.known,
    outcome: row.outcome,
    features: JSON.parse(row.features),
    issuedAt: row.issued_at,
    price: row.price,
    remainingVolatility: row.volatility,
    contextVersion: row.version,
    contextFeatures: row.contextual ? JSON.parse(row.contextual) : null,
  }));
};

const loadPriorPaths = async (client, current) => {
  const run = await latestContextRun(client, current.observedAt);
  const checkpoint = current.contextObservation.checkpoint;
  const hash = run && JSON.parse(run.history_hashes)[checkpoint];
  if (!hash) return {};
  const history = await readSource(client, hash);
  const paths = new Map();
  for (const row of history) {
    if (
      row.checkpoint !== checkpoint ||
      row.featureSchemaVersion !== run.schema_version ||
      row.expiresAt > current.startsAt ||
      row.settledAt > run.published_at ||
      row.pathAvailableAt > run.published_at ||
      !Array.isArray(row.path)
    )
      continue;
    paths.set(row.startsAt, paths.has(row.startsAt) ? null : row);
  }
  return { paths, hash };
};

// Finalize one missing paper simulation per tick. Every eligible opening stays
// in the denominator, including rounds for which no quotes were captured.
const simulateCompleted = async (client, asOf) => {
  const { rows } = await client.execute({
    sql: `SELECT r.starts_at,r.outcome,json_extract(r.payload,'$.officialReceipt.marketTicker') AS ticker
      FROM round_learning_reviews r JOIN probabilistic_openings p USING(starts_at)
      LEFT JOIN recovery_simulations s USING(starts_at)
      WHERE s.starts_at IS NULL AND r.expires_at<=? AND ${verified}
        AND json_extract(p.payload,'$.direction') IN ('UP','DOWN')
      ORDER BY r.starts_at LIMIT 1`,
    args: [asOf, asOf, asOf, asOf],
  });
  if (!rows.length) return null;
  const { starts_at: startsAt, outcome, ticker } = rows[0];
  const opening = await readShadow(client, startsAt, asOf);
  const history = await client.execute({
    sql: `SELECT json_extract(payload,'$.quote') AS quote FROM recovery_observations
      WHERE starts_at=? AND issued_at<? AND json_extract(payload,'$.ticker')=?
      AND json_extract(payload,'$.quote') IS NOT NULL ORDER BY observed_at`,
    args: [startsAt, startsAt + 900000, ticker],
  });
  const quotes = history.rows.map((row) => JSON.parse(row.quote));
  const policy = 'direct-taker-one-contract-85-bid-v1';
  const report = simulateRoundExecution({
    startsAt,
    quotes,
    direction: opening?.direction,
    probabilityUp: opening?.probabilityUp,
    outcome,
  });
  return { startsAt, policy, artifactId: opening?.artifactId ?? null, ticker, outcome, ...report };
};

export const createRecoveryWriter = ({ client, initialize, runWriteOperation, now }) => {
  let simulatedThrough = null;
  let cohort = null;
  let pathHistory = null;
  return async (input) => {
    const { round, observedAt } = input;
    const respond = (estimate, contextual) =>
      input.includeContext ? { estimate, contextual } : estimate;
    if (
      !Number.isSafeInteger(observedAt) ||
      observedAt > now() ||
      round?.key !== getOpeningRound(observedAt)?.key
    )
      return null;
    await initialize();
    const { current, comparisons, simulation, previous, history } =
      await runResearchConnectionOperation(client, async () => {
        const last = await client.execute({
          sql: 'SELECT payload FROM recovery_observations WHERE starts_at=? AND issued_at<=? ORDER BY observed_at DESC LIMIT 1',
          args: [round.startsAt, observedAt],
        });
        const previous = last.rows.length ? JSON.parse(last.rows[0].payload) : null;
        const shadow = await readShadow(client, round.startsAt, observedAt);
        const current = buildRecoveryObservation(input, shadow);
        const canScore = Number.isFinite(current.features.normalizedDistance);
        // Freeze the historical set on the first valid observation for this
        // checkpoint. Never reuse a later fit if clocks move backwards.
        if (
          canScore &&
          (cohort?.startsAt !== round.startsAt ||
            cohort.checkpoint !== current.checkpoint ||
            cohort.cutoff > observedAt)
        ) {
          cohort = {
            startsAt: round.startsAt,
            checkpoint: current.checkpoint,
            cutoff: observedAt,
            rows: await loadComparisons(client, current),
          };
        }
        const comparisons = canScore ? cohort : null;
        let history = null;
        if (
          current.contextFeatures &&
          comparisons &&
          current.contextObservation.objectiveGap > 0 &&
          current.features.seconds >= 60 &&
          comparisons.rows.filter((row) => row.contextVersion === contextMonitorVersion).length >=
            minimumExamples
        ) {
          if (
            pathHistory?.startsAt !== round.startsAt ||
            pathHistory.cutoff > observedAt ||
            pathHistory.checkpoint !== current.contextObservation.checkpoint
          ) {
            pathHistory = {
              startsAt: round.startsAt,
              cutoff: observedAt,
              checkpoint: current.contextObservation.checkpoint,
              ...(await loadPriorPaths(client, current).catch(() => ({}))),
            };
          }
          history = pathHistory;
        }
        const minute = Math.floor(observedAt / 60000);
        const simulation =
          minute !== simulatedThrough ? await simulateCompleted(client, observedAt) : null;
        if (!simulation && minute !== simulatedThrough) simulatedThrough = minute;
        return { current, comparisons, simulation, previous, history };
      });
    if (previous?.observedAt === observedAt) return respond(previous.estimate, previous.contextual);
    const estimate = estimateRecovery(current, comparisons?.rows ?? [], previous?.estimate);
    const contextual = assessContextRecovery(
      current,
      comparisons?.rows ?? [],
      previous?.contextual,
      history?.paths,
    );
    if (
      previous &&
      !simulation &&
      Math.floor(previous.observedAt / 10000) === Math.floor(observedAt / 10000) &&
      previous.estimate.status === estimate.status &&
      (previous.contextual?.status ?? null) === (contextual?.status ?? null) &&
      previous.contextual?.objectiveReached === contextual?.objectiveReached &&
      previous.direction === current.direction &&
      previous.quote?.receivedAt === current.quote?.receivedAt &&
      previous.settlement.status === current.settlement.status &&
      previous.settlement.observedCount === current.settlement.observedCount &&
      previous.openingWindow?.coinbaseCount === current.openingWindow?.coinbaseCount &&
      previous.openingWindow?.observedCount === current.openingWindow?.observedCount &&
      Boolean(previous.spot) === Boolean(current.spot) &&
      previous.target === current.target &&
      Number.isFinite(previous.features.normalizedDistance) ===
        Number.isFinite(current.features.normalizedDistance)
    )
      return respond(previous.estimate, previous.contextual);
    // Keep one copy of an unchanged sample prefix. The first receipt retains
    // the exact tick clocks including late arrivals across the round boundary.
    if (
      current.openingWindow &&
      previous?.openingWindow &&
      current.openingWindow.coinbaseCount === previous.openingWindow.coinbaseCount &&
      current.openingWindow.observedCount === previous.openingWindow.observedCount &&
      current.openingWindow.status === previous.openingWindow.status
    ) {
      delete current.openingSamples;
    }
    return runWriteOperation(async () => {
      const tx = await getResearchWriteTransaction(client);
      try {
        const issuedAt = now();
        if (issuedAt < observedAt || issuedAt >= round.expiresAt) return null;
        if (simulation)
          await tx.execute({
            sql: 'INSERT INTO recovery_simulations(starts_at,recorded_at,payload) VALUES(?,?,?) ON CONFLICT DO NOTHING',
            args: [simulation.startsAt, issuedAt, getCanonicalResearchJson(simulation)],
          });
        const sample = Number.isFinite(current.features.normalizedDistance)
          ? current.checkpoint
          : null;
        // A single training/evaluation example per round and time bucket.
        // More frequent market observations remain available for simulation.
        const record = {
          ...current,
          estimate,
          comparisonsAt: comparisons?.cutoff ?? null,
          ...(contextual && { contextual, contextPathHash: history?.hash ?? null }),
        };
        const saved = await tx.execute({
          sql: `INSERT INTO recovery_observations(starts_at,observed_at,issued_at,checkpoint,payload)
            SELECT ?,?,?,CASE WHEN EXISTS (SELECT 1 FROM recovery_observations
              WHERE starts_at=? AND checkpoint=?) THEN NULL ELSE ? END,?
            WHERE NOT EXISTS (SELECT 1 FROM recovery_observations WHERE starts_at=? AND observed_at>=?)`,
          args: [
            round.startsAt,
            observedAt,
            issuedAt,
            round.startsAt,
            sample,
            sample,
            getCanonicalResearchJson(record),
            round.startsAt,
            observedAt,
          ],
        });
        await tx.commit();
        return saved.rowsAffected ? respond(estimate, contextual) : null;
      } finally {
        tx.close();
      }
    });
  };
};

const compareWarnings = (rows) => {
  const summarize = (key) => {
    const warning = (row) => row[key];
    return {
      alerts: rows.filter(warning).length,
      falseAlerts: rows.filter((row) => warning(row) && row.outcome === 'UP').length,
      misses: rows.filter((row) => !warning(row) && row.outcome === 'DOWN').length,
    };
  };
  const matched = rows.filter(
    (row) => Number.isFinite(row.baseline) && Number.isFinite(row.probabilityUp),
  );
  const score = (key) => {
    const { scored, accuracy, brier, logLoss, ece } = scoreProbabilities(
      matched.map((row) => ({
        outcome: row.outcome,
        probabilityUp: row[key],
      })),
    );
    return { scored, accuracy, brier, logLoss, ece };
  };
  return {
    version: contextMonitorVersion,
    observations: rows.length,
    baseline: { ...score('baseline'), ...summarize('legacyWarning') },
    contextual: { ...score('probabilityUp'), ...summarize('warning') },
  };
};

export const readRecoveryReport = async (tx, asOf) => {
  const round = getOpeningRound(asOf);
  const live = await tx.execute({
    sql: `SELECT json_extract(payload,'$.estimate') AS estimate,
      json_extract(payload,'$.contextual') AS contextual FROM recovery_observations
      WHERE starts_at=? AND issued_at<=? AND observed_at>? ORDER BY observed_at DESC LIMIT 1`,
    args: [round.startsAt, asOf, asOf - 15000],
  });
  const simulation = await tx.execute({
    sql: `SELECT COUNT(*) AS eligible,
      SUM(json_extract(payload,'$.quantity')>0) AS filled,
      SUM(json_extract(payload,'$.status') IN ('unavailable','missing-fill-evidence','missing-exit-evidence')) AS unavailable,
      COUNT(json_extract(payload,'$.netProfit')) AS settled,
      SUM(json_extract(payload,'$.netProfit')) AS netProfit FROM recovery_simulations WHERE recorded_at<=?`,
    args: [asOf],
  });
  const days = 7;
  const scores = await tx.execute({
    sql: `SELECT o.checkpoint AS seconds,r.outcome,json_extract(o.payload,'$.direction') AS direction,
      json_extract(o.payload,'$.estimate.probabilityWin') AS probabilityWin,
      json_extract(o.payload,'$.estimate.status') AS status,
      json_extract(o.payload,'$.contextual.status') AS contextStatus,
      json_extract(o.payload,'$.contextual.version') AS contextVersion,
      json_extract(o.payload,'$.contextual.probabilityWin') AS contextualWin,
      json_extract(o.payload,'$.contextFeatures') IS NOT NULL AS comparable
      FROM recovery_observations o JOIN round_learning_reviews r USING(starts_at)
      WHERE o.checkpoint IS NOT NULL AND o.starts_at>=? AND r.expires_at<=? AND ${verified} AND ${matching}`,
    args: [asOf - days * 86400000, asOf, asOf, asOf, asOf],
  });
  const groups = new Map();
  const experimental = new Map();
  for (const row of scores.rows) {
    const group = groups.get(row.seconds) ?? [];
    groups.set(row.seconds, group);
    if (
      row.comparable &&
      row.contextVersion === contextMonitorVersion &&
      ['UP', 'DOWN'].includes(row.direction)
    ) {
      const comparisons = experimental.get(row.seconds) ?? [];
      comparisons.push({
        baseline: row.probabilityWin,
        probabilityUp: row.contextualWin,
        outcome: row.direction === row.outcome ? 'UP' : 'DOWN',
        legacyWarning: ['Likely reversal', 'High loss probability'].includes(row.status),
        warning: ['Likely reversal', 'Confirmed reversal'].includes(row.contextStatus),
      });
      experimental.set(row.seconds, comparisons);
    }
    if (Number.isFinite(row.probabilityWin))
      group.push({
        probabilityUp: row.probabilityWin,
        outcome: row.direction === row.outcome ? 'UP' : 'DOWN',
        warning: ['Likely reversal', 'High loss probability'].includes(row.status),
      });
  }
  const checkpoints = [...groups]
    .map(([seconds, rows]) => ({
      seconds,
      ...scoreProbabilities(rows),
      alerts: rows.filter((row) => row.warning).length,
      falseAlerts: rows.filter((row) => row.warning && row.outcome === 'UP').length,
      misses: rows.filter((row) => !row.warning && row.outcome === 'DOWN').length,
    }))
    .sort((a, b) => b.seconds - a.seconds);
  const { eligible, filled, unavailable, netProfit, settled } = simulation.rows[0];
  return {
    latest: live.rows.length ? JSON.parse(live.rows[0].estimate) : null,
    latestContextual: live.rows[0]?.contextual ? JSON.parse(live.rows[0].contextual) : null,
    contextualCheckpoints: [...experimental]
      .map(([seconds, rows]) => ({ seconds, ...compareWarnings(rows) }))
      .sort((a, b) => b.seconds - a.seconds),
    days,
    checkpoints,
    simulation: {
      eligible,
      filled: filled ?? 0,
      unavailable: unavailable ?? 0,
      netProfit,
      settled,
    },
  };
};
