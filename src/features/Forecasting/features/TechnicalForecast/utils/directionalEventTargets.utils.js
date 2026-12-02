// @ts-check
import { getProjectedLevels, isClosedPattern } from './patternLifecycle.utils.js';

export const directionalHoldSamples = 3;
export const lifecycleTargets = Object.freeze({
  geometryFormed: 'formed',
  formationCompletion: 'confirmed',
  formationInvalidated: 'invalidated',
  formationFailed: 'failed',
  formationExpired: 'expired',
});

const signOf = (side) => (side === 'bullish' ? 1 : side === 'bearish' ? -1 : 0);
const nameOf = (sign) => (sign > 0 ? 'bullish' : sign < 0 ? 'bearish' : null);

export const isLifecycleAtRisk = (formation, targetState) =>
  !isClosedPattern(formation) &&
  !(targetState === 'formed' && ['formed', 'confirmed'].includes(formation.state)) &&
  !(['confirmed', 'invalidated'].includes(targetState) && formation.state === 'confirmed');

const selectZone = (zones, side, anchorPrice, decisionAt) => {
  if (anchorPrice === null) return null;
  const resistance = side === 'resistance';
  let nearest = null;
  for (const zone of zones) {
    const price = resistance ? zone.upper : zone.lower;
    if (
      zone.status === 'active' &&
      zone.side === side &&
      zone.firstObservableAt <= decisionAt &&
      Number.isFinite(price) &&
      (resistance ? price >= anchorPrice : price <= anchorPrice) &&
      (!nearest || (resistance ? price < nearest.price : price > nearest.price))
    )
      nearest = { id: zone.id, price, lower: zone.lower, upper: zone.upper };
  }
  return nearest;
};

export const getDirectionalEventFrame = (
  { intervalSeconds, regime, levels },
  anchor,
  decisionAt,
) => ({
  intervalSeconds,
  direction: regime?.direction ?? null,
  meanTrueRange: regime?.measurements?.recent?.meanTrueRange ?? null,
  resistance: selectZone(levels?.zones ?? [], 'resistance', anchor?.price ?? null, decisionAt),
  support: selectZone(levels?.zones ?? [], 'support', anchor?.price ?? null, decisionAt),
});

export const getFrameBarriers = (frame, anchor) => {
  const { intervalSeconds, meanTrueRange, resistance, support } = frame;
  const trend = signOf(frame.direction);
  const range = anchor && trend && Number.isFinite(meanTrueRange) && meanTrueRange > 0;
  const trendBarrier = (type, sign) => ({
    type,
    id: 'trend-' + intervalSeconds,
    intervalSeconds,
    side: nameOf(sign),
    level: range ? anchor.price + sign * meanTrueRange : null,
    sign,
    inclusive: true,
  });
  const zoneBarrier = (type, zone, sign) => ({
    type,
    id: zone?.id ?? null,
    intervalSeconds,
    side: nameOf(sign),
    level: zone?.price ?? null,
    sign,
    inclusive: false,
  });
  return [
    trendBarrier('continuation', trend),
    trendBarrier('reversal', -trend),
    zoneBarrier('breakout', resistance, 1),
    zoneBarrier('breakdown', support, -1),
  ];
};

export const getFormationBarriers = (formation, side) => {
  const sign = signOf(side);
  const edge = (side === 'bullish') === (formation.state === 'confirmed') ? 'upper' : 'lower';
  const objective = () => formation.objectives[side];
  const invalidation = (at) => getProjectedLevels(formation, at)?.[edge] ?? null;
  return [
    { type: 'objectiveTouch', direction: sign, levelAt: objective, inclusive: true },
    { type: 'objectiveHold', direction: sign, levelAt: objective, inclusive: false },
    { type: 'invalidationTouch', direction: -sign, levelAt: invalidation, inclusive: true },
    { type: 'invalidationHold', direction: -sign, levelAt: invalidation, inclusive: false },
  ];
};

export const getBarrierExclusion = (anchorPrice, level, sign, inclusive) => {
  if (!Number.isFinite(level) || level <= 0) return 'invalid_level';
  const distance = sign * (anchorPrice - level);
  return (inclusive ? distance >= 0 : distance > 0) ? 'anchor_already_beyond_level' : null;
};

/** Freeze the opportunities visible at issue, including separate sides of a neutral
 * formation. Only the projected edge at issue enters scoring. Future visits and prices
 * enter the labeler independently after this projection has finished. */
export const getDirectionalEventOpportunities = (
  frame,
  formations,
  anchor,
  decisionAt,
  horizonSeconds,
) => {
  if (!frame || !anchor) return [];
  const dueAt = decisionAt + horizonSeconds * 1000;
  const { intervalSeconds } = frame;
  const opportunities = [];
  for (const { type, id, side, level, sign, inclusive } of getFrameBarriers(frame, anchor)) {
    if (id && sign && !getBarrierExclusion(anchor.price, level, sign, inclusive))
      opportunities.push({ type, id, intervalSeconds, side, level, deadline: dueAt });
  }
  for (const formation of formations) {
    if (formation.intervalSeconds !== intervalSeconds || isClosedPattern(formation)) continue;
    const { id } = formation;
    const bias = formation.breakDirection ?? formation.bias;
    for (const [type, targetState] of Object.entries(lifecycleTargets)) {
      if (isLifecycleAtRisk(formation, targetState))
        opportunities.push({
          type,
          id,
          intervalSeconds,
          side: nameOf(signOf(bias)),
          level: null,
          deadline: dueAt,
        });
    }
    const deadline = Math.min(dueAt, formation.expiresAt);
    if (deadline <= decisionAt) continue;
    for (const side of bias === 'neutral' ? ['bullish', 'bearish'] : [bias]) {
      for (const { type, direction, levelAt, inclusive } of getFormationBarriers(formation, side)) {
        const level = levelAt(decisionAt);
        if (!getBarrierExclusion(anchor.price, level, direction, inclusive))
          opportunities.push({ type, id, intervalSeconds, side, level, deadline });
      }
    }
  }
  return opportunities;
};
