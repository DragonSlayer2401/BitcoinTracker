// @ts-check
import { getBarTrueRange } from '../structureZones.utils.js';
import { isDirectionalZone } from '../zonePrediction.utils.js';

const maxLegBars = 16;
const shapes = [
  { top: 'double-top', bottom: 'double-bottom', pivotCount: 3, hasHead: false },
  { top: 'triple-top', bottom: 'triple-bottom', pivotCount: 5, hasHead: false },
  { top: 'head-and-shoulders', bottom: 'inverse-head-and-shoulders', pivotCount: 5, hasHead: true },
];

// Use three close changes strictly before the first extreme. Its own wick cannot
// establish the trend it is proposed to reverse or inflate the formation's scale.
const getApproach = (bars, anchorIndex, sign) => {
  if (anchorIndex < 4) return null;
  const approach = bars.slice(anchorIndex - 4, anchorIndex);
  let travel = 0;
  let meanTrueRange = 0;
  for (let index = 1; index < approach.length; index += 1) {
    const previousClose = approach[index - 1].close;
    travel += Math.abs(approach[index].close - previousClose);
    meanTrueRange += (getBarTrueRange(approach[index], previousClose) - meanTrueRange) / index;
  }
  const advance = sign * (approach.at(-1).close - approach[0].close);
  const efficiency = travel > 0 ? advance / travel : 0;
  return advance >= meanTrueRange && meanTrueRange > 0 && efficiency >= 0.6
    ? { priorMoveAtr: advance / meanTrueRange, priorEfficiency: efficiency, meanTrueRange }
    : null;
};

const getOrderedPivots = (bars, pivots) => {
  const latest = bars.at(-1);
  const available = pivots.filter((pivot) => {
    const observedAt = pivot.status === 'confirmed' ? pivot.confirmedAt : pivot.firstObservableAt;
    return (
      ['provisional', 'confirmed'].includes(pivot.status) &&
      bars[pivot.barIndex]?.startAt === pivot.pivotAt &&
      Number.isFinite(observedAt) &&
      observedAt <= latest.availableAt &&
      (pivot.status !== 'confirmed' || pivot.confirmedBarIndex < bars.length)
    );
  });
  // A Phase 2 outside bar can contain both extrema; their intrabar order is unknown.
  const barrier = available.findLastIndex(
    (pivot, index) => index > 0 && available[index - 1].barIndex === pivot.barIndex,
  );
  return available.slice(barrier + 1);
};

const measureFormation = (bars, frame, shape, pivots, stage) => {
  const first = pivots[0];
  const sign = first.kind === 'high' ? 1 : -1;
  const latest = bars.at(-1);
  const isEmerging = stage === 'emerging';
  const lastIndex = isEmerging ? bars.length - 1 : pivots.at(-1).barIndex;
  const turns = pivots.map((pivot) => pivot.barIndex);
  if (isEmerging) turns.push(lastIndex);
  for (let index = 1; index < turns.length; index += 1) {
    const legBars = turns[index] - turns[index - 1];
    if (legBars < 1 || legBars > maxLegBars || pivots[index]?.kind === pivots[index - 1].kind)
      return null;
  }
  const approach = getApproach(bars, first.barIndex, sign);
  if (!approach) return null;
  const outer = pivots.filter((_, index) => index % 2 === 0);
  const inner = pivots.filter((_, index) => index % 2 === 1);
  const firstNeck = inner[0];
  const lastNeck = inner.at(-1);
  const depth = sign * (first.price - firstNeck.price);
  const tolerance = depth * 0.25;
  const neckDifference = lastNeck.price - firstNeck.price;
  if (depth < approach.meanTrueRange || !(tolerance > 0) || Math.abs(neckDifference) > depth / 3)
    return null;
  for (let index = 1; index < pivots.length; index += 1) {
    const legDepth = sign * (pivots[index].price - pivots[index - 1].price) * (index % 2 ? -1 : 1);
    if (legDepth < approach.meanTrueRange) return null;
  }

  // A repeated level compares all observed outer extrema. For shoulders the
  // middle extreme must be distinct from both sides, even when they are uneven.
  const shoulders = shape.hasHead ? outer.filter((_, index) => index !== 1) : outer;
  const shoulderPrices = shoulders.map((pivot) => sign * pivot.price);
  const spread = Math.max(...shoulderPrices) - Math.min(...shoulderPrices);
  const headProminence = shape.hasHead ? sign * outer[1].price - Math.max(...shoulderPrices) : 0;
  if (spread > tolerance || (shape.hasHead && headProminence < depth * 0.5)) return null;

  const middleIndex = turns[(shape.pivotCount - 1) / 2];
  const firstHalf = middleIndex - first.barIndex;
  const secondHalf = lastIndex - middleIndex;
  const timeSymmetry = Math.min(firstHalf, secondHalf) / Math.max(firstHalf, secondHalf);
  if (secondHalf > firstHalf * 3 || (!isEmerging && timeSymmetry < 1 / 3)) return null;
  // A prior overshoot on this final leg disproves similarity even if the close
  // later returns to the shoulder band or the offending high/low was a plateau.
  const lastLeg = bars.slice(lastNeck.barIndex + 1, lastIndex + 1);
  if (lastLeg.some((bar) => sign * (bar[first.kind] - first.price) > tolerance)) return null;
  if (isEmerging) {
    const rebound = sign * (latest.close - lastNeck.price);
    const shoulderHeight = sign * (first.price - lastNeck.price);
    if (rebound < shoulderHeight * 0.5 || rebound > shoulderHeight + tolerance) return null;
  }

  const neckSlope =
    inner.length === 1 ? 0 : neckDifference / (lastNeck.barIndex - firstNeck.barIndex);
  const neckAt = (index) => firstNeck.price + neckSlope * (index - firstNeck.barIndex);
  const neckline = neckAt(bars.length - 1);
  // Leave room for the full permitted retest around the first shoulder. A head
  // above that band becomes the adverse reference as soon as it is observable.
  const adverse =
    sign *
    (Math.max(sign * first.price + tolerance, ...outer.map((pivot) => sign * pivot.price)) +
      0.25 * approach.meanTrueRange);
  const levels =
    sign > 0 ? { upper: adverse, lower: neckline } : { upper: neckline, lower: adverse };
  // A slower decision grid may first observe the final swing after its right
  // wing. Only nominate a delayed formation while every subsequent close has
  // remained within its then-projected edges, including the confirmation close.
  const confirmedIndex = pivots.at(-1).confirmedBarIndex;
  if (stage === 'formed') {
    for (let index = confirmedIndex; index < bars.length; index += 1) {
      const close = bars[index].close;
      if (sign * (close - neckAt(index)) < 0 || sign * (close - adverse) > 0) return null;
    }
  }
  const objectiveDistance = Math.max(
    ...outer.map((pivot) => sign * (pivot.price - neckAt(pivot.barIndex))),
  );
  const objective = neckline - sign * objectiveDistance;
  const geometry = {
    ...approach,
    firstDepthAtr: depth / approach.meanTrueRange,
    outerTouchCount: outer.length,
    necklineTouchCount: inner.length,
    outerSpreadFraction: spread / depth,
    headProminenceFraction: headProminence / depth,
    necklineDifferenceFraction: Math.abs(neckDifference) / depth,
    necklineSlopePerBar: neckSlope,
    durationBars: lastIndex - first.barIndex,
    timeSymmetry,
    breakoutDistanceAtr: (sign * (latest.close - neckline)) / approach.meanTrueRange,
    confirmedPivotFraction:
      pivots.filter((pivot) => pivot.status === 'confirmed').length / shape.pivotCount,
  };
  if (
    !Object.values(geometry).every(Number.isFinite) ||
    !Number.isFinite(levels.upper) ||
    levels.lower <= 0 ||
    !(levels.upper > levels.lower) ||
    !Number.isFinite(objectiveDistance) ||
    !Number.isFinite(objective) ||
    objective <= 0 ||
    sign * (neckline - objective) <= 0
  )
    return null;
  const bias = sign > 0 ? 'bearish' : 'bullish';
  const pivotIds = pivots.map((pivot) => pivot.id);
  const zoneIds = (frame.levels?.zones ?? [])
    .filter(
      (zone) =>
        isDirectionalZone(zone) &&
        zone.firstObservableAt <= latest.availableAt &&
        pivots.some(
          (pivot) =>
            zone.pivotIds.includes(pivot.id) &&
            zone.currentRole === (pivot.kind === 'high' ? 'resistance' : 'support'),
        ),
    )
    .map((zone) => zone.id);
  const conflictingEvidence = [];
  const regime = frame.regime;
  if (regime?.availableAt <= latest.availableAt && regime.endAt <= latest.endAt) {
    if (regime.descriptors.includes('conflicting'))
      conflictingEvidence.push('conflicting-structure');
    if (regime.direction === (sign > 0 ? 'bullish' : 'bearish'))
      conflictingEvidence.push('prior-trend-persists');
  }
  return {
    type: sign > 0 ? shape.top : shape.bottom,
    category: 'reversal',
    bias,
    anchorAt: first.pivotAt,
    stage,
    geometryQuality: (1 - spread / tolerance + timeSymmetry + geometry.confirmedPivotFraction) / 3,
    geometry,
    pivotIds,
    zoneIds,
    levels,
    levelSlopes: sign > 0 ? { upper: 0, lower: neckSlope } : { upper: neckSlope, lower: 0 },
    objectiveDistance,
    expiryBars: maxLegBars,
    supportingEvidence: [
      sign > 0 ? 'prior-upswing' : 'prior-downswing',
      shape.hasHead
        ? 'prominent-middle-extreme'
        : isEmerging
          ? 'approaching-retest'
          : 'level-retest',
      isEmerging
        ? 'partial-return-toward-first-extreme'
        : stage === 'developing'
          ? 'provisional-final-extreme'
          : 'confirmed-final-extreme',
    ],
    conflictingEvidence,
  };
};

/** Evaluate the most recent swing sequence on a single eligible, contiguous Phase 2 prefix. */
export const detectReversalPatterns = ({ bars, frame }) => {
  if (!bars.length || !frame?.swings) return [];
  const pivots = getOrderedPivots(bars, frame.swings.pivots);
  const confirmed = pivots.filter((pivot) => pivot.status === 'confirmed');
  const descriptors = [];
  for (const shape of shapes) {
    const complete = confirmed.slice(-shape.pivotCount);
    if (
      complete.length === shape.pivotCount &&
      bars.length - 1 - complete.at(-1).confirmedBarIndex <= maxLegBars
    ) {
      const formed = measureFormation(bars, frame, shape, complete, 'formed');
      if (formed) descriptors.push(formed);
    }
    const base = confirmed.slice(1 - shape.pivotCount);
    if (base.length !== shape.pivotCount - 1) continue;
    const provisional = pivots.findLast(
      (pivot) =>
        pivot.status === 'provisional' &&
        pivot.kind === base[0].kind &&
        pivot.barIndex > base.at(-1).barIndex,
    );
    const developing =
      provisional && measureFormation(bars, frame, shape, [...base, provisional], 'developing');
    const candidate = developing || measureFormation(bars, frame, shape, base, 'emerging');
    if (candidate) descriptors.push(candidate);
  }
  return descriptors;
};
