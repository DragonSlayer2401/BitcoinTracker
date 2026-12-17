import {
  comparableRounds,
  estimateRecovery,
  minimumExamples,
} from '@/features/ForecastResearch/features/RecoveryResearch/utils/recoveryModel.utils';
import { ratio } from './movementQuality.utils';

export const contextMonitorVersion = 'contextual-recovery-v1';

const signOf = (direction) => (direction === 'UP' ? 1 : direction === 'DOWN' ? -1 : 0);

// Retain only the observations used in this estimate. The V3 neighbour
// calculation continues to see its original feature object and prior rows.
export const readRecoveryContext = ({ opening, thesis, liveContext }, current) => {
  const original = opening?.contextual;
  const sign = signOf(current.direction);
  if (
    !original ||
    !sign ||
    !original.hypotheses ||
    original.startsAt !== current.startsAt ||
    original.expiresAt !== current.expiresAt ||
    original.provenance !== 'prospective' ||
    !(original.decisionAt <= original.issuedAt && original.issuedAt <= current.observedAt)
  )
    return null;
  const hypothesis = sign > 0 ? original.hypotheses.bullish : original.hypotheses.bearish;
  const objective = hypothesis?.objective ?? null;
  const invalidation = hypothesis?.invalidation ?? null;
  const source = {
    version: contextMonitorVersion,
    openingIssuedAt: original.issuedAt,
    checkpoint: original.checkpoint,
    openingPrice: original.price,
    objective,
    invalidation,
  };
  if (
    !liveContext?.technical ||
    !liveContext.anchor ||
    liveContext.anchor.availableAt > current.observedAt ||
    liveContext.anchor.eventAt < current.startsAt ||
    !current.spot ||
    !Number.isFinite(current.features.normalizedDistance)
  )
    return { contextObservation: source };
  const { trend, structure, relationships, momentum, families, support, resistance } =
    liveContext.technical;
  const price = current.spot.price;
  const guard = sign > 0 ? support : resistance;
  const boundaryChanged =
    guard.source === 'observed' &&
    guard.breakout.at > current.startsAt &&
    ['resistance_becoming_support', 'support_becoming_resistance'].includes(guard.state);
  const crossing = invalidation > 0 && sign * (price - invalidation) < 0;
  const changed = structure.failureAt > Math.max(current.startsAt, original.issuedAt);
  const trendOpposes = trend.direction === -sign;
  const failure = sign === trend.direction && changed;
  const confirmed = Boolean(
    (failure && structure.state === 'confirmed_failure') ||
    (crossing && boundaryChanged) ||
    (thesis?.status === 'invalidated' && thesis.evidence?.sustained),
  );
  const developing = sign === trend.direction && trend.stage === 'developing_reversal';
  const opposing =
    relationships.shortDirection === -sign ||
    (momentum.direction === -sign && momentum.acceleration * sign < 0);
  const material =
    failure || crossing || boundaryChanged || thesis?.evidence?.originalFailure === true;
  const deterioration =
    trendOpposes ||
    developing ||
    (sign === trend.direction &&
      (momentum.deterioration || ['vulnerable', 'weakening'].includes(structure.state)));
  const correction = trend.direction === sign && trend.activeCorrection && !material && !developing;
  return {
    contextObservation: {
      ...source,
      price,
      trendStage: trend.stage,
      structureState: structure.state,
      opposing,
      material,
      confirmed,
      developing,
      correction: Boolean(correction),
      deteriorating: Boolean(deterioration),
      boundaryChanged,
      objectiveProgress:
        objective > 0
          ? ratio(sign * (price - original.price), sign * (objective - original.price))
          : null,
      objectiveGap: objective > 0 ? Math.max(0, sign * (objective - price)) : null,
      momentum: momentum.direction ?? null,
      pressure: liveContext.technical.pressure.state,
      continuing: sign * (price - original.price) > 0 && !opposing,
    },
    contextFeatures: {
      trendEfficiency: families.C.trendEfficiency,
      structuralRisk: families.D.structuralRisk,
      shortImpulse: families.E.shortImpulse,
      breakAcceptance: families.D.breakAcceptance,
    },
  };
};

// Project today's volatility-normalized objective onto the same number of
// later *whole* minutes per prior round. Discard every incomplete trajectory.
const estimateReach = (current, neighbors, paths, remainingSeconds) => {
  const count = Math.max(0, Math.ceil(remainingSeconds / 60) - 1);
  const required = ratio(current.contextObservation.objectiveGap, current.remainingVolatility);
  const skipped = { probabilityReach: null, pathCount: 0 };
  if (!count || !(required > 0) || !paths?.size) return skipped;
  const sign = signOf(current.direction);
  const observations = [];
  for (const row of neighbors) {
    const prior = paths.get(row.startsAt);
    if (
      !prior?.path ||
      prior.expiresAt !== row.expiresAt ||
      !(
        prior.scale > 0 &&
        prior.price > 0 &&
        prior.pathAvailableAt >= row.expiresAt &&
        prior.pathAvailableAt <= current.observedAt &&
        prior.settledAt >= row.expiresAt &&
        prior.settledAt <= current.observedAt
      ) ||
      !(
        row.price > 0 &&
        row.remainingVolatility > 0 &&
        row.issuedAt <= row.expiresAt - count * 60000
      )
    )
      continue;
    const minutes = prior.path.slice(-count);
    if (
      minutes.length !== count ||
      !minutes.every(
        ([seconds, high, low], i) =>
          seconds === (count - 1 - i) * 60 &&
          Number.isFinite(high) &&
          Number.isFinite(low) &&
          high >= low,
      )
    )
      continue;
    const reached = minutes.some(([, high, low]) => {
      const extreme = prior.price + prior.scale * (sign > 0 ? high : low);
      return (sign * (extreme - row.price)) / row.remainingVolatility >= required;
    });
    observations.push(reached);
  }
  const pathCount = observations.length;
  return {
    pathCount,
    probabilityReach:
      pathCount >= minimumExamples ? observations.filter(Boolean).length / pathCount : null,
  };
};

const warning = (facts, estimate, adverse, persistent) => {
  if (facts.confirmed)
    return [
      'Confirmed reversal',
      'The original side lost structural protection on sustained evidence.',
    ];
  if (persistent && adverse && estimate.interval?.[1] < 0.5)
    return [
      'Likely reversal',
      'Sustained opposition coincides with an upper historical win bound below 50%.',
    ];
  if (facts.material)
    return [
      'Material structural deterioration',
      facts.boundaryChanged
        ? 'The original defensive level has changed roles.'
        : 'Price or the original setup breached a protective condition.',
    ];
  if (facts.developing || (facts.deteriorating && facts.opposing) || (persistent && adverse))
    return [
      'Weakening prediction',
      facts.developing
        ? 'The opposing movement is retracing the advance before a confirmed break.'
        : 'Movement against the call is persisting or the trend is losing strength.',
    ];
  if (facts.correction)
    return ['Ordinary pullback', 'A countertrend leg is still inside the original protection.'];
  if (adverse)
    return [
      'Temporary adverse movement',
      'The price is on the adverse side without sustained structural failure.',
    ];
  return facts.continuing
    ? [
        'Continuation intact',
        'Price has advanced on the opening side without a sustained opposing move.',
      ]
    : ['Insufficient evidence', 'The original move has yet to show clear follow-through.'];
};

export const assessContextRecovery = (current, prior, previous, paths) => {
  const facts = current.contextObservation;
  if (!facts) return null;
  const { direction, observedAt, checkpoint } = current;
  const remainingSeconds = (current.expiresAt - observedAt) / 1000;
  const base = {
    version: contextMonitorVersion,
    direction,
    observedAt,
    checkpoint,
    remainingSeconds,
    objective: facts.objective,
    openingIssuedAt: facts.openingIssuedAt,
    probabilityReach: null,
    probabilityRecovery: null,
    probabilityWin: null,
    pathCount: 0,
    sampleCount: 0,
    status: 'Insufficient evidence',
    calibrationStatus: 'unvalidated',
  };
  if (!current.contextFeatures)
    return {
      ...base,
      reason: 'Fresh market prices, a verified target, volatility or chart context are missing.',
    };
  const validPrevious =
    previous?.version === base.version &&
    previous.direction === direction &&
    previous.openingIssuedAt === facts.openingIssuedAt &&
    previous.observedAt < observedAt;
  const adjacent = validPrevious && observedAt - previous.observedAt <= 30000;
  const margin = current.features.requiredMove ?? current.features.normalizedDistance;
  const adverse = direction === 'UP' ? margin < 0 : margin >= 0;
  const oppositionSince =
    (facts.opposing || facts.material || facts.developing) && adverse
      ? adjacent
        ? (previous.oppositionSince ?? observedAt)
        : observedAt
      : null;
  const persistent = oppositionSince !== null && observedAt - oppositionSince >= 10000;
  const objectiveReached =
    (validPrevious && previous.objectiveReached === true) || facts.objectiveGap === 0;
  const enriched = { ...current, features: { ...current.features, ...current.contextFeatures } };
  const historical = prior
    .filter((row) => row.contextVersion === base.version && row.contextFeatures)
    .map((row) => ({ ...row, features: { ...row.features, ...row.contextFeatures } }));
  const estimate = estimateRecovery(enriched, historical, adjacent ? previous : null);
  const reach =
    estimate.probabilityWin !== null && paths?.size && !objectiveReached && remainingSeconds >= 60
      ? estimateReach(current, comparableRounds(historical, enriched), paths, remainingSeconds)
      : {};
  const [status, reason] = warning(facts, estimate, adverse, persistent);
  return {
    ...base,
    ...reach,
    status,
    reason,
    adverse,
    oppositionSince,
    objectiveReached,
    probabilityWin: estimate.probabilityWin,
    probabilityRecovery: adverse ? estimate.probabilityWin : null,
    sampleCount: estimate.sampleCount,
    interval: estimate.interval,
    objectiveProgress: facts.objectiveProgress,
    requiredVelocity: ratio(facts.objectiveGap, remainingSeconds),
    requiredRecoveryInRanges: adverse ? Math.abs(margin) : 0,
    stage: facts.trendStage,
    structure: facts.structureState,
    opposing: facts.opposing,
    boundaryChanged: facts.boundaryChanged,
    settlementSamples: current.settlement.observedCount ?? null,
  };
};
