// @ts-check
// All windows count consecutive, completed bars of the same market series.
const pivotWingBars = 2;
const linePivotCount = 4;
const maxChannelResidualFraction = 0.25;
const pivotKinds = ['high', 'low'];

const getSeriesId = (bar) =>
  JSON.stringify([
    bar.provenance,
    bar.sourceId,
    bar.instrument,
    bar.currency,
    bar.construction,
    bar.recordingId,
    bar.connectionId,
    bar.intervalSeconds,
  ]);

const isMoreExtreme = (kind, price, comparison) =>
  kind === 'high' ? price > comparison : price < comparison;

const getBarAvailability = (bar) => bar.barAvailableAt ?? bar.availableAt;

const getPivot = (seriesId, kind, index, bar, leftWing, rightWing) => {
  const exceeds = (other) => isMoreExtreme(kind, bar[kind], other[kind]);
  if (!leftWing.every(exceeds)) return null;
  const firstObservableAt = Math.max(getBarAvailability(bar), ...leftWing.map(getBarAvailability));
  const violations = rightWing.filter((other) => !exceeds(other));
  const invalidatedAt = violations.length
    ? Math.max(firstObservableAt, Math.min(...violations.map(getBarAvailability)))
    : null;
  const isConfirmed = invalidatedAt === null && rightWing.length === pivotWingBars;
  return {
    id: seriesId + ':' + kind + ':' + bar.startAt,
    kind,
    barIndex: index,
    pivotAt: bar.startAt,
    barEndAt: bar.endAt,
    price: bar[kind],
    firstObservableAt,
    confirmedAt: isConfirmed
      ? Math.max(firstObservableAt, ...rightWing.map(getBarAvailability))
      : null,
    confirmedBarIndex: isConfirmed ? index + pivotWingBars : null,
    invalidatedAt,
    status: isConfirmed ? 'confirmed' : invalidatedAt !== null ? 'invalidated' : 'provisional',
    withinBarOrder: 'unknown',
  };
};

const comparePivots = (previous, pivot) => {
  const suffix = pivot.kind === 'high' ? 'H' : 'L';
  const change = pivot.price - previous.price;
  return {
    kind: pivot.kind,
    label: (change > 0 ? 'H' : change < 0 ? 'L' : 'E') + suffix,
    previousPivotId: previous.id,
    pivotId: pivot.id,
    previousPrice: previous.price,
    price: pivot.price,
    barIndex: pivot.barIndex,
    elapsedBars: pivot.barIndex - previous.barIndex,
    confirmedBarIndex: pivot.confirmedBarIndex,
    observedAt: Math.max(previous.confirmedAt, pivot.confirmedAt),
  };
};

const getSequenceDirection = (labels) => {
  if (labels.high === 'HH' && labels.low === 'HL') return 'bullish';
  if (labels.high === 'LH' && labels.low === 'LL') return 'bearish';
  return 'neutral';
};

// Center each side separately. A pooled within-side slope gives a parallel channel
// without letting the vertical offset between high and low anchors drive its tilt.
const getLineSample = (confirmed) => {
  const anchors = confirmed.slice(-linePivotCount);
  if (anchors.length < 2) return null;
  const meanIndex = anchors.reduce((sum, pivot) => sum + pivot.barIndex, 0) / anchors.length;
  let meanPrice = anchors[0].price;
  let indexVariance = 0;
  for (const [index, pivot] of anchors.entries()) {
    meanPrice += (pivot.price - meanPrice) / (index + 1);
    indexVariance += (pivot.barIndex - meanIndex) ** 2;
  }
  // Normalize the index weights before multiplying by prices. The unnormalized
  // covariance sum can overflow even when the slope and every fitted price are finite.
  const slopePerBar = anchors.reduce(
    (sum, pivot) =>
      sum + ((pivot.barIndex - meanIndex) / indexVariance) * (pivot.price - meanPrice),
    0,
  );
  const observedAt = Math.max(...anchors.map((pivot) => pivot.confirmedAt));
  return { anchors, meanIndex, meanPrice, slopePerBar, indexVariance, observedAt };
};

const fitBoundary = (sample, slopePerBar, bars, observedAt = sample.observedAt) => {
  const priceAt = (barIndex) => sample.meanPrice + slopePerBar * (barIndex - sample.meanIndex);
  const residuals = sample.anchors.map((pivot) => pivot.price - priceAt(pivot.barIndex));
  const lastAnchor = sample.anchors.at(-1);
  const projectedPrice = priceAt(bars.length - 1);
  const rootMeanSquareError = Math.hypot(
    ...residuals.map((error) => error / Math.sqrt(residuals.length)),
  );
  if (!Number.isFinite(projectedPrice) || !Number.isFinite(rootMeanSquareError)) return null;
  return {
    pivotIds: sample.anchors.map((pivot) => pivot.id),
    slopePerBar,
    anchorBarIndex: lastAnchor.barIndex,
    anchorPrice: priceAt(lastAnchor.barIndex),
    observedAt,
    projectedBarIndex: bars.length - 1,
    projectedAt: bars.at(-1).startAt,
    projectedPrice,
    rootMeanSquareError,
    maxAbsoluteError: Math.max(...residuals.map(Math.abs)),
  };
};

const fitTrendline = (sample, bars) =>
  sample ? fitBoundary(sample, sample.slopePerBar, bars) : null;

const fitChannel = (lows, highs, bars) => {
  if (!lows || !highs) return null;
  const start = Math.max(lows.anchors[0].barIndex, highs.anchors[0].barIndex);
  const end = Math.min(lows.anchors.at(-1).barIndex, highs.anchors.at(-1).barIndex);
  if (start >= end) return null;
  const totalVariance = lows.indexVariance + highs.indexVariance;
  const slopePerBar =
    lows.slopePerBar * (lows.indexVariance / totalVariance) +
    highs.slopePerBar * (highs.indexVariance / totalVariance);
  const observedAt = Math.max(lows.observedAt, highs.observedAt);
  const support = fitBoundary(lows, slopePerBar, bars, observedAt);
  const resistance = fitBoundary(highs, slopePerBar, bars, observedAt);
  if (!support || !resistance) return null;
  const width = resistance.projectedPrice - support.projectedPrice;
  const residual = Math.max(support.maxAbsoluteError, resistance.maxAbsoluteError);
  if (!Number.isFinite(width) || width <= 0 || residual > width * maxChannelResidualFraction)
    return null;
  return {
    slopePerBar,
    width,
    observedAt,
    support,
    resistance,
  };
};

const findStructureBreaks = (bars, confirmations, seriesId) => {
  const breaks = [];
  const frozenLevels = { high: null, low: null };
  const frozenLabels = { high: null, low: null };
  const brokenPivotIds = new Set();
  const facts = [];
  let nextFact = 0;
  let lastBreakDirection = null;

  for (const [index, bar] of bars.entries()) {
    // A pivot proved after this source close, or first learned in the same receipt batch,
    // cannot explain a real-time crossing. Older eligible references remain in effect.
    while (
      nextFact < facts.length &&
      facts[nextFact].observedAt < bar.availableAt &&
      facts[nextFact].observedAt <= bar.endAt
    ) {
      const fact = facts[nextFact++];
      if (fact.pivot) {
        frozenLevels[fact.pivot.kind] = fact.pivot;
        frozenLabels[fact.pivot.kind] = fact.label;
      } else {
        lastBreakDirection = fact.direction;
      }
    }

    for (const kind of pivotKinds) {
      const level = frozenLevels[kind];
      if (!level || brokenPivotIds.has(level.id)) continue;
      if (!isMoreExtreme(kind, bar.close, level.price)) continue;
      if (isMoreExtreme(kind, bars[index - 1].close, level.price)) continue;
      const direction = kind === 'high' ? 'bullish' : 'bearish';
      const previousDirection = lastBreakDirection ?? getSequenceDirection(frozenLabels);
      const structureBreak = {
        id: seriesId + ':break:' + direction + ':' + bar.startAt,
        kind:
          previousDirection !== 'neutral' && previousDirection !== direction
            ? 'change-of-character'
            : 'break-of-structure',
        direction,
        previousDirection,
        pivotId: level.id,
        level: level.price,
        levelConfirmedAt: level.confirmedAt,
        barIndex: index,
        barStartAt: bar.startAt,
        barEndAt: bar.endAt,
        observedAt: bar.availableAt,
        elapsedBars: index - level.barIndex,
        close: bar.close,
      };
      breaks.push(structureBreak);
      facts.push({ direction, observedAt: bar.availableAt });
      brokenPivotIds.add(level.id);
    }

    for (const confirmation of confirmations.get(index) ?? []) {
      facts.push({ ...confirmation, observedAt: bar.availableAt });
    }
  }
  return breaks;
};

/** Analyze one vetted contiguous run of Phase 1 bars in source order. Pivot geometry uses
 * its local evidence clock. Stateful breaks use the effective availability of the prefix.
 * OHLC locates an extremum within its bar only.
 */
export const analyzeStructureSwings = (bars) => {
  const pivots = [];
  const sequences = [];
  const confirmed = { high: [], low: [] };
  const confirmations = new Map();
  const seriesId = bars.length ? getSeriesId(bars[0]) : null;
  for (let index = pivotWingBars; index < bars.length; index += 1) {
    const leftWing = bars.slice(index - pivotWingBars, index);
    const rightWing = bars.slice(index + 1, index + 1 + pivotWingBars);
    for (const kind of pivotKinds) {
      const pivot = getPivot(seriesId, kind, index, bars[index], leftWing, rightWing);
      if (!pivot) continue;
      pivots.push(pivot);
      if (pivot.status !== 'confirmed') continue;
      const previous = confirmed[kind].at(-1);
      const sequence = previous ? comparePivots(previous, pivot) : null;
      if (sequence) sequences.push(sequence);
      confirmed[kind].push(pivot);
      if (!confirmations.has(pivot.confirmedBarIndex))
        confirmations.set(pivot.confirmedBarIndex, []);
      confirmations.get(pivot.confirmedBarIndex).push({ pivot, label: sequence?.label ?? null });
    }
  }
  const lows = getLineSample(confirmed.low);
  const highs = getLineSample(confirmed.high);
  return {
    pivots,
    sequences,
    breaks: findStructureBreaks(bars, confirmations, seriesId),
    trendlines: { support: fitTrendline(lows, bars), resistance: fitTrendline(highs, bars) },
    channel: fitChannel(lows, highs, bars),
  };
};
