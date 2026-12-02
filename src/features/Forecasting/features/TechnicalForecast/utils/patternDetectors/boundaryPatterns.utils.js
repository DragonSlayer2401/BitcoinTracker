// @ts-check
import { getBarTrueRange } from '../structureZones.utils.js';
import { detectRangeCompression } from './rangeCompressionPatterns.utils.js';

const meanTrueRange = (bars, start, end) => {
  let atr = 0;
  for (let i = start; i <= end; i += 1)
    atr += (getBarTrueRange(bars[i], bars[i - 1]?.close) - atr) / (i - start + 1);
  return atr;
};

const measureLead = (bars, first, end) => {
  if (first < 4) return {};
  const priorMove = bars[first].close - bars[first - 4].close;
  let travel = 0;
  for (let i = first - 3; i <= first; i += 1) travel += Math.abs(bars[i].close - bars[i - 1].close);
  const priorEfficiency = travel ? Math.abs(priorMove) / travel : 0;
  const priorAtr = meanTrueRange(bars, first - 3, first);
  if (!priorMove || !Number.isFinite(travel) || !(priorAtr > 0)) return {};
  const sign = Math.sign(priorMove);
  const tip = sign > 0 ? bars[first].high : bars[first].low;
  let retracement = 0;
  for (let i = first + 1; i <= end; i += 1) {
    const adverse = sign > 0 ? bars[i].low : bars[i].high;
    retracement = Math.max(retracement, sign * (tip - adverse));
  }
  return {
    priorMove,
    priorEfficiency,
    priorAtr,
    priorMoveInAtr: Math.abs(priorMove) / priorAtr,
    retracementFraction: retracement / Math.abs(priorMove),
  };
};

const fitSide = (first, next) => {
  const slope = (next.price - first.price) / (next.barIndex - first.barIndex);
  return { slope, at: (index) => first.price + slope * (index - first.barIndex) };
};

const measureBoundaries = (bars, pivots) => {
  const seed = pivots.slice(0, 4);
  if (seed.some((pivot, i) => i > 0 && pivot.kind === seed[i - 1].kind)) return null;
  const first = seed[0].barIndex;
  const fourth = seed[3].barIndex;
  const span = fourth - first;
  if (span < 5) return null;
  const highs = seed.filter((pivot) => pivot.kind === 'high');
  const lows = seed.filter((pivot) => pivot.kind === 'low');
  const upper = fitSide(highs[0], highs[1]);
  const lower = fitSide(lows[0], lows[1]);
  const seedWidth = upper.at(first) - lower.at(first);
  const atr = meanTrueRange(bars, Math.max(0, fourth - 13), fourth);
  if (!(atr > 0 && seedWidth >= 0.75 * atr && seedWidth > 0 && Number.isFinite(seedWidth)))
    return null;

  const last = bars.length - 1;
  const levels = { upper: upper.at(last), lower: lower.at(last) };
  const width = levels.upper - levels.lower;
  if (!(levels.lower > 0 && width > 0 && Number.isFinite(width))) return null;
  const tolerance = seedWidth * 0.12;
  if (!(tolerance > 0)) return null;
  let wickExcess = 0;
  for (let i = first; i <= last; i += 1) {
    const bar = bars[i];
    const top = upper.at(i);
    const bottom = lower.at(i);
    if (bar.close > top || bar.close < bottom) return null;
    wickExcess = Math.max(wickExcess, bar.high - top, bottom - bar.low);
    if (wickExcess > tolerance) return null;
  }
  const touches = pivots.filter((pivot) => {
    const edge = pivot.kind === 'high' ? upper : lower;
    return Math.abs(edge.at(pivot.barIndex) - pivot.price) <= tolerance;
  });
  if (!seed.every((pivot) => touches.includes(pivot)) || last - touches.at(-1).barIndex > 8)
    return null;
  const highTouches = touches.filter((pivot) => pivot.kind === 'high').length;
  const lowTouches = touches.length - highTouches;
  const completeness = (Math.min(highTouches, 3) + Math.min(lowTouches, 3)) / 6;
  const upperMove = (upper.slope / seedWidth) * span;
  const lowerMove = (lower.slope / seedWidth) * span;
  const geometry = {
    seedSpanBars: span,
    ageBars: last - first + 1,
    seedWidth,
    atr,
    widthInAtr: width / atr,
    upperSlope: upper.slope,
    lowerSlope: lower.slope,
    upperMove,
    lowerMove,
    seedContraction: lowerMove - upperMove,
    currentContraction: 1 - width / seedWidth,
    highTouches,
    lowTouches,
    wickExcess,
    distanceToUpper: levels.upper - bars[last].close,
    distanceToLower: bars[last].close - levels.lower,
    ...measureLead(bars, first, last),
  };
  if (!Object.values(geometry).every(Number.isFinite)) return null;
  return {
    geometry,
    levels,
    levelSlopes: { upper: upper.slope, lower: lower.slope },
    anchorAt: bars[first].startAt,
    pivotIds: touches.map((pivot) => pivot.id),
    stage: completeness === 1 ? 'formed' : completeness > 2 / 3 ? 'developing' : 'emerging',
    geometryQuality: completeness * (1 - 0.25 * (wickExcess / tolerance)),
    expiryBars: 12,
  };
};

const classifyBoundaries = (shape, firstKind) => {
  const {
    upperMove,
    lowerMove,
    seedContraction,
    seedWidth,
    priorMove = 0,
    priorEfficiency = 0,
    priorMoveInAtr = 0,
    retracementFraction = 0,
  } = shape.geometry;
  const prior = priorEfficiency >= 0.65 && priorMoveInAtr >= 1 ? Math.sign(priorMove) : 0;
  const isPole =
    prior !== 0 &&
    priorMoveInAtr >= 2 &&
    retracementFraction <= 0.65 &&
    seedWidth / Math.abs(priorMove) <= 0.65 &&
    firstKind === (prior > 0 ? 'high' : 'low');
  const upper = Math.abs(upperMove) <= 0.15 ? 0 : Math.sign(upperMove);
  const lower = Math.abs(lowerMove) <= 0.15 ? 0 : Math.sign(lowerMove);
  const parallel = Math.abs(seedContraction) <= 0.15;
  const candidates = [];
  const add = (type, category, sign, evidence, distance = seedWidth) =>
    candidates.push({
      ...shape,
      type,
      category,
      bias: sign > 0 ? 'bullish' : sign < 0 ? 'bearish' : 'neutral',
      objectiveDistance: distance,
      supportingEvidence: ['alternating-confirmed-boundary-pivots', evidence],
      conflictingEvidence: [],
    });
  if (!upper && !lower && parallel) {
    add('rectangle', 'consolidation', 0, 'two-flat-boundaries');
    if (isPole)
      add('rectangle-continuation', 'continuation', prior, 'directional-pole-before-rectangle');
  }
  if (upper && upper === lower && parallel) {
    add(
      upper > 0 ? 'rising-channel' : 'falling-channel',
      'continuation',
      upper,
      'parallel-sloping-boundaries',
    );
    if (isPole && upper === -prior)
      add(
        prior > 0 ? 'bull-flag' : 'bear-flag',
        'continuation',
        prior,
        'countertrend-channel-after-pole',
        Math.abs(priorMove),
      );
  }
  if (seedContraction < 0.2) return candidates;
  add('converging-trendlines', 'consolidation', 0, 'contracting-boundary-width');
  if (!upper && lower > 0)
    add('ascending-triangle', 'continuation', 1, 'flat-resistance-rising-support');
  if (upper < 0 && !lower)
    add('descending-triangle', 'continuation', -1, 'flat-support-falling-resistance');
  if (upper < 0 && lower > 0) {
    const balance = Math.min(-upperMove, lowerMove) / Math.max(-upperMove, lowerMove);
    if (balance >= 0.5) add('symmetrical-triangle', 'consolidation', 0, 'balanced-inward-slopes');
    if (isPole)
      add(
        prior > 0 ? 'bullish-pennant' : 'bearish-pennant',
        'continuation',
        prior,
        'inward-slopes-after-pole',
        Math.abs(priorMove),
      );
  }
  if (upper && upper === lower) {
    add('narrowing-channel', 'consolidation', 0, 'same-direction-inward-slopes');
    if (prior === upper && seedContraction >= 0.25)
      add(
        upper > 0 ? 'rising-wedge' : 'falling-wedge',
        'reversal',
        -upper,
        'narrowing-channel-after-aligned-trend',
      );
  }
  return candidates;
};

const collectBoundaries = (bars, allPivots) => {
  const last = bars.length - 1;
  const recent = [];
  for (let i = allPivots.length - 1; i >= 0; i -= 1) {
    const pivot = allPivots[i];
    if (last - pivot.barIndex >= 48) break;
    if (
      pivot.status === 'confirmed' &&
      pivot.confirmedBarIndex <= last &&
      pivot.confirmedAt <= bars[last].availableAt
    )
      recent.push(pivot);
  }
  recent.reverse();
  // A high and a low on the same OHLC bar have no observable order. Start over
  // after the latest such bar rather than infer alternating visits through it.
  const ambiguous = recent.findLastIndex(
    (pivot, i) => i > 0 && pivot.barIndex === recent[i - 1].barIndex,
  );
  const candidates = new Map();
  for (let i = ambiguous + 1; i <= recent.length - 4; i += 1) {
    const shape = measureBoundaries(bars, recent.slice(i));
    if (!shape) continue;
    for (const candidate of classifyBoundaries(shape, recent[i].kind)) {
      const key = candidate.type + ':' + candidate.bias;
      if (!candidates.has(key)) candidates.set(key, candidate);
    }
  }
  return [...candidates.values()];
};

/** Latest developing geometry on one receipt-eligible, contiguous Phase 2 series. */
export const detectBoundaryPatterns = ({ bars, frame }) => {
  if (!bars?.length || !frame?.swings) return [];
  const candidates = [
    ...collectBoundaries(bars, frame.swings.pivots),
    ...detectRangeCompression(bars),
  ];
  return candidates
    .filter((candidate) => {
      const { levels, objectiveDistance, bias } = candidate;
      return (
        Object.values(candidate.geometry).every(Number.isFinite) &&
        Number.isFinite(candidate.geometryQuality) &&
        Number.isFinite(objectiveDistance) &&
        objectiveDistance > 0 &&
        levels.upper > levels.lower &&
        levels.lower > 0 &&
        (bias === 'bearish' ||
          (Number.isFinite(levels.upper + objectiveDistance) &&
            levels.upper + objectiveDistance > levels.upper)) &&
        (bias === 'bullish' ||
          (levels.lower - objectiveDistance > 0 && levels.lower - objectiveDistance < levels.lower))
      );
    })
    .map((candidate) => {
      const direction = frame.regime?.direction;
      if (frame.regime?.descriptors?.includes('conflicting'))
        return { ...candidate, conflictingEvidence: ['conflicting-structure-regime'] };
      if (
        candidate.bias !== 'neutral' &&
        ['bullish', 'bearish'].includes(direction) &&
        direction !== candidate.bias
      )
        return { ...candidate, conflictingEvidence: ['opposing-structure-regime'] };
      return candidate;
    });
};
