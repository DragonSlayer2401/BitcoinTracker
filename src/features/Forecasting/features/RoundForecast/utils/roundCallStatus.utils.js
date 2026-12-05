import { COINBASE_CLOSE_RISK, MINIMUM_RECOVERY_SAMPLES } from './recoveryHistory.config';

// One-sided 95% Wilson lower bound for the observed fraction in disjoint blocks.
export const getAdverseFrequencyLowerBound = (events, count) => {
  if (!events) return 0;
  const z = 1.6448536269514722;
  const fraction = events / count;
  const spread = z * Math.sqrt((fraction * (1 - fraction) + z ** 2 / (4 * count)) / count);
  return Math.max(0, (fraction + z ** 2 / (2 * count) - spread) / (1 + z ** 2 / count));
};

// Replays retain the warning actually issued under the earlier chart-only policy.
const getLegacyCallStatus = (thesis) => {
  const direction = { UP: 'bullish', DOWN: 'bearish' }[thesis?.side];
  if (!direction || thesis.technicalDirection !== direction || !thesis.evidence)
    return 'unavailable';
  if (thesis.status === 'invalidated') return 'confirmed-reversal';
  if (['at-risk', 'deteriorating'].includes(thesis.status)) return 'weakening';
  if (['viable', 'strengthening'].includes(thesis.status)) return 'supported';
  return 'unavailable';
};

const getAdverseLowerBound = (side, risk) => {
  const lower = risk?.adverseProbabilityLowerBound;
  const estimate = risk?.adverseProbability;
  if (
    !['UP', 'DOWN'].includes(side) ||
    risk?.side !== side ||
    risk.version !== COINBASE_CLOSE_RISK ||
    risk.sourceId !== 'coinbase-btc-usd' ||
    risk.status !== 'available' ||
    !Number.isFinite(lower) ||
    !Number.isFinite(estimate) ||
    lower < 0 ||
    lower > estimate ||
    estimate > 1
  )
    return null;
  return Number.isSafeInteger(risk.sampleCount) && risk.sampleCount >= MINIMUM_RECOVERY_SAMPLES
    ? lower
    : null;
};

// Thresholds apply to the conservative bound recorded by the active price model.
// Even an invalidated opening chart cannot raise a warning on its own.
export const getRoundCallStatus = (thesis) => {
  if (!Object.hasOwn(thesis ?? {}, 'settlementRisk')) return getLegacyCallStatus(thesis);
  const lower = getAdverseLowerBound(thesis.side, thesis.settlementRisk);
  if (lower === null) return 'unavailable';
  if (lower >= 0.75) return 'confirmed-reversal';
  if (lower > 0.5) return 'weakening';
  return 'supported';
};

export const getEarlySaleDeadline = (side, risk, market, at) => {
  const lower = getAdverseLowerBound(side, risk);
  if (
    lower === null ||
    lower < 0.9 ||
    !['active', 'open'].includes(market?.status) ||
    !Number.isSafeInteger(market.receivedAt) ||
    market.receivedAt > at
  )
    return null;
  const deadline = Math.min(
    market.receivedAt + 60_000,
    market.specification?.timestamps?.closesAt,
    risk.anchorAt + 20_001,
  );
  return Number.isSafeInteger(deadline) && at < deadline ? deadline : null;
};

// Retain the observations that triggered this warning even as prices and
// measured distances move on during the same warning.
export const getRoundTriggerEvidence = (thesis) => {
  const { reason, regime, sourceId, evidence, settlementRisk } = thesis;
  const trigger = {
    reason: reason ?? null,
    regime: regime ?? null,
    sourceId: sourceId ?? null,
    ...(settlementRisk && { settlementRisk }),
  };
  if (!evidence) return settlementRisk ? { ...trigger, evidence: null } : null;
  const {
    price,
    workingFrameSeconds,
    invalidation,
    boundaries,
    opposingFormation,
    originalFailure,
    sustained,
    failedRetest,
    adverseRegime,
  } = evidence;
  return {
    ...trigger,
    evidence: {
      price: price ?? null,
      workingFrameSeconds: workingFrameSeconds ?? null,
      invalidation: invalidation ?? null,
      boundaries: boundaries?.map(({ projection, ...boundary }) => boundary) ?? [],
      opposingFormation: opposingFormation ?? null,
      originalFailure: originalFailure ?? null,
      sustained: sustained ?? null,
      failedRetest: failedRetest ?? null,
      adverseRegime: adverseRegime ?? null,
    },
  };
};
