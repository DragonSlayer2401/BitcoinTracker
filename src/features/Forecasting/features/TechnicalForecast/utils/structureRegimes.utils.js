// @ts-check
import { getBarTrueRange } from './structureZones.utils.js';
import { eventMatchesZoneRole } from './zonePrediction.utils.js';

export const regimeCandleCount = 7;

// Each leg contains three close-to-close changes. Prices and true ranges use the series currency.
const measureLeg = (bars) => {
  let travel = 0;
  let meanTrueRange = 0;
  for (let index = 1; index < bars.length; index += 1) {
    const bar = bars[index];
    const previousClose = bars[index - 1].close;
    travel += Math.abs(bar.close - previousClose);
    meanTrueRange += (getBarTrueRange(bar, previousClose) - meanTrueRange) / index;
  }
  const move = bars.at(-1).close - bars[0].close;
  return {
    move,
    travel,
    efficiency: travel ? move / travel : 0,
    meanTrueRange,
  };
};

const swingSigns = { HH: 1, HL: 1, LH: -1, LL: -1, EH: 0, EL: 0 };
const directionOf = (sign) => (sign > 0 ? 'bullish' : sign < 0 ? 'bearish' : 'neutral');
const isDirectional = (direction) => direction === 'bullish' || direction === 'bearish';

const countDirectionChanges = (bars) => {
  let previous = 0;
  let count = 0;
  for (let i = 1; i < bars.length; i += 1) {
    const sign = Math.sign(bars[i].close - bars[i - 1].close);
    if (!sign) continue;
    if (previous && sign !== previous) count += 1;
    previous = sign;
  }
  return count;
};

const getRetracementBoundary = (sign, pivots, bars, measurements, windowObservedAt) => {
  if (!sign) return null;
  const kind = sign > 0 ? 'low' : 'high';
  const pivot = pivots.findLast((item) => item.kind === kind && item.status === 'confirmed');
  if (!pivot)
    return {
      kind: 'seven-bar-extreme',
      price: sign > 0 ? measurements.low : measurements.high,
      observedAt: windowObservedAt,
      breach: null,
    };
  // A parent close beyond the pivot rules out an intact level even if the pivot's proof
  // arrived late. Distinguish a level known at the crossing from a retrospective comparison.
  const breach = bars.find(
    (bar, index) => index > pivot.confirmedBarIndex && (bar.close - pivot.price) * sign < 0,
  );
  return {
    kind: 'confirmed-pivot',
    price: pivot.price,
    pivotId: pivot.id,
    observedAt: pivot.confirmedAt,
    breach: breach
      ? {
          endAt: breach.endAt,
          close: breach.close,
          observedAt: Math.max(pivot.confirmedAt, breach.barAvailableAt ?? breach.availableAt),
          levelKnownAtClose:
            pivot.confirmedAt <= breach.endAt &&
            pivot.confirmedAt < (breach.barAvailableAt ?? breach.availableAt),
        }
      : null,
  };
};

const unavailableRegime = (cut, reason) => ({
  ...cut,
  direction: 'uncertain',
  descriptors: ['uncertain'],
  reason,
  measurements: null,
  evidence: [],
  retracementBoundary: null,
});

/** Classify a single contiguous run of completed, receipt-eligible bars from the snapshot. */
export const classifyStructureRegime = (bars, swings, zones) => {
  const latest = bars.at(-1);
  const cut = {
    endAt: latest?.endAt ?? null,
    availableAt: latest?.availableAt ?? null,
    close: latest?.close ?? null,
  };
  if (bars.length < regimeCandleCount) return unavailableRegime(cut, 'insufficient_regime_history');

  const window = bars.slice(-regimeCandleCount);
  const prior = measureLeg(window.slice(0, 4));
  const recent = measureLeg(window.slice(3));
  const travel = prior.travel + recent.travel;
  const rangeRatio = prior.meanTrueRange > 0 ? recent.meanTrueRange / prior.meanTrueRange : null;
  if (!Number.isFinite(travel) || (rangeRatio !== null && !Number.isFinite(rangeRatio)))
    return unavailableRegime(cut, 'unrepresentable_regime_scale');
  const directionChanges = countDirectionChanges(window);
  const windowObservedAt = Math.max(...window.map((bar) => bar.barAvailableAt ?? bar.availableAt));
  const efficiency = travel ? (latest.close - window[0].close) / travel : 0;
  const pathSign = Math.abs(efficiency) >= 0.35 ? Math.sign(efficiency) : 0;
  /** @type {Array<{kind: string, direction: string, observedAt: number, startAt?: number, endAt?: number, label?: string, pivotIds?: string[], type?: string, eventId?: string, pivotId?: string, zoneId?: string}>} */
  const evidence = [
    {
      kind: 'close-path',
      direction: directionOf(pathSign),
      startAt: window[0].startAt,
      endAt: latest.endAt,
      observedAt: windowObservedAt,
    },
  ];
  const signs = new Set(pathSign ? [pathSign] : []);
  for (const kind of ['high', 'low']) {
    const comparison = swings.sequences.findLast((item) => item.kind === kind);
    if (!comparison) continue;
    const sign = swingSigns[comparison.label];
    if (sign) signs.add(sign);
    evidence.push({
      kind: 'confirmed-pivot-comparison',
      direction: directionOf(sign),
      label: comparison.label,
      pivotIds: [comparison.previousPivotId, comparison.pivotId],
      observedAt: comparison.observedAt,
    });
  }

  const descriptors = new Set();
  const addEvent = (descriptor, event) => {
    descriptors.add(descriptor);
    evidence.push({ kind: descriptor, ...event });
  };
  for (const event of swings.breaks.filter((item) => item.barIndex === bars.length - 1)) {
    signs.add(event.direction === 'bullish' ? 1 : -1);
    addEvent(event.direction === 'bullish' ? 'breakout' : 'breakdown', {
      type: event.kind,
      direction: event.direction,
      eventId: event.id,
      pivotId: event.pivotId,
      observedAt: event.observedAt,
    });
    if (event.kind === 'change-of-character') descriptors.add('possible-reversal');
  }
  for (const event of zones.zoneEvents.filter((item) => item.barEndAt === latest.endAt)) {
    if (!['acceptance', 'retest', 'failed-breakout', 'failed-breakdown'].includes(event.type))
      continue;
    const zone = zones.zones.find((item) => item.id === event.zoneId);
    if (!eventMatchesZoneRole(event, zone) || zone.confirmationStatus !== 'confirmed') continue;
    const sign = zone.currentRole === 'support' ? 1 : -1;
    signs.add(sign);
    addEvent(
      event.type.startsWith('failed-') ? 'possible-reversal' : sign > 0 ? 'breakout' : 'breakdown',
      {
        type: event.type,
        direction: directionOf(sign),
        eventId: event.id,
        zoneId: event.zoneId,
        observedAt: event.observedAt,
      },
    );
  }

  const isConsolidating = Math.abs(efficiency) <= 0.25 && (!travel || directionChanges >= 2);
  const sign = signs.size === 1 ? [...signs][0] : 0;
  const direction = sign
    ? directionOf(sign)
    : signs.size || !isConsolidating
      ? 'uncertain'
      : 'neutral';
  if (sign) {
    const isStrong = efficiency * sign >= 0.6 && prior.move * sign > 0 && recent.move * sign > 0;
    descriptors.add((isStrong ? 'strong-' : 'weak-') + direction);
  }
  if (isConsolidating) descriptors.add('consolidation');
  if (signs.size > 1) descriptors.add('conflicting');
  if (direction === 'uncertain') descriptors.add('uncertain');

  // A zero baseline has no defined ratio. A first positive range still records expansion.
  if (rangeRatio !== null && rangeRatio <= 2 / 3) descriptors.add('compression');
  if (
    (rangeRatio !== null && rangeRatio >= 1.5) ||
    (rangeRatio === null && recent.meanTrueRange > 0)
  )
    descriptors.add('expansion');
  const priorSign = Math.sign(prior.move);
  const hadDirectionalLeg =
    Math.abs(prior.efficiency) >= 0.6 && Math.abs(prior.move) >= prior.meanTrueRange;
  if (hadDirectionalLeg && recent.move * priorSign <= 0.5 * Math.abs(prior.move)) {
    descriptors.add('exhaustion');
    if (
      recent.efficiency * priorSign <= -0.6 &&
      recent.move * priorSign <= -0.5 * Math.abs(prior.move)
    )
      descriptors.add('possible-reversal');
  }

  const measurements = {
    startAt: window[0].startAt,
    high: Math.max(...window.map((bar) => bar.high)),
    low: Math.min(...window.map((bar) => bar.low)),
    efficiency,
    directionChanges,
    prior,
    recent,
    rangeRatio,
  };
  return {
    ...cut,
    direction,
    descriptors: [...descriptors],
    reason:
      direction === 'uncertain'
        ? signs.size > 1
          ? 'conflicting_evidence'
          : 'indeterminate_close_path'
        : null,
    measurements,
    evidence,
    retracementBoundary: getRetracementBoundary(
      sign,
      swings.pivots,
      bars,
      measurements,
      windowObservedAt,
    ),
  };
};

const getTimeframeRole = (lower, higher) => {
  if ([lower.direction, higher.direction].includes('uncertain'))
    return { alignment: 'uncertain', lowerRole: 'undetermined' };
  if (!isDirectional(lower.direction) || !isDirectional(higher.direction))
    return {
      alignment: 'neutral-context',
      lowerRole: higher.direction === 'neutral' ? 'parent-consolidation' : 'lower-consolidation',
    };
  if (lower.direction === higher.direction)
    return { alignment: 'aligned', lowerRole: 'with-parent-trend' };
  const boundary = higher.retracementBoundary;
  const holds =
    boundary &&
    !boundary.breach &&
    (higher.direction === 'bullish'
      ? lower.close >= boundary.price
      : lower.close <= boundary.price);
  return { alignment: 'conflicting', lowerRole: holds ? 'possible-retracement' : 'countertrend' };
};

const describeFrame = ({ intervalSeconds, regime }) => ({
  intervalSeconds,
  endAt: regime.endAt,
  availableAt: regime.availableAt,
  close: regime.close,
  direction: regime.direction,
});

/** Each child uses its nearest warmed, same-stream parent at the input snapshot's cutoff. */
export const compareStructureTimeframes = (timeframes) => {
  const groups = new Map();
  for (const frame of timeframes) {
    if (!frame.regime?.measurements) continue;
    const key = JSON.stringify([
      frame.sourceId,
      frame.construction,
      frame.recordingId,
      frame.connectionId,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(frame);
  }
  const comparisons = [];
  for (const frames of groups.values()) {
    frames.sort((left, right) => left.intervalSeconds - right.intervalSeconds);
    for (let index = 1; index < frames.length; index += 1) {
      const higher = frames[index];
      const lower = frames[index - 1];
      comparisons.push({
        sourceId: lower.sourceId,
        construction: lower.construction,
        recordingId: lower.recordingId,
        connectionId: lower.connectionId,
        availableAt: Math.max(lower.regime.availableAt, higher.regime.availableAt),
        lower: describeFrame(lower),
        higher: describeFrame(higher),
        higherRetracementBoundary: higher.regime.retracementBoundary,
        ...getTimeframeRole(lower.regime, higher.regime),
      });
    }
  }
  return comparisons;
};
