import 'server-only';
import { requiredExamples } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/pretraining.utils';
import { nextReview } from './reviewSchedule.utils';
import { readDataset } from './dataset.repository';
import { getResearchReadTransaction } from '../research.connection';

const day = 86400000;
const failureReasons = {
  failed: 'Failure cause unavailable',
  failed_timeout: 'Worker timed out',
  failed_busy: 'Database busy',
  failed_storage: 'Storage error',
  failed_launch: 'Worker could not start',
};
const countBy = (rows, getKey) => {
  const counts = {};
  for (const row of rows) {
    const reason = getKey(row);
    if (reason) counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
};

export const latestPretraining = async (tx, asOf) =>
  (
    await tx.execute({
      sql: 'SELECT sequence,examples,artifact_id,published_at,effective_open,report FROM probabilistic_pretraining WHERE published_at<=? ORDER BY sequence DESC LIMIT 1',
      args: [asOf],
    })
  ).rows[0];

// A read-only progress poll scans at most the latest week after the worker's
// first checkpoint. Each review rechecks the entire archive and supersedes it.
export const checkpointProgress = async (tx, rows, asOf) => {
  const recent = rows.find((row) => row.startsAt >= asOf - 7 * day);
  if (!recent) return;
  const prior = summarizeInputs(
    rows.filter((row) => row.startsAt < recent.startsAt),
    asOf,
  );
  prior.damaged = rows
    .filter((row) => row.exclusion === 'damaged_source' && row.startsAt >= recent.startsAt)
    .map((row) => row.startsAt);
  await tx.execute({
    sql: 'INSERT INTO probabilistic_progress(reviewed_at,resume_at,summary) VALUES(?,?,?) ON CONFLICT DO NOTHING',
    args: [asOf, recent.startsAt, JSON.stringify(prior)],
  });
};

export const summarizeInputs = (rows, asOf, prefix = {}) => {
  const snapshots = rows.filter((row) => row.snapshot);
  const completed = snapshots.filter((row) => row.expiresAt <= asOf);
  const eligible = rows.filter((row) => row.valid && row.outcome);
  const exclusions = countBy(rows, (row) =>
    row.snapshot ? (row.exclusion ?? (row.valid ? null : row.reason)) : row.reason,
  );
  for (const [reason, count] of Object.entries(prefix.exclusions ?? {}))
    exclusions[reason] = (exclusions[reason] ?? 0) + count;
  const since = Math.max(prefix.snapshots ? 0 : (rows[0]?.startsAt ?? asOf), asOf - 7 * day);
  const recent = eligible.filter((row) => row.startsAt >= since);
  const ratePerDay =
    recent.length >= 2 && asOf > since ? (recent.length * day) / (asOf - since) : null;
  const total = eligible.length + (prefix.eligible ?? 0);
  const remaining = Math.max(0, requiredExamples - total);
  return {
    snapshots: snapshots.length + (prefix.snapshots ?? 0),
    completed: completed.length + (prefix.completed ?? 0),
    verified: completed.filter((row) => row.outcome).length + (prefix.verified ?? 0),
    gaps: rows.length - snapshots.length + (prefix.gaps ?? 0),
    exclusions,
    eligible: total,
    required: requiredExamples,
    percent: 100 * Math.min(1, total / requiredExamples),
    since,
    ratePerDay,
    estimatedReadyAt:
      remaining && ratePerDay ? Math.ceil(asOf + (remaining * day) / ratePerDay) : null,
    lastSuccessfulAt:
      eligible.reduce(
        (latest, row) => Math.max(latest, row.settledAt),
        prefix.lastSuccessfulAt ?? 0,
      ) || null,
    firstShadowAt: prefix.firstShadowAt ?? rows.find((row) => row.direction)?.issuedAt ?? null,
  };
};

export const readTrainingProgress = async (client, asOf) => {
  const tx = await getResearchReadTransaction(client);
  try {
    const schema = await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='probabilistic_progress'",
    );
    if (!schema.rows.length)
      return {
        asOf,
        status: 'awaiting_recorder',
        ...summarizeInputs([], asOf),
        recorder: { health: 'unknown', lastSeenAt: null },
        pretraining: { status: 'unavailable', required: requiredExamples, eligible: 0 },
      };
    const checkpoint = (
      await tx.execute({
        sql: 'SELECT * FROM probabilistic_progress WHERE reviewed_at<=? ORDER BY reviewed_at DESC LIMIT 1',
        args: [asOf],
      })
    ).rows[0];
    const prefix = checkpoint ? JSON.parse(checkpoint.summary) : {};
    const rows = await readDataset(tx, asOf, { from: checkpoint?.resume_at ?? 0 });
    const damaged = new Set(prefix.damaged);
    for (const row of rows)
      if (damaged.has(row.startsAt)) {
        row.valid = false;
        row.exclusion = 'damaged_source';
      }
    const summary = summarizeInputs(rows, asOf, prefix);
    const early = await latestPretraining(tx, asOf);
    const stats = (
      await tx.execute({
        sql: `SELECT
    (SELECT issued_at FROM recovery_observations WHERE issued_at<=:at ORDER BY starts_at DESC,observed_at DESC LIMIT 1) AS recovery,
    (SELECT MAX(recorded_at) FROM probabilistic_attempts WHERE recorded_at<=:at) AS attempt,
    (SELECT MAX(published_at) FROM probabilistic_training WHERE published_at<=:at) AS fit,
    (SELECT status FROM probabilistic_training WHERE published_at<=:at ORDER BY sequence DESC LIMIT 1) AS status,
    (SELECT action FROM probabilistic_deployments WHERE recorded_at<=:at AND effective_open<=:at ORDER BY sequence DESC LIMIT 1) AS action,
    (SELECT MAX(recorded_at) FROM probabilistic_reviews WHERE recorded_at<=:at AND retry_at IS NOT NULL) AS failure,
    (SELECT status FROM probabilistic_reviews WHERE recorded_at<=:at AND retry_at IS NOT NULL ORDER BY sequence DESC LIMIT 1) AS failure_status`,
        args: { at: asOf },
      })
    ).rows[0];
    const job = (
      await tx.execute({
        sql: 'SELECT * FROM probabilistic_reviews WHERE recorded_at<=? ORDER BY sequence DESC LIMIT 1',
        args: [asOf],
      })
    ).rows[0];
    const retryAt = job?.retry_at ?? null;
    const lastSeenAt = Math.max(stats.attempt, stats.recovery, job?.recorded_at ?? 0) || null;
    const lastAttemptAt = Math.max(stats.fit, early?.published_at ?? 0, stats.failure) || null;
    return {
      ...summary,
      asOf,
      status:
        stats.action ?? (stats.status === 'ready' ? 'trained' : (stats.status ?? 'collecting')),
      recorder: {
        health: !lastSeenAt ? 'unknown' : asOf - lastSeenAt > 120000 ? 'stale' : 'observed',
        lastSeenAt,
      },
      lastAttemptAt,
      lastReviewAt: job?.recorded_at ?? null,
      lastFailureAt: stats.failure,
      lastFailureReason: failureReasons[stats.failure_status] ?? null,
      retryAt,
      nextReviewAt: retryAt ?? nextReview(asOf, job?.started_at),
      stageReason:
        retryAt != null
          ? 'The scheduled learning review failed. Automatic retry is scheduled.'
          : null,
      pretraining: {
        eligible: early?.examples ?? 0,
        required: requiredExamples,
        publishedAt: early?.artifact_id ? early.published_at : null,
        status: stats.action
          ? 'retired'
          : early?.artifact_id
            ? 'experimental'
            : early
              ? 'insufficient_data'
              : 'unavailable',
      },
    };
  } finally {
    tx.close();
  }
};
