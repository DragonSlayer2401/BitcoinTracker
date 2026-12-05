import { COINBASE_CLOSE_RISK } from '@/features/Forecasting/features/RoundForecast/utils/recoveryHistory.config';
import { getRoundAssessment } from '@/features/Forecasting/features/RoundForecast/utils/roundAssessment.utils';
import { getRoundCallStatus } from '@/features/Forecasting/features/RoundForecast/utils/roundCallStatus.utils';
import { getCanonicalResearchJson } from '@/services/research/research.validation';
import {
  assertEvaluationSchedule,
  classifyRoundOpening,
  resolveRoundOutcome,
} from '../../DirectionalLearning/utils/roundEvaluationEvidence.utils';
import { getOpeningRoundContract } from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningContract.utils';

export const readRecordedSettlementStatus = ({ thesis, observedAt, round }) => {
  const risk = thesis.settlementRisk;
  const status = getRoundCallStatus(thesis);
  if (!risk || risk.version !== COINBASE_CLOSE_RISK || status === 'unavailable')
    return 'unavailable';
  if (risk.observedAt !== observedAt || risk.remainingMs !== round.expiresAt - observedAt)
    return 'unavailable';
  if (
    risk.sourceId !== 'coinbase-btc-usd' ||
    risk.reason !== 'comparable_coinbase_closes' ||
    !Number.isSafeInteger(risk.anchorAt) ||
    observedAt - risk.anchorAt > 20_000 ||
    !Number.isSafeInteger(risk.adverseCount) ||
    !Number.isSafeInteger(risk.definiteLosses) ||
    risk.definiteLosses < 0 ||
    risk.definiteLosses > risk.adverseCount ||
    risk.adverseCount > risk.sampleCount ||
    risk.possibleWins !== risk.sampleCount - risk.definiteLosses ||
    risk.adverseProbability !== risk.adverseCount / risk.sampleCount
  )
    return 'unavailable';
  const known = (time) => Number.isSafeInteger(time) && time > 0 && time <= observedAt;
  return [risk.anchorAt, risk.anchorAvailableAt, risk.oldestWindowAt, risk.newestWindowEndAt].every(
    known,
  ) &&
    risk.anchorAt <= risk.anchorAvailableAt &&
    risk.oldestWindowAt <= risk.newestWindowEndAt &&
    risk.newestWindowEndAt < risk.anchorAt
    ? status
    : 'unavailable';
};

const warning = (assessment) =>
  Object.hasOwn(assessment.thesis, 'settlementRisk')
    ? ['weakening', 'confirmed-reversal'].includes(readRecordedSettlementStatus(assessment))
    : ['deteriorating', 'at-risk', 'invalidated'].includes(assessment.thesis.status);

const strongFailure = (assessment) =>
  Object.hasOwn(assessment.thesis, 'settlementRisk')
    ? readRecordedSettlementStatus(assessment) === 'confirmed-reversal'
    : assessment.thesis.strongFailure === true;
const createSettlementCounts = () => ({
  rounds: 0,
  resolved: 0,
  unresolved: 0,
  openingWon: 0,
  openingLost: 0,
});
const addSettlement = (counts, outcome, side) => {
  counts.rounds++;
  if (!outcome) {
    counts.unresolved++;
    return;
  }
  counts.resolved++;
  if (outcome.result === (side === 'UP' ? 'yes' : 'no')) counts.openingWon++;
  else counts.openingLost++;
};

const belongsToOpening = (assessment, opening, asOf) => {
  const { round, technical, decision } = opening;
  const thesis = assessment?.thesis;
  return (
    assessment?.schemaVersion === 'round-monitoring-v1' &&
    assessment.round?.key === round.key &&
    assessment.round.startsAt === round.startsAt &&
    assessment.round.expiresAt === round.expiresAt &&
    Number.isSafeInteger(assessment.observedAt) &&
    assessment.observedAt >= round.startsAt &&
    Number.isSafeInteger(assessment.issuedAt) &&
    assessment.issuedAt >= assessment.observedAt &&
    assessment.issuedAt < round.expiresAt &&
    assessment.issuedAt <= asOf &&
    assessment.outcome == null &&
    assessment.id === round.key + '/assessment/' + assessment.observedAt &&
    assessment.openingIssuedAt === opening.technicalIssuedAt &&
    assessment.openingDecisionAt === decision.issuedAt &&
    thesis?.schemaVersion === 'round-thesis-v1' &&
    thesis.roundKey === round.key &&
    thesis.observedAt === assessment.observedAt &&
    thesis.openingDecisionAt === decision.issuedAt &&
    thesis.technicalDecisionAt === technical.decisionAt &&
    thesis.side === decision.side &&
    thesis.sourceId === 'coinbase-btc-usd' &&
    technical.series?.sourceId === thesis.sourceId
  );
};

export const readRoundAssessmentTrajectory = (row, asOf, coverage) => {
  const snapshots = new Map();
  for (const saved of row.assessments ?? []) {
    const assessment = getRoundAssessment(saved);
    if (!belongsToOpening(assessment, row.opening, asOf)) {
      coverage.excludedAssessments++;
      continue;
    }
    if (!snapshots.has(assessment.id)) snapshots.set(assessment.id, assessment);
    else if (
      getCanonicalResearchJson(snapshots.get(assessment.id), Infinity) ===
      getCanonicalResearchJson(assessment, Infinity)
    )
      coverage.duplicateAssessments++;
    else snapshots.set(assessment.id, null);
  }
  const ordered = [...snapshots.values()].sort(
    (a, b) => (a?.observedAt ?? 0) - (b?.observedAt ?? 0),
  );
  // An ambiguous observation or reversed publication clock invalidates the order of the first warning.
  if (
    ordered.some(
      (item, index) => !item || (index > 0 && item.issuedAt < ordered[index - 1].issuedAt),
    )
  ) {
    coverage.conflictingTrajectories++;
    return [];
  }
  coverage.acceptedAssessments += ordered.length;
  return ordered;
};

const createRecoveryScores = () => ({
  adverseRounds: createSettlementCounts(),
  witnessedReturn: 0,
  returnUnobserved: 0,
  nonAdverseThenAdverseObserved: 0,
  byStatusAtFirstAdverse: {},
  primaryReturn: {
    predictedReturn: 0,
    predictedNoReturn: 0,
    missingPrediction: 0,
    witnessedHits: 0,
    witnessedMisses: 0,
    censored: 0,
    accuracy: null,
  },
  primarySettlement: { predictions: 0, resolved: 0, correct: 0, unresolved: 0, accuracy: null },
  crossingAccuracy: null,
  returnAccuracy: null,
  probabilityCalibration: null,
  pathLabelLimit:
    'Monitoring snapshots can witness a crossing or return. An uninterrupted original price path is required for a negative label.',
  probabilityLimit:
    'The stored recovery scenarios are unweighted and do not issue calibrated probabilities.',
});

// Each recorded boundary projection names the primary path. A scenario's final payout
// can match several different routes, so it cannot identify that path by itself.
const readReturnPrediction = (assessment) => {
  const { recovery, evidence } = assessment.thesis;
  if (
    !['adverse', 'possible', 'favorable'].includes(recovery.status) ||
    !recovery.pathIssueId ||
    !Array.isArray(recovery.scenarios) ||
    !Array.isArray(evidence.boundaries)
  )
    return null;
  const pathIds = new Set(
    evidence.boundaries.map((boundary) => boundary?.projection?.pathId).filter(Boolean),
  );
  if (pathIds.size !== 1) return null;
  const scenarios = recovery.scenarios.filter((s) =>
    pathIds.has(recovery.pathIssueId + '#' + s?.kind),
  );
  if (scenarios.length !== 1) return null;
  const scenario = scenarios[0];
  if (
    scenario.firstAdverseMs !== 0 ||
    typeof scenario.endsBeyond !== 'boolean' ||
    !['YES', 'NO'].includes(scenario.conditionalResult) ||
    scenario.conditionalResult !== recovery.primaryResult
  )
    return null;
  if (scenario.firstReturnMs === null) return scenario.endsBeyond ? false : null;
  if (
    !Number.isFinite(scenario.firstReturnMs) ||
    scenario.firstReturnMs > recovery.remainingMs ||
    assessment.observedAt + scenario.firstReturnMs <= assessment.issuedAt
  )
    return null;
  return true;
};

const evaluateRecovery = (scores, opening, assessments, outcome) => {
  const side = opening.decision.side;
  const readings = [];
  for (const assessment of assessments) {
    const recovery = assessment.thesis.recovery;
    const evidence = assessment.thesis.evidence;
    if (
      assessment.thesis.sourceId !== 'coinbase-btc-usd' ||
      !Number.isFinite(recovery?.distanceFromTarget)
    )
      continue;
    const contract = getOpeningRoundContract(opening, assessment.observedAt);
    if (
      !contract ||
      recovery.target !== contract.target ||
      recovery.remainingMs !== opening.round.expiresAt - assessment.observedAt ||
      !Number.isFinite(evidence?.price) ||
      evidence.price <= 0 ||
      recovery.distanceFromTarget !== evidence.price - contract.target ||
      !Number.isSafeInteger(evidence.anchorAt) ||
      evidence.anchorAt < opening.round.startsAt ||
      !Number.isSafeInteger(evidence.anchorAvailableAt) ||
      evidence.anchorAvailableAt < evidence.anchorAt ||
      evidence.anchorAvailableAt > assessment.observedAt
    )
      continue;
    // A return to the boundary ends either price excursion; official payout uses the closing average.
    const adverse =
      side === 'UP' ? recovery.distanceFromTarget < 0 : recovery.distanceFromTarget > 0;
    readings.push({
      recovery,
      assessment,
      adverse,
      anchorAt: evidence.anchorAt,
      issuedAt: assessment.issuedAt,
    });
  }
  const index = readings.findIndex((row) => row.adverse);
  if (index < 0) return;
  const firstAdverse = readings[index];
  const { recovery } = firstAdverse;
  addSettlement(scores.adverseRounds, outcome, side);
  scores.nonAdverseThenAdverseObserved += Number(
    readings.slice(0, index).some((point) => point.anchorAt < firstAdverse.anchorAt),
  );
  const returned = readings
    .slice(index + 1)
    .some((row) => !row.adverse && row.anchorAt > firstAdverse.issuedAt);
  if (returned) scores.witnessedReturn++;
  else scores.returnUnobserved++;
  const prediction = readReturnPrediction(firstAdverse.assessment);
  const paths = scores.primaryReturn;
  if (prediction === null) paths.missingPrediction++;
  else {
    if (prediction) paths.predictedReturn++;
    else paths.predictedNoReturn++;
    if (!returned) paths.censored++;
    else if (prediction) paths.witnessedHits++;
    else paths.witnessedMisses++;
  }
  const status = ['adverse', 'possible', 'favorable', 'unresolved'].includes(recovery.status)
    ? recovery.status
    : 'unavailable';
  const counts = (scores.byStatusAtFirstAdverse[status] ??= createSettlementCounts());
  addSettlement(counts, outcome, side);
  if (
    !['adverse', 'favorable', 'possible'].includes(status) ||
    !['YES', 'NO'].includes(recovery.primaryResult)
  )
    return;
  const primary = scores.primarySettlement;
  primary.predictions++;
  if (!outcome) {
    primary.unresolved++;
    return;
  }
  primary.resolved++;
  primary.correct += Number(recovery.primaryResult.toLowerCase() === outcome.result);
  primary.accuracy = primary.correct / primary.resolved;
};

export const getRoundMonitoringEvaluation = ({ rounds, asOf }) => {
  assertEvaluationSchedule(rounds, asOf);
  const coverage = {
    scheduled: rounds.length,
    originalCalls: 0,
    monitoredRounds: 0,
    noUsableMonitoring: 0,
    acceptedAssessments: 0,
    duplicateAssessments: 0,
    excludedAssessments: 0,
    conflictingTrajectories: 0,
  };
  const warnings = {
    firstWarning: createSettlementCounts(),
    firstStrongFailure: createSettlementCounts(),
  };
  const recovery = createRecoveryScores();
  for (const row of rounds) {
    const { status, side } = classifyRoundOpening(row, asOf);
    if (status !== 'issued') continue;
    coverage.originalCalls++;
    const assessments = readRoundAssessmentTrajectory(row, asOf, coverage);
    const resolution = resolveRoundOutcome(row, asOf);
    const outcome = resolution.status === 'verified' ? resolution.outcome : null;
    if (!assessments.length) {
      coverage.noUsableMonitoring++;
      continue;
    }
    coverage.monitoredRounds++;
    if (assessments.some(warning)) addSettlement(warnings.firstWarning, outcome, side);
    if (assessments.some(strongFailure)) addSettlement(warnings.firstStrongFailure, outcome, side);
    evaluateRecovery(recovery, row.opening, assessments, outcome);
  }
  return { coverage, warnings, recovery };
};
