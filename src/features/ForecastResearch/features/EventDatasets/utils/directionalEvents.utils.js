// @ts-check
import { isClosedPattern } from '../../../../Forecasting/features/TechnicalForecast/utils/patternLifecycle.utils.js';
import {
  directionalHoldSamples,
  getBarrierExclusion,
  getFrameBarriers,
  getFormationBarriers,
  isLifecycleAtRisk,
  lifecycleTargets,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalEventTargets.utils.js';
import { directionalBenchmarkPolicy } from './directionalBenchmarks.utils.js';

export { directionalHoldSamples };
const missing = (reason, status = 'censored') => ({
  status,
  reason,
  occurred: null,
  eventAt: null,
  timeToEventMs: null,
});
const observed = (eventAt, decisionAt) => ({
  status: 'observed',
  reason: null,
  occurred: eventAt !== null,
  eventAt,
  timeToEventMs: eventAt === null ? null : eventAt - decisionAt,
});

// A first hit needs an unbroken prefix. A missing second after a proved hit cannot undo it.
const observeBarrier = (
  { decision, dueAt, path, prices },
  threshold,
  sign,
  samples,
  inclusive,
  deadline = dueAt,
) => {
  if (!decision.anchor) return missing(decision.anchorReason, 'ineligible');
  if (!sign || !threshold) return missing('no_preissued_level', 'ineligible');
  if (deadline <= decision.decisionAt) return missing('exposure_expired', 'ineligible');
  const initial = threshold(decision.decisionAt);
  const exclusion = getBarrierExclusion(decision.anchor.price, initial, sign, inclusive);
  if (exclusion) return missing(exclusion, 'ineligible');
  if (!prices) return missing(path.reason);
  let consecutive = 0;
  let firstMissingAt = null;
  let inputAvailableAt = decision.anchor.availableAt;
  for (let at = decision.decisionAt + 1000; at <= deadline; at += 1000) {
    const level = threshold(at);
    if (!Number.isFinite(level) || level <= 0)
      return {
        ...missing('projected_bounds_unavailable'),
        lastContinuousAt: (firstMissingAt ?? at) - 1000,
      };
    const sample = prices.get(at);
    if (!sample) {
      firstMissingAt ??= at;
      consecutive = 0;
      continue;
    }
    inputAvailableAt = Math.max(inputAvailableAt, sample.availableAt);
    const distance = sign * (Number(sample.price) - level);
    consecutive = (inclusive ? distance >= 0 : distance > 0) ? consecutive + 1 : 0;
    if (consecutive === samples) {
      if (firstMissingAt !== null)
        return {
          ...missing('missing_path_second'),
          censoring: 'interval',
          lastContinuousAt: firstMissingAt - 1000,
          firstHitByAt: at,
          inputAvailableAt,
        };
      return { ...observed(at, decision.decisionAt), inputAvailableAt };
    }
  }
  if (firstMissingAt !== null)
    return {
      ...missing('missing_path_second'),
      censoring: 'right',
      lastContinuousAt: firstMissingAt - 1000,
      firstHitByAt: null,
    };
  return { ...observed(null, decision.decisionAt), inputAvailableAt };
};

const labelFrame = (context, frame) => {
  const { decision } = context;
  return getFrameBarriers(frame, decision.anchor).map(({ sign, inclusive, ...target }) => ({
    ...target,
    ...(inclusive && target.level === null
      ? missing(decision.anchorReason ?? 'no_directional_regime_scale', 'ineligible')
      : observeBarrier(
          context,
          target.level === null ? null : () => target.level,
          sign,
          directionalHoldSamples,
          inclusive,
        )),
  }));
};

const lostGeometry = ['history_revised', 'history_interrupted', 'unrepresentable_objective'];

const labelLifecycle = (context, formation, targetState) => {
  const { decision, dueAt, future, mature } = context;
  if (!isLifecycleAtRisk(formation, targetState)) return missing('state_not_at_risk', 'ineligible');
  if (!decision.anchor) return missing(decision.anchorReason, 'ineligible');
  if (!mature) return missing('label_vintage_open');
  const gridMs = directionalBenchmarkPolicy.gridMs;
  for (let at = decision.decisionAt + gridMs; at <= dueAt; at += gridMs) {
    const update = future.get(at)?.formations.find((item) => item.id === formation.id);
    if (!update) return missing('missing_lifecycle_visit');
    for (const transition of update.transitions) {
      if (lostGeometry.includes(transition.reason)) return missing(transition.reason);
      if (transition.state === targetState)
        return {
          ...observed(at, decision.decisionAt),
          transitionReason: transition.reason,
          barEndAt: transition.barEndAt,
          inputAvailableAt: transition.inputAvailableAt,
        };
      // The recorded lifecycle can fail or expire after confirmation, but never transitions
      // from confirmed to a price-based invalidation. Later missing visits cannot change that.
      if (
        isClosedPattern(transition) ||
        (transition.state === 'confirmed' && targetState === 'invalidated')
      )
        return {
          ...observed(null, decision.decisionAt),
          competingState: transition.state,
          competingAt: at,
          transitionReason: transition.reason,
        };
    }
  }
  // A later visit can reveal a crossing that was not issued by this sub-minute deadline.
  if ((dueAt - decision.decisionAt) % gridMs) return missing('between_lifecycle_visits');
  return observed(null, decision.decisionAt);
};

const labelFormation = (context, formation) => {
  const { decision, dueAt } = context;
  const { id, intervalSeconds, bias } = formation;
  const lifecycleEvents = Object.entries(lifecycleTargets).map(([type, targetState]) => ({
    type,
    id,
    intervalSeconds,
    side: ['bullish', 'bearish'].includes(bias) ? bias : null,
    ...labelLifecycle(context, formation, targetState),
  }));
  const scenarios = [];
  const barrierEvents = [];
  const deadline = Math.min(dueAt, formation.expiresAt);
  let up = null;
  let down = null;
  if (
    !isClosedPattern(formation) &&
    decision.anchor &&
    context.prices &&
    deadline > decision.decisionAt
  ) {
    up = 0;
    down = 0;
    for (let at = decision.decisionAt + 1000; at <= deadline; at += 1000) {
      const price = context.prices.get(at)?.price;
      if (price === undefined) {
        up = down = null;
        break;
      }
      up = Math.max(up, price - decision.anchor.price);
      down = Math.max(down, decision.anchor.price - price);
    }
  }
  for (const side of bias === 'neutral' ? ['bullish', 'bearish'] : [bias]) {
    const outcomes = {};
    for (const { type, direction, levelAt, inclusive } of getFormationBarriers(formation, side)) {
      const outcome = isClosedPattern(formation)
        ? missing('state_not_at_risk', 'ineligible')
        : observeBarrier(
            context,
            levelAt,
            direction,
            inclusive ? 1 : directionalHoldSamples,
            inclusive,
            deadline,
          );
      barrierEvents.push({
        type,
        id,
        intervalSeconds,
        side,
        level: levelAt(decision.decisionAt),
        deadline,
        ...outcome,
      });
      outcomes[type] = outcome;
    }
    // Raw touches and holds are separate heads. The ordered outcome stops at the first barrier.
    const { objectiveTouch, invalidationTouch } = outcomes;
    const earliest = [objectiveTouch, invalidationTouch]
      .filter((outcome) => outcome.occurred === true)
      .sort((a, b) => a.eventAt - b.eventAt)[0];
    let firstBarrier;
    if ([objectiveTouch, invalidationTouch].some((outcome) => outcome.status === 'ineligible')) {
      firstBarrier = 'ineligible';
    } else if (earliest && objectiveTouch.eventAt === invalidationTouch.eventAt) {
      firstBarrier = 'tie';
    } else if (earliest) {
      // Both barrier searches share the same contiguous prefix, but a projected edge can
      // disappear before a later objective hit. In that case its earlier order is unknown.
      const other = earliest === objectiveTouch ? invalidationTouch : objectiveTouch;
      firstBarrier =
        other.status === 'censored' && other.lastContinuousAt < earliest.eventAt
          ? 'censored'
          : earliest === objectiveTouch
            ? 'objective'
            : 'invalidation';
    } else {
      firstBarrier =
        objectiveTouch.status === 'observed' && invalidationTouch.status === 'observed'
          ? 'neither'
          : 'censored';
    }
    scenarios.push({
      side,
      firstBarrier,
      firstBarrierAt: ['objective', 'invalidation', 'tie'].includes(firstBarrier)
        ? earliest.eventAt
        : null,
      deadline,
      favorableExcursionUsd: side === 'bullish' ? up : down,
      adverseExcursionUsd: side === 'bullish' ? down : up,
    });
  }
  return { events: [...lifecycleEvents, ...barrierEvents], scenarios };
};

export const labelDirectionalEvents = (context) => {
  const { decision } = context;
  const events = decision.frames.flatMap((frame) => labelFrame(context, frame));
  const formations = decision.formations.map((formation) => {
    const labeled = labelFormation(context, formation);
    events.push(...labeled.events);
    return { ...formation, scenarios: labeled.scenarios };
  });
  return { events, formations };
};
