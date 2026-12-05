import { getRoundCallStatus } from '@/features/Forecasting/features/RoundForecast/utils/roundThesis.utils';
import {
  assertEvaluationSchedule,
  classifyRoundOpening,
  resolveRoundOutcome,
} from '../../DirectionalLearning/utils/roundEvaluationEvidence.utils';
import {
  readRecordedSettlementStatus,
  readRoundAssessmentTrajectory,
} from './roundMonitoringEvaluation.utils';

const count = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const createCoverage = () => ({
  calls: 0,
  roundsWithChecks: 0,
  roundsWithEvidence: 0,
  checks: 0,
  usable: 0,
  openingWon: 0,
  openingLost: 0,
  unresolved: 0,
  unavailableReasons: {},
});
const createWarningCounts = () => ({
  leadTimesMs: [],
  originalWon: 0,
  originalLost: 0,
  unresolved: 0,
  sides: {},
});
const addWarning = (counts, point, opening, outcome) => {
  if (!point) return;
  counts.leadTimesMs.push(opening.round.expiresAt - point.issuedAt);
  const side = opening.decision.side;
  count(counts.sides, side);
  if (!outcome) counts.unresolved++;
  else if (outcome.result === (side === 'UP' ? 'yes' : 'no')) counts.originalWon++;
  else counts.originalLost++;
};
const summarizeWarnings = ({ leadTimesMs, ...outcomes }) => {
  const times = leadTimesMs.sort((left, right) => left - right);
  const mid = Math.floor(times.length / 2);
  return {
    rounds: times.length,
    ...outcomes,
    minimumLeadMs: times[0] ?? null,
    medianLeadMs: times.length
      ? (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2
      : null,
    maximumLeadMs: times.at(-1) ?? null,
  };
};

// Older assessments preserve the result of the live source check and the receipt clocks of
// the evidence it accepted. A failed check has no prices to replay on the missing feed.
const hasCausalEvidence = ({ observedAt, thesis }) => {
  const evidence = thesis.evidence;
  const known = (stamp) => Number.isSafeInteger(stamp) && stamp > 0 && stamp <= observedAt;
  if (
    !evidence ||
    (evidence.boundaries != null && !Array.isArray(evidence.boundaries)) ||
    !known(evidence.anchorAt) ||
    !known(evidence.anchorAvailableAt) ||
    evidence.anchorAt > evidence.anchorAvailableAt ||
    !known(evidence.structureAt) ||
    !Number.isFinite(evidence.price) ||
    evidence.price <= 0
  )
    return false;
  return (
    [evidence.invalidation, ...(evidence.boundaries ?? [])].filter(Boolean).every((level) =>
      [
        ['brokeAt', 'breakAvailableAt'],
        ['lastCloseAt', 'lastCloseAvailableAt'],
        ['reclaimedAt', 'reclaimAvailableAt'],
        ['failedReclaimAt', 'failedReclaimAvailableAt'],
      ].every(
        ([event, receipt]) =>
          (level[event] == null && level[receipt] == null) ||
          (known(level[event]) && known(level[receipt]) && level[event] <= level[receipt]),
      ),
    ) &&
    (!evidence.opposingFormation || known(evidence.opposingFormation.updatedAt))
  );
};

export const readRoundReversalPoint = (assessment) => {
  const { observedAt, issuedAt, thesis } = assessment;
  const causal = hasCausalEvidence(assessment);
  const risk = thesis.settlementRisk;
  const usesRisk = Object.hasOwn(thesis, 'settlementRisk');
  const status = usesRisk
    ? readRecordedSettlementStatus(assessment)
    : causal
      ? getRoundCallStatus(thesis)
      : 'unavailable';
  const missingEvidence = usesRisk
    ? risk?.status === 'available'
    : thesis.status !== 'unavailable' && !causal;
  return {
    observedAt,
    issuedAt,
    status,
    structuralStatus: thesis.status,
    hasChartEvidence: causal && (usesRisk || status !== 'unavailable'),
    ...(usesRisk && {
      riskVersion: risk?.version ?? null,
      riskSourceId: risk?.sourceId ?? null,
      adverseProbability: status === 'unavailable' ? null : risk.adverseProbability,
    }),
    reason:
      status === 'unavailable' && missingEvidence
        ? 'recorded_evidence_missing_or_noncausal'
        : usesRisk
          ? (risk?.reason ?? 'missing_settlement_risk')
          : thesis.reason,
    price: usesRisk
      ? status === 'unavailable'
        ? null
        : (risk.currentPrice ?? null)
      : causal
        ? thesis.evidence.price
        : null,
    regime: causal ? thesis.regime : null,
    invalidation: causal ? (thesis.evidence.invalidation?.price ?? null) : null,
    consecutiveCloses: causal ? (thesis.evidence.invalidation?.consecutiveOutside ?? null) : null,
  };
};

export const replayRoundReversals = ({ rounds, asOf, focusAt }) => {
  assertEvaluationSchedule(rounds, asOf);
  const sources = {};
  const openingStatuses = {};
  const archive = {
    acceptedAssessments: 0,
    duplicateAssessments: 0,
    excludedAssessments: 0,
    conflictingTrajectories: 0,
  };
  const warning = createWarningCounts();
  const reversal = createWarningCounts();
  let focus = null;
  for (const row of rounds) {
    const { opening } = row;
    const { status } = classifyRoundOpening(row, asOf);
    count(openingStatuses, status);
    if (status !== 'issued') continue;
    const source = (sources[opening.technical.series.sourceId] ??= createCoverage());
    source.calls++;
    const checks = readRoundAssessmentTrajectory(row, asOf, archive).map(readRoundReversalPoint);
    source.roundsWithChecks += Number(checks.length > 0);
    source.roundsWithEvidence += Number(checks.some((check) => check.status !== 'unavailable'));
    for (const check of checks) {
      source.checks++;
      if (check.status === 'unavailable') count(source.unavailableReasons, check.reason);
      else source.usable++;
    }
    // Identify the first warning and reversal before reading settlement.
    const firstWarning = checks.find((point) =>
      ['weakening', 'confirmed-reversal'].includes(point.status),
    );
    const firstReversal = checks.find((point) => point.status === 'confirmed-reversal');
    const resolution = resolveRoundOutcome(row, asOf);
    const outcome = resolution.status === 'verified' ? resolution.outcome : null;
    if (!outcome) source.unresolved++;
    else if (outcome.result === (opening.decision.side === 'UP' ? 'yes' : 'no'))
      source.openingWon++;
    else source.openingLost++;
    addWarning(warning, firstWarning, opening, outcome);
    addWarning(reversal, firstReversal, opening, outcome);
    if (opening.round.startsAt === focusAt) {
      focus = {
        round: opening.round,
        side: opening.decision.side,
        openingIssuedAt: opening.decision.issuedAt,
        source: opening.technical.series.sourceId,
        transitions: checks.filter(
          (point, index) =>
            !index ||
            point.structuralStatus !== checks[index - 1].structuralStatus ||
            point.status !== checks[index - 1].status,
        ),
        finalPreClose: checks.at(-1) ?? null,
        resolution,
      };
    }
  }
  return {
    scheduled: rounds.length,
    openingStatuses,
    archive,
    sources,
    firstWarning: summarizeWarnings(warning),
    firstReversal: summarizeWarnings(reversal),
    focus,
  };
};
