import { reviewRoundEvidence } from '@/features/ForecastResearch/features/ForecastJournal/utils/roundReviewEvidence.utils';
import { recordSettlement } from '../probabilistic/receipts.repository';
import { getOpeningReviewSignals } from '@/features/ForecastResearch/features/ForecastJournal/utils/openingReviewSignals.utils';
import { matchesOpeningGuardIncumbent } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { isRecordedSupportVersion } from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

const readCandidateReceipt = async (tx, opening, asOf) => {
  if (
    !(
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='round_opening_guard_comparisons'",
      )
    ).rows.length
  )
    return null;
  const { rows } = await tx.execute({
    sql: `SELECT c.comparison,c.issued_at FROM round_opening_guard_comparisons c JOIN round_openings o ON o.round_key=c.round_key AND c.opening_hash=o.content_hash
      WHERE c.round_key=? AND c.issued_at>=o.issued_at AND c.issued_at<? AND c.issued_at<=? AND json_valid(c.comparison)`,
    args: [opening.round.key, opening.round.startsAt, asOf],
  });
  const shadow = rows.length ? JSON.parse(rows[0].comparison) : null;
  const candidate = shadow?.observedSupport;
  if (
    !matchesOpeningGuardIncumbent(shadow, opening.technical) ||
    !isRecordedSupportVersion(candidate?.modelVersion) ||
    !['UP', 'DOWN'].includes(candidate.side) ||
    typeof candidate.rule !== 'string'
  )
    return null;
  return {
    call: {
      side: candidate.side,
      rule: candidate.rule,
      version: candidate.modelVersion,
      issuedAt: rows[0].issued_at,
    },
    support: candidate.observedSupport ?? null,
  };
};

const readReviewAssessments = async (tx, opening, asOf) => {
  const { round } = opening;
  let after = round.startsAt - 1;
  const assessments = [];
  for (;;) {
    // Full assessment payloads include price-path and book evidence. Bound the
    // result size for remotely hosted archives as well as local databases.
    const { rows } = await tx.execute({
      sql: `SELECT observed_at,issued_at,payload FROM round_monitoring_assessments
        WHERE round_key=? AND observed_at>? AND issued_at<=?
        AND json_valid(payload) ORDER BY observed_at LIMIT 4`,
      args: [round.key, after, asOf],
    });
    for (const row of rows) {
      const item = JSON.parse(row.payload);
      if (
        item?.schemaVersion === 'round-monitoring-v1' &&
        item.round?.key === round.key &&
        item.round.startsAt === round.startsAt &&
        item.round.expiresAt === round.expiresAt &&
        item.observedAt === row.observed_at &&
        item.issuedAt === row.issued_at &&
        item.observedAt <= item.issuedAt &&
        item.openingDecisionAt === opening.decision.issuedAt &&
        item.openingIssuedAt === opening.technicalIssuedAt
      )
        assessments.push(item);
    }
    if (rows.length < 4) return assessments;
    after = rows.at(-1).observed_at;
  }
};

export const saveRoundReview = async (tx, { opening, issue, resolution, asOf }) => {
  const { round, decision, technical } = opening;
  if (resolution.status === 'verified' || resolution.status === 'conflicting')
    await recordSettlement(tx, round, resolution, asOf);
  const prediction = issue.status === 'issued' ? issue.side : null;
  const officialSide =
    resolution.status === 'verified' ? (resolution.outcome.result === 'yes' ? 'UP' : 'DOWN') : null;
  const assessments =
    prediction && asOf >= round.expiresAt ? await readReviewAssessments(tx, opening, asOf) : [];
  const candidate = prediction ? await readCandidateReceipt(tx, opening, asOf) : null;
  const review = {
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    prediction,
    originalCall: decision?.side ?? null,
    issueStatus: issue.status,
    outcome: officialSide,
    outcomeStatus: resolution.status,
    officialAvailableAt: resolution.availableAt,
    officialReceipt: resolution.outcome,
    modelVersion: technical?.modelVersion ?? null,
    chartModelVersion: technical?.chart?.roundHorizon?.modelSelection?.modelId ?? null,
    rule: technical?.trend?.method ?? decision?.reason ?? null,
    sourceId: technical?.series?.sourceId ?? null,
    issuedAt: decision?.issuedAt ?? null,
    cutoffAt: technical?.decisionAt ?? null,
    anchor: technical?.anchor ?? null,
    lookbackMs: technical?.chart?.lookbackMs ?? null,
    firstObservationAt: technical?.trend?.firstObservationAt ?? null,
    dataQuality: technical?.dataQuality ?? null,
    candidateCall: candidate?.call ?? null,
    observedSupport: technical?.trend?.observedSupport ?? candidate?.support ?? null,
    observationCount: technical?.trend?.observationCount ?? null,
    ...getOpeningReviewSignals(technical, prediction),
    inputAvailability: technical?.inputAvailability ?? null,
    analysis: reviewRoundEvidence({
      opening,
      assessments,
      officialSide,
      outcomeStatus: resolution.status,
      asOf,
      issueStatus: issue.status,
    }),
  };
  await tx.execute({
    sql: `INSERT INTO round_learning_reviews(starts_at,expires_at,prediction,outcome,issue_status,outcome_status,payload)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(starts_at) DO UPDATE SET prediction=excluded.prediction,
      outcome=excluded.outcome,issue_status=excluded.issue_status,outcome_status=excluded.outcome_status,payload=excluded.payload`,
    args: [
      round.startsAt,
      round.expiresAt,
      prediction,
      officialSide,
      issue.status,
      resolution.status,
      JSON.stringify(review),
    ],
  });
};

export const readRoundReviews = async (tx, before, limit, asOf) => {
  const { rows } = await tx.execute({
    sql: `SELECT r.payload,j.status,j.result_reason AS resultReason,j.ticker FROM round_learning_reviews r
      LEFT JOIN forecast_journal j ON j.starts_at=r.starts_at
      ${before == null ? '' : 'WHERE r.starts_at<?'} ORDER BY r.starts_at DESC LIMIT ?`,
    args: [...(before == null ? [] : [before]), limit + 1],
  });
  const reviews = rows.slice(0, limit).map(({ payload, status, resultReason, ticker }) => {
    const review = JSON.parse(payload);
    if (review.analysis) delete review.analysis.earlyExit;
    const pendingReason =
      status !== 'pending'
        ? null
        : review.startsAt > asOf
          ? 'before_open'
          : review.expiresAt > asOf
            ? 'round_open'
            : !ticker
              ? 'awaiting_contract'
              : !review.outcome
                ? 'awaiting_settlement'
                : 'awaiting_trade_history';
    return { ...review, status, resultReason, pendingReason };
  });
  return { reviews, reviewNextBefore: rows.length > limit ? reviews.at(-1).startsAt : null };
};

// The recorder owns schedule coverage. Commit missed slots and its cursor together.
// Bound each catch-up batch so a long outage never monopolizes the opening writer.
export const recordMissingSchedule = async (tx, asOf) => {
  const current = getOpeningRound(asOf);
  const progress = (
    await tx.execute('SELECT through_start FROM round_learning_coverage WHERE slot=1')
  ).rows[0];
  const first = progress
    ? progress.through_start + openingRoundDurationMs
    : ((await tx.execute('SELECT MIN(starts_at) AS first FROM round_learning_reviews')).rows[0]
        .first ?? current.startsAt);
  if (first > current.startsAt) return;
  const last = Math.min(current.startsAt, first + 95 * openingRoundDurationMs);
  const gaps = [];
  for (let at = first; at <= last; at += openingRoundDurationMs) {
    const key = getOpeningRound(at).key;
    gaps.push({
      sql: `INSERT INTO round_opening_gaps(round_key,recorded_at)
      SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM round_openings WHERE round_key=?)
      ON CONFLICT(round_key) DO NOTHING`,
      args: [key, asOf, key],
    });
  }
  await tx.batch(gaps);
  await tx.execute({
    sql: 'INSERT INTO round_learning_coverage(slot,through_start) VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET through_start=excluded.through_start',
    args: [last],
  });
};
