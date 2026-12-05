import { COINBASE_CLOSE_RISK } from '@/features/Forecasting/features/RoundForecast/utils/recoveryHistory.config';
import {
  classifyRoundOpening,
  resolveRoundOutcome,
} from '../../DirectionalLearning/utils/roundEvaluationEvidence.utils';
import {
  readRecordedSettlementStatus,
  readRoundAssessmentTrajectory,
} from './roundMonitoringEvaluation.utils';

const add = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const nativeVerdict = (value, side, assessment) => {
  if (value.version === COINBASE_CLOSE_RISK) {
    const risk = assessment.thesis.settlementRisk;
    const status = readRecordedSettlementStatus(assessment);
    const usable =
      status !== 'unavailable' &&
      risk?.version === COINBASE_CLOSE_RISK &&
      value.side === side &&
      value.sourceId === risk.sourceId &&
      value.sampleCount === risk.sampleCount &&
      value.currentPrice === risk.currentPrice &&
      value.target === risk.target &&
      Number.isSafeInteger(value.possibleWins) &&
      value.possibleWins === risk.possibleWins &&
      value.possibleWins >= 0 &&
      value.possibleWins <= value.sampleCount;
    return {
      sourceId: value.sourceId,
      version: value.version,
      currentPrice: value.currentPrice,
      phase: value.remainingMs <= 60_000 ? 'closing-minute' : 'before-closing-minute',
      requiredMove: usable
        ? Math.max(
            0,
            side === 'UP' ? value.target - value.currentPrice : value.currentPrice - value.target,
          )
        : null,
      onWinningSide:
        usable &&
        (side === 'UP' ? value.currentPrice >= value.target : value.currentPrice < value.target),
      status: usable
        ? value.possibleWins === 0
          ? 'unlikely'
          : 'within-observed-range'
        : 'unavailable',
      reason: value.reason,
      samples: value.sampleCount,
      matches: value.possibleWins,
      settlementWarning: usable && ['confirmed-reversal', 'weakening'].includes(status),
    };
  }
  return { status: 'unavailable', reason: 'unverified_warning_evidence' };
};
const riskFreshAt = (assessment, at) =>
  assessment.thesis.settlementRisk?.version === COINBASE_CLOSE_RISK &&
  Number.isSafeInteger(assessment.thesis.settlementRisk.anchorAt) &&
  at >= assessment.thesis.settlementRisk.anchorAt &&
  at - assessment.thesis.settlementRisk.anchorAt <= 20_000;
const hasRecoveryWarning = ({ requirement }) =>
  requirement.status === 'unlikely' && requirement.settlementWarning !== false;
const trajectory = (row, asOf) =>
  readRoundAssessmentTrajectory(row, asOf, {
    acceptedAssessments: 0,
    duplicateAssessments: 0,
    excludedAssessments: 0,
    conflictingTrajectories: 0,
  });

export const readArchivedRecoveryChecks = (row, assessments) =>
  assessments.map((assessment) => {
    const { thesis, observedAt, issuedAt } = assessment;
    const native = thesis.recovery?.requirement;
    if (
      native?.version === COINBASE_CLOSE_RISK &&
      native.side === row.opening.decision.side &&
      native.remainingMs === row.opening.round.expiresAt - observedAt
    ) {
      return {
        observedAt,
        issuedAt,
        native: true,
        requirement:
          issuedAt - observedAt < 15_000 && riskFreshAt(assessment, issuedAt)
            ? nativeVerdict(native, row.opening.decision.side, assessment)
            : { status: 'unavailable', reason: 'stale_at_publication' },
      };
    }
    return {
      observedAt,
      issuedAt,
      native: false,
      requirement: { status: 'unavailable', reason: 'coinbase_assessment_unavailable' },
    };
  });

export const readDeliveredRecoveryChecks = (row, assessments, deliveries) => {
  const known = new Map(assessments.map((item) => [item.id, item]));
  const points = [];
  for (const [index, delivery] of deliveries.entries()) {
    const received = delivery.payload?.assessment;
    const saved = known.get(received?.id);
    if (
      !saved ||
      saved.round.key !== row.opening.round.key ||
      received.issuedAt !== saved.issuedAt ||
      received.issuedAt > delivery.at ||
      delivery.at >= saved.round.expiresAt
    )
      continue;
    const value = received.thesis?.recovery?.requirement;
    if (
      value?.version !== COINBASE_CLOSE_RISK ||
      value.side !== row.opening.decision.side ||
      value.remainingMs !== saved.round.expiresAt - saved.observedAt ||
      JSON.stringify(value) !== JSON.stringify(saved.thesis.recovery?.requirement) ||
      JSON.stringify(received.thesis.settlementRisk) !== JSON.stringify(saved.thesis.settlementRisk)
    )
      continue;
    // Keep the local reader's latest response until its next poll, the dashboard
    // freshness limit or contract close. Censor a missed two-second poll.
    const nextReceipt = deliveries[index + 1]?.at;
    const visibleUntil =
      nextReceipt > delivery.at && nextReceipt - delivery.at <= 3000
        ? Math.max(
            delivery.at,
            Math.min(
              nextReceipt,
              saved.observedAt + 15000,
              saved.round.expiresAt,
              saved.thesis.settlementRisk?.version === COINBASE_CLOSE_RISK &&
                saved.thesis.settlementRisk.anchorAt
                ? saved.thesis.settlementRisk.anchorAt + 20_001
                : Infinity,
            ),
          )
        : null;
    points.push({
      observedAt: saved.observedAt,
      publishedAt: saved.issuedAt,
      issuedAt: delivery.at,
      visibleUntil,
      native: true,
      requirement:
        delivery.at - saved.observedAt < 15000 && riskFreshAt(saved, delivery.at)
          ? nativeVerdict(value, row.opening.decision.side, saved)
          : { status: 'unavailable', reason: 'stale_at_delivery' },
    });
  }
  return points;
};

const stats = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    min: sorted[0],
    median:
      (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
    max: sorted.at(-1),
  };
};

export const evaluateRecoveryWarnings = ({
  rounds,
  asOf,
  readChecks = readArchivedRecoveryChecks,
}) => {
  const reasons = {};
  const statuses = {};
  const details = [];
  let publishedChecks = 0;
  for (const row of rounds) {
    if (classifyRoundOpening(row, asOf).status !== 'issued') continue;
    const { opening } = row;
    const assessments = trajectory(row, asOf);
    const checks = readChecks(row, assessments);
    const adverse = checks.filter((point) => point.requirement.requiredMove > 0);
    const judged = adverse.filter((point) =>
      ['unlikely', 'within-observed-range'].includes(point.requirement.status),
    );
    const first = checks.find(hasRecoveryWarning);
    const readerIntervals = [];
    const localReader = checks.some((point) => 'visibleUntil' in point);
    for (const point of checks) {
      if (!hasRecoveryWarning(point) || !(point.visibleUntil > point.issuedAt)) continue;
      const previous = readerIntervals.at(-1);
      if (previous?.until === point.issuedAt) previous.until = point.visibleUntil;
      else readerIntervals.push({ from: point.issuedAt, until: point.visibleUntil });
    }
    const returned = adverse.length
      ? checks.find(
          (point) =>
            point.observedAt > adverse[0].issuedAt && point.requirement.onWinningSide === true,
        )
      : null;
    for (const point of checks) {
      add(statuses, point.requirement.status);
      if (point.requirement.status === 'unavailable') add(reasons, point.requirement.reason);
      if (point.native) publishedChecks++;
    }
    // Only here join the official payout, after fixing the adverse and warning clocks.
    const resolution = resolveRoundOutcome(row, asOf);
    const won =
      resolution.status === 'verified'
        ? resolution.outcome.result === (opening.decision.side === 'UP' ? 'yes' : 'no')
        : null;
    details.push({
      startsAt: opening.round.startsAt,
      side: opening.decision.side,
      won,
      checks: checks.length,
      adverse: adverse.length,
      judged: judged.length,
      firstAdverseAt: adverse[0]?.issuedAt ?? null,
      firstJudgedAdverse: judged[0] ?? null,
      firstReturnAt: returned?.issuedAt ?? null,
      firstWarning: first ?? null,
      leadMs: first ? opening.round.expiresAt - first.issuedAt : null,
      nextDifferentAt: first
        ? (checks.find((point) => point.issuedAt > first.issuedAt && !hasRecoveryWarning(point))
            ?.issuedAt ?? null)
        : null,
      ...(localReader && {
        readerIntervals,
        readerVisibleMs: readerIntervals.reduce((sum, span) => sum + span.until - span.from, 0),
      }),
    });
  }
  const warned = details.filter((r) => r.firstWarning);
  const adverse = details.filter((r) => r.adverse);
  const outcomes = (rows) => ({
    won: rows.filter((r) => r.won === true).length,
    lost: rows.filter((r) => r.won === false).length,
    unresolved: rows.filter((r) => r.won === null).length,
  });
  return {
    eligible: details.length,
    roundsWithChecks: details.filter((r) => r.checks).length,
    publishedChecks,
    statuses,
    reasons,
    adverse: outcomes(adverse),
    judgedWhileAdverse: outcomes(adverse.filter((r) => r.judged)),
    warned: outcomes(warned),
    warningLeadsMs: stats(warned.map((r) => r.leadMs)),
    byPhase: Object.fromEntries(
      ['before-closing-minute', 'closing-minute'].map((phase) => [
        phase,
        outcomes(warned.filter((r) => r.firstWarning.requirement.phase === phase)),
      ]),
    ),
    bySide: Object.fromEntries(
      ['UP', 'DOWN'].map((side) => [side, outcomes(warned.filter((r) => r.side === side))]),
    ),
    recoveredBySide: Object.fromEntries(
      ['UP', 'DOWN'].map((side) => [side, adverse.filter((r) => r.side === side && r.won).length]),
    ),
    details,
  };
};
