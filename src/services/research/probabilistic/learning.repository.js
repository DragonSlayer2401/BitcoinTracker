import 'server-only';
import { readArchive } from './archive.repository';
import { latestPretraining, checkpointProgress } from './progress.repository';
import {
  fitArchive,
  requiredExamples,
} from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/pretraining.utils';
import { predictProbability } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { trainCandidate } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/training.utils';
import {
  assessDeployment,
  isOperationalFault,
  prospectiveMetrics,
  measureDrift,
} from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/prospective.utils';
import { evaluateDistributions } from '@/features/Forecasting/features/ProbabilisticForecast/utils/scenarios.utils';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getResearchReadTransaction, getResearchWriteTransaction } from '../research.connection';
import { readRecoveryReport } from '../roundMonitoring/recovery.repository';
import { readContextReport } from '../contextual/contextual.repository';
import { readDataset } from './dataset.repository';
import { digest, storeSource } from './receipts.repository';

const latestRun = async (tx, asOf) =>
  (
    await tx.execute({
      sql: `SELECT sequence,published_at,artifact_id,examples,status,report FROM probabilistic_training WHERE published_at<=? ORDER BY sequence DESC LIMIT 1`,
      args: [asOf],
    })
  ).rows[0];

const deployments = async (tx, asOf) =>
  (
    await tx.execute({
      sql: `SELECT sequence,recorded_at,effective_open,artifact_id,action,reason FROM probabilistic_deployments WHERE recorded_at<=? ORDER BY sequence`,
      args: [asOf],
    })
  ).rows;

const readStudy = async (tx, asOf, includeContext = false) => {
  const history = await deployments(tx, asOf);
  const last = history.at(-1);
  const active = last?.action === 'promoted';
  const evaluating = active || last?.action === 'shadow';
  const rows = await readDataset(tx, asOf, { includeContext });
  const sample = rows.filter((row) => row.valid && row.outcome);
  const run = await latestRun(tx, asOf);
  const candidate = evaluating ? rows.filter((row) => row.startsAt >= last.effective_open) : [];
  const trial = history.filter((d) => d.action === 'shadow').length;
  // Close the cohort by schedule, never by the order in which outcomes arrive.
  // Late verification cannot turn an earlier unresolved disagreement into a win.
  // If a receipt is withdrawn or corrected later, revoke its credit too.
  const mature = candidate
    .filter((row) => row.expiresAt <= asOf - 86400000)
    .map((row) => {
      if (row.artifactId && row.artifactId !== last.artifact_id)
        return { ...row, valid: false, reason: 'wrong_artifact' };
      return row.settledAt <= row.expiresAt + 86400000 ? row : { ...row, outcome: null };
    });
  const urgent = candidate.filter((row) => isOperationalFault(row, last.artifact_id));
  const assessment = active
    ? await assessActive(tx, last.sequence, urgent, mature, trial || 1, asOf)
    : assessDeployment(urgent.length ? urgent : mature, trial || 1, false, asOf);
  return { rows, sample, history, last, run, candidate, assessment, evaluating };
};

// Disjoint scheduled cohorts and a fresh alpha allocation per safety review.
// Integrity failures are operational faults and do not wait for a settlement.
const assessActive = async (tx, deployment, failure, mature, trial, asOf) => {
  if (failure.length) return assessDeployment(failure, trial, true);
  const { rows } = await tx.execute({
    sql: 'SELECT look,cutoff FROM probabilistic_safety_reviews WHERE deployment=? AND recorded_at<=? ORDER BY look DESC LIMIT 1',
    args: [deployment, asOf],
  });
  const look = (rows[0]?.look ?? 0) + 1;
  const remaining = rows.length ? mature.filter((row) => row.startsAt > rows[0].cutoff) : mature;
  const check = assessDeployment(
    remaining,
    ((trial + look - 2) * (trial + look - 1)) / 2 + trial,
    true,
    asOf,
  );
  return { ...check, look };
};

const recordTransition = async (tx, action, id, reason, evaluation, at) => {
  const effective = getOpeningRound(at + nextRoundLeadMs).expiresAt;
  await tx.execute({
    sql: 'INSERT INTO probabilistic_deployments(recorded_at,effective_open,artifact_id,action,reason,evaluation) VALUES(?,?,?,?,?,?)',
    args: [at, effective, id, action, reason, JSON.stringify(evaluation)],
  });
  return { action, id, effective, reason };
};

export const rollbackProbabilisticModel = async (tx, asOf, reason) => {
  if (!reason?.trim()) throw new Error('Provide a rollback reason.');
  const last = (await deployments(tx, Number.MAX_SAFE_INTEGER)).at(-1);
  if (!last || last.recorded_at > asOf || !['shadow', 'promoted'].includes(last.action))
    return null;
  return recordTransition(
    tx,
    'rolled_back',
    last.artifact_id,
    reason.trim(),
    { manual: true },
    asOf,
  );
};

const readSnapshot = async (client, work) => {
  const tx = await getResearchReadTransaction(client);
  try {
    return await work(tx);
  } finally {
    tx.close();
  }
};

export const readModelReport = (client, asOf) =>
  readSnapshot(client, async (tx) => {
    const exists = await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='probabilistic_openings'",
    );
    if (!exists.rows.length) return { status: 'awaiting_recorder' };
    const { rows, sample, run, candidate, history, assessment, evaluating } = await readStudy(
      tx,
      asOf,
    );
    const legacy = await tx.execute({
      sql: `SELECT count(*) AS count FROM round_openings r WHERE issued_at<=? AND NOT EXISTS
 (SELECT 1 FROM probabilistic_openings p WHERE 'kalshi/KXBTC15M/BTC-USD/'||p.starts_at||'/'||p.expires_at=r.round_key)`,
      args: [asOf],
    });
    const evaluations = await tx.execute({
      sql: `SELECT published_at AS publishedAt,artifact_id AS id,examples,
 json_extract(report,'$.validation.selected.accuracy') AS accuracy,json_extract(report,'$.validation.selected.brier') AS brier
 FROM probabilistic_training WHERE published_at<=? ORDER BY sequence DESC LIMIT 20`,
      args: [asOf],
    });
    const report = run ? JSON.parse(run.report) : null;
    const earlySchema = await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE name='probabilistic_pretraining'",
    );
    const early = earlySchema.rows.length ? await latestPretraining(tx, asOf) : null;
    return {
      status: run?.status ?? 'collecting',
      asOf,
      legacy: legacy.rows[0].count,
      eligible: sample.length,
      training: report,
      pretraining: early
        ? {
            ...JSON.parse(early.report),
            publishedAt: early.published_at,
            prospective: prospectiveMetrics(rows.filter((row) => row.reconstructed)),
          }
        : null,
      publishedAt: run?.published_at ?? null,
      evaluations: evaluations.rows,
      history,
      assessment: evaluating ? assessment : null,
      overall: prospectiveMetrics(rows),
      candidate: prospectiveMetrics(candidate),
      drift: measureDrift(candidate),
      recovery: await readRecoveryReport(tx, asOf),
      contextual: await readContextReport(tx, asOf).catch(() => null),
    };
  });

const compactExample = ({
  startsAt,
  expiresAt,
  decisionAt,
  settledAt,
  sourceHash,
  settlementHash,
  features,
  anchor,
  evidence,
  outcome,
  target,
  close,
  pathBars,
  pathAvailableAt,
  proxyOpen,
  proxyTwapOpen,
  proxyTwapClose,
  proxyClose,
  proxyAvailableAt,
  basisPairs,
}) => ({
  startsAt,
  expiresAt,
  decisionAt,
  settledAt,
  sourceHash,
  settlementHash,
  anchor,
  features: Object.fromEntries(
    [
      'timing_observationHorizon',
      'volatility_realizedVolatility30',
      'efficiency_erSlow',
      'momentum_return15',
      'pattern_direction',
    ].map((key) => [key, features[key]]),
  ),
  evidence: { ...evidence, indicators: undefined, supporting: undefined, opposing: undefined },
  outcome,
  target,
  close,
  pathBars,
  pathAvailableAt,
  proxyOpen,
  proxyTwapOpen,
  proxyTwapClose,
  proxyClose,
  proxyAvailableAt,
  basisPairs,
});

// The scheduler runs this in a separate process. Release the read transaction
// before fitting. A concurrent publisher invalidates this job, never its predecessor.
export const advanceLearning = async (client, now = Date.now) => {
  const asOf = now();
  const study = await readSnapshot(client, async (tx) => {
    const state = await readStudy(tx, asOf, true);
    const early = await latestPretraining(tx, asOf);
    const archive =
      !state.last && !early?.artifact_id && state.sample.length < requiredExamples
        ? await readArchive(tx, asOf)
        : null;
    return { ...state, early, archive };
  });
  const historical = study.archive ? fitArchive(study.archive, asOf) : null;
  const publishEarly =
    historical &&
    (!study.early || historical.report.eligible !== study.early.examples || historical.artifact);
  const { sample, last, assessment, run, evaluating } = study;
  const due =
    !run ||
    sample.length >= run.examples + 96 ||
    (run.examples < requiredExamples && sample.length >= requiredExamples);
  const train = due ? trainCandidate(sample, asOf) : null;
  if (train?.artifact) {
    predictProbability(train.artifact, sample.at(-1).features, asOf);
    train.report.distributions = evaluateDistributions(sample, asOf);
  }
  const transition =
    evaluating && ['promoted', 'rejected', 'rolled_back'].includes(assessment.action);
  const retention = evaluating && assessment.action === 'retained';

  const tx = await getResearchWriteTransaction(client);
  try {
    const previous = await latestRun(tx, Number.MAX_SAFE_INTEGER);
    const current = (await deployments(tx, Number.MAX_SAFE_INTEGER)).at(-1);
    if (
      previous?.sequence !== run?.sequence ||
      current?.sequence !== last?.sequence ||
      (publishEarly &&
        (await latestPretraining(tx, Number.MAX_SAFE_INTEGER))?.sequence !== study.early?.sequence)
    )
      return { status: 'superseded' };
    let change = null;
    if (publishEarly) {
      const cohort = historical.artifact
        ? await storeSource(
            tx,
            historical.examples.map(
              ({
                startsAt,
                features,
                outcome,
                decisionAt,
                settledAt,
                sourceHash,
                settlementHash,
              }) => ({
                startsAt,
                features,
                outcome,
                decisionAt,
                settledAt,
                sourceHash,
                settlementHash,
              }),
            ),
          )
        : null;
      const publishedAt = now();
      const model = historical.artifact
        ? JSON.stringify({ ...historical.artifact, publishedAt, cohortHash: cohort, asOf })
        : null;
      await tx.execute({
        sql: 'INSERT INTO probabilistic_pretraining(published_at,effective_open,examples,artifact_id,artifact,report,cohort_hash) VALUES(?,?,?,?,?,?,?)',
        args: [
          publishedAt,
          getOpeningRound(publishedAt + nextRoundLeadMs).expiresAt,
          historical.report.eligible,
          model ? digest(model) : null,
          model,
          JSON.stringify(historical.report),
          cohort,
        ],
      });
    }
    if (assessment.look && (retention || transition)) {
      const persisted = await tx.execute({
        sql: 'INSERT INTO probabilistic_safety_reviews(deployment,look,cutoff,recorded_at,evaluation) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
        args: [
          last.sequence,
          assessment.look,
          assessment.cutoff,
          now(),
          JSON.stringify(assessment),
        ],
      });
      if (!persisted.rowsAffected) return { status: 'superseded' };
    }
    if (transition)
      change = await recordTransition(
        tx,
        assessment.action,
        last.artifact_id,
        assessment.reason,
        assessment,
        now(),
      );
    if (train) {
      // All input packets and official receipts remain independently addressable.
      // Bound the compressed scenario reference set kept alongside each new fit.
      const cohort = train.artifact
        ? await storeSource(tx, sample.slice(-960).map(compactExample))
        : null;
      const trainingCohortHash = train.artifact
        ? await storeSource(
            tx,
            sample.map((row) => [row.startsAt, row.sourceHash, row.settlementHash]),
          )
        : null;
      const publishedAt = now();
      const model = train.artifact
        ? JSON.stringify({
            ...train.artifact,
            publishedAt,
            cohortHash: cohort,
            trainingCohortHash,
            asOf,
          })
        : null;
      const id = model ? digest(model) : null;
      await tx.execute({
        sql: `INSERT INTO probabilistic_training(published_at,examples,status,artifact_id,artifact,report,cohort_hash) VALUES(?,?,?,?,?,?,?)`,
        args: [
          publishedAt,
          sample.length,
          train.status,
          id,
          model,
          JSON.stringify(train.report),
          cohort,
        ],
      });
      if (id && !evaluating)
        change = await recordTransition(
          tx,
          'shadow',
          id,
          'New chronological fit. Prospective scoring starts at the next full decision window.',
          {},
          now(),
        );
    }
    await checkpointProgress(tx, study.rows, asOf);
    const status = train?.status ?? (transition || retention ? 'evaluated' : 'collecting');
    await tx.execute({
      sql: 'INSERT INTO probabilistic_reviews(started_at,recorded_at,status,eligible) VALUES(?,?,?,?)',
      args: [asOf, now(), status, sample.length],
    });
    await tx.commit();
    return { status, eligible: sample.length, ...(change ? { change } : {}), assessment };
  } finally {
    tx.close();
  }
};
