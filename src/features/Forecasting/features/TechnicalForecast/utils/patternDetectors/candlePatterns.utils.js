// @ts-check
import { getBarTrueRange } from '../structureZones.utils.js';
import { eventMatchesZoneRole, isDirectionalZone } from '../zonePrediction.utils.js';

const measureCandle = (bar) => {
  const range = bar.high - bar.low;
  if (range === 0) return null;
  const bodyLow = Math.min(bar.open, bar.close);
  const bodyHigh = Math.max(bar.open, bar.close);
  const body = bodyHigh - bodyLow;
  return {
    ...bar,
    range,
    body,
    bodyLow,
    bodyHigh,
    bodyFraction: body / range,
    upperWickFraction: (bar.high - bodyHigh) / range,
    lowerWickFraction: (bodyLow - bar.low) / range,
    closeLocation: (bar.close - bar.low) / range,
    sign: Math.sign(bar.close - bar.open),
  };
};

// Compare three close changes strictly before the footprint. A large reversal candle
// cannot create the preceding up/down trend that gives its silhouette a name.
const measurePriorLeg = (bars) => {
  const ranges = bars.slice(1).map((bar, index) => getBarTrueRange(bar, bars[index].close));
  const scale = Math.max(...ranges);
  if (!scale) return { efficiency: 0, moveInMeanTrueRanges: 0, sign: 0 };
  const net = (bars.at(-1).close - bars[0].close) / scale;
  const travel = bars
    .slice(1)
    .reduce((sum, bar, index) => sum + Math.abs(bar.close - bars[index].close) / scale, 0);
  const meanRange = ranges.reduce((sum, range) => sum + range / scale, 0) / ranges.length;
  const efficiency = travel ? net / travel : 0;
  const moveInMeanTrueRanges = net / meanRange;
  const sign =
    Math.abs(efficiency) >= 0.6 && Math.abs(moveInMeanTrueRanges) >= 1 ? Math.sign(net) : 0;
  return { efficiency, moveInMeanTrueRanges, sign };
};

const biasOf = (sign) => (sign > 0 ? 'bullish' : sign < 0 ? 'bearish' : 'neutral');

const shape = (type, sign, geometryQuality, geometry = {}, stage = 'formed') => ({
  type,
  bias: biasOf(sign),
  stage,
  geometryQuality,
  geometry,
});

const getSingleCandleShapes = (candle, priorSign, events) => {
  const shapes = [];
  const { bodyFraction, lowerWickFraction, upperWickFraction, closeLocation } = candle;
  if (bodyFraction <= 0.1) shapes.push(shape('doji', 0, 1 - bodyFraction));
  if (priorSign && bodyFraction > 0.1 && bodyFraction <= 0.35) {
    if (lowerWickFraction >= 0.6 && upperWickFraction <= 0.1)
      shapes.push(shape(priorSign < 0 ? 'hammer' : 'hanging-man', -priorSign, lowerWickFraction));
    if (upperWickFraction >= 0.6 && lowerWickFraction <= 0.1)
      shapes.push(
        shape(priorSign < 0 ? 'inverted-hammer' : 'shooting-star', -priorSign, upperWickFraction),
      );
  }
  for (const side of ['support', 'resistance']) {
    const support = side === 'support';
    const wick = support ? lowerWickFraction : upperWickFraction;
    const closeFromExtreme = support ? closeLocation : (candle.high - candle.close) / candle.range;
    if (
      wick >= 0.55 &&
      closeFromExtreme >= 0.7 &&
      events.some(
        (event) =>
          event.side === side && ['rejection', 'candidate-liquidity-sweep'].includes(event.type),
      )
    )
      shapes.push(
        shape(
          support ? 'bullish-rejection-candle' : 'bearish-rejection-candle',
          support ? 1 : -1,
          wick,
        ),
      );
  }
  return shapes;
};

const getPairShapes = ([previous, latest], priorSign) => {
  const shapes = [];
  const previousBodyFraction = previous.bodyFraction;
  // An engulfing candle must enclose the previous opposite body and extend past one edge.
  if (
    latest.sign === -priorSign &&
    latest.sign !== 0 &&
    previous.sign === priorSign &&
    latest.bodyFraction >= 0.5 &&
    latest.bodyLow <= previous.bodyLow &&
    latest.bodyHigh >= previous.bodyHigh &&
    (latest.bodyLow < previous.bodyLow || latest.bodyHigh > previous.bodyHigh)
  )
    shapes.push(
      shape(biasOf(latest.sign) + '-engulfing', latest.sign, latest.bodyFraction, {
        previousBodyFraction,
      }),
    );
  if (latest.high < previous.high && latest.low > previous.low)
    shapes.push(shape('inside-bar', 0, 1 - latest.range / previous.range));
  if (latest.high > previous.high && latest.low < previous.low)
    shapes.push(shape('outside-bar', 0, 1 - previous.range / latest.range));
  return shapes;
};

const getStarShape = ([first, middle, last], priorSign) => {
  if (
    !priorSign ||
    first.sign !== priorSign ||
    first.bodyFraction < 0.5 ||
    middle.bodyFraction > 0.35 ||
    middle.body > first.body * 0.5
  )
    return null;
  // BTC trades continuously. The middle body must stall near or beyond the end of
  // the first body, without requiring an overnight gap.
  const middleMidpoint = middle.bodyLow + middle.body / 2;
  if ((middleMidpoint - first.close) * priorSign < -first.body * 0.25) return null;
  if (
    last &&
    (last.sign !== -priorSign ||
      last.bodyFraction < 0.5 ||
      (last.close - first.close) * -priorSign < first.body / 2)
  )
    return null;
  const quality = first.bodyFraction + (1 - middle.bodyFraction);
  return shape(
    priorSign < 0 ? 'morning-star' : 'evening-star',
    -priorSign,
    last ? (quality + last.bodyFraction) / 3 : quality / 2,
    {
      firstBodyFraction: first.bodyFraction,
      middleBodyFraction: middle.bodyFraction,
      middleBodyToFirstBody: middle.body / first.body,
    },
    last ? 'formed' : 'developing',
  );
};

const getEventBias = (event) => {
  if (['breakout', 'failed-breakdown'].includes(event.type)) return 'bullish';
  if (['breakdown', 'failed-breakout'].includes(event.type)) return 'bearish';
  if (['rejection', 'repeated-rejection', 'candidate-liquidity-sweep'].includes(event.type))
    return event.side === 'support' ? 'bullish' : 'bearish';
  if (event.type === 'retest' || event.type === 'acceptance')
    return event.side === 'resistance' ? 'bullish' : 'bearish';
  return 'neutral';
};

// Distance describes the current location. Only dated interactions can corroborate a rejection.
const getZoneLocation = (zones, first, latest) => {
  const distances = {};
  const zoneIds = [];
  for (const side of ['support', 'resistance']) {
    let nearest = null;
    for (const zone of zones) {
      if (
        !isDirectionalZone(zone) ||
        zone.currentRole !== side ||
        zone.firstObservableAt > first.startAt
      )
        continue;
      const distance = latest.close - Math.min(zone.upper, Math.max(zone.lower, latest.close));
      if (!nearest || Math.abs(distance) < Math.abs(nearest.distance)) nearest = { zone, distance };
    }
    if (nearest) {
      distances[side === 'support' ? 'nearestSupportDistanceUsd' : 'nearestResistanceDistanceUsd'] =
        nearest.distance;
      zoneIds.push(nearest.zone.id);
    }
  }
  return { distances, zoneIds };
};

const describeCandlePattern = (candidate, candles, previous, prior, location, events, regime) => {
  const first = candles[0];
  const latest = candles.at(-1);
  const lower = Math.min(...candles.map((candle) => candle.low));
  const upper = Math.max(...candles.map((candle) => candle.high));
  const objectiveDistance = upper - lower;
  const upside = upper + objectiveDistance;
  const downside = lower - objectiveDistance;
  if (
    (candidate.bias !== 'bearish' && (!Number.isFinite(upside) || upside <= upper)) ||
    (candidate.bias !== 'bullish' && (downside <= 0 || downside >= lower))
  )
    return null;
  const overlap = Math.max(
    0,
    Math.min(previous.high, latest.high) - Math.max(previous.low, latest.low),
  );
  const union = Math.max(previous.high, latest.high) - Math.min(previous.low, latest.low);
  const supportingEvidence = ['prior-' + biasOf(prior.sign) + '-leg'];
  const conflictingEvidence = [];
  const record = (bias, evidence) => {
    if (candidate.bias !== 'neutral' && bias !== 'neutral' && candidate.bias !== bias)
      conflictingEvidence.push(evidence);
    else supportingEvidence.push(evidence);
  };
  for (const event of events) {
    if (event.type === 'ambiguous-order') conflictingEvidence.push(event.id);
    else record(getEventBias(event), event.id);
  }
  if (regime?.reason === 'conflicting_evidence')
    conflictingEvidence.push('conflicting-structure-regime');
  else if (['bearish', 'bullish'].includes(regime?.direction))
    record(regime.direction, 'structure-regime-' + regime.direction);
  return {
    ...candidate,
    category: 'candlestick',
    anchorAt: first.startAt,
    geometry: {
      ...candidate.geometry,
      barCount: candles.length,
      bodyFraction: latest.bodyFraction,
      upperWickFraction: latest.upperWickFraction,
      lowerWickFraction: latest.lowerWickFraction,
      closeLocation: latest.closeLocation,
      rangeOverlapFraction: overlap / union,
      priorEfficiency: prior.efficiency,
      priorMoveInMeanTrueRanges: prior.moveInMeanTrueRanges,
      ...location.distances,
    },
    pivotIds: [...new Set(events.map((event) => event.seedPivotId))],
    zoneIds: [...new Set([...location.zoneIds, ...events.map((event) => event.zoneId)])],
    levels: { upper, lower },
    objectiveDistance,
    expiryBars: 3,
    supportingEvidence,
    conflictingEvidence,
  };
};

/** Detect on the latest closed bar of one vetted Phase 2 prefix and its matching frame. */
export const detectCandlePatterns = ({ bars, frame }) => {
  const patterns = [];
  for (const count of [1, 2, 3]) {
    const firstIndex = bars.length - count;
    if (firstIndex < 4) break;
    const candles = bars.slice(firstIndex).map(measureCandle);
    if (candles.some((candle) => !candle)) continue;
    const first = candles[0];
    const latest = candles.at(-1);
    const prior = measurePriorLeg(bars.slice(firstIndex - 4, firstIndex));
    const events = frame.levels.zoneEvents.filter(
      (event) =>
        event.barStartAt >= first.startAt &&
        event.barEndAt <= latest.endAt &&
        event.observedAt <= latest.availableAt &&
        eventMatchesZoneRole(
          event,
          frame.levels.zones.find((zone) => zone.id === event.zoneId),
        ),
    );
    const shapes =
      count === 1
        ? getSingleCandleShapes(latest, prior.sign, events)
        : count === 2
          ? getPairShapes(candles, prior.sign)
          : [];
    if (count >= 2) {
      const star = getStarShape(candles, prior.sign);
      if (star) shapes.push(star);
    }
    if (!shapes.length) continue;
    const location = getZoneLocation(frame.levels.zones, first, latest);
    for (const candidate of shapes) {
      const pattern = describeCandlePattern(
        candidate,
        candles,
        bars.at(-2),
        prior,
        location,
        events,
        frame.regime,
      );
      if (pattern) patterns.push(pattern);
    }
  }
  return patterns;
};
