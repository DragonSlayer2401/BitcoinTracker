// @ts-check
import { getBarTrueRange } from '../structureZones.utils.js';

const measureWindow = (bars, start, count) => {
  let high = bars[start].high;
  let low = bars[start].low;
  let meanTrueRange = 0;
  for (let i = start; i < start + count; i += 1) {
    high = Math.max(high, bars[i].high);
    low = Math.min(low, bars[i].low);
    const trueRange = getBarTrueRange(bars[i], bars[i - 1]?.close);
    meanTrueRange += (trueRange - meanTrueRange) / (i - start + 1);
  }
  return { high, low, width: high - low, meanTrueRange };
};

const getContraction = (baseline, recent) => {
  const rangeRatio = recent.width / baseline.width;
  const trueRangeRatio = recent.meanTrueRange / baseline.meanTrueRange;
  const inside = recent.low >= baseline.low && recent.high <= baseline.high;
  const measurable = recent.width > 0 && [rangeRatio, trueRangeRatio].every(Number.isFinite);
  return {
    rangeRatio,
    trueRangeRatio,
    'range-compression': measurable && inside && rangeRatio <= 0.5,
    'volatility-squeeze': measurable && trueRangeRatio <= 0.6,
  };
};

const compressionTypes = ['range-compression', 'volatility-squeeze'];

// A seed is the first qualified three-bar window following a nonqualifying one.
// Freeze its six-bar comparison sample and both edges for the entire episode.
export const detectRangeCompression = (bars) => {
  const candidates = new Map();
  const last = bars.length - 1;
  for (let start = Math.max(6, bars.length - 12); start <= last - 2; start += 1) {
    const baseline = measureWindow(bars, start - 6, 6);
    const seed = measureWindow(bars, start, 3);
    const initial = getContraction(baseline, seed);
    if (!compressionTypes.some((type) => initial[type] && !candidates.has(type))) continue;
    const previous =
      start > 6 &&
      getContraction(measureWindow(bars, start - 7, 6), measureWindow(bars, start - 1, 3));
    const ageBars = last - start + 1;
    for (const type of compressionTypes) {
      if (!initial[type] || previous?.[type] || candidates.has(type)) continue;
      let current = initial;
      let intact = true;
      for (let i = start + 3; i <= last; i += 1) {
        current = getContraction(baseline, measureWindow(bars, i - 2, 3));
        if (!current[type] || bars[i].close < seed.low || bars[i].close > seed.high) {
          intact = false;
          break;
        }
      }
      if (!intact) continue;
      const contraction =
        type === 'range-compression' ? current.rangeRatio : current.trueRangeRatio;
      candidates.set(type, {
        type,
        category: 'consolidation',
        bias: 'neutral',
        anchorAt: bars[start].startAt,
        stage: ageBars === 3 ? 'emerging' : ageBars === 4 ? 'developing' : 'formed',
        geometryQuality: ((1 - contraction) * Math.min(ageBars, 5)) / 5,
        geometry: {
          ageBars,
          baselineBars: 6,
          baselineWidth: baseline.width,
          baselineAtr: baseline.meanTrueRange,
          seedWidth: seed.width,
          widthInAtr: seed.width / baseline.meanTrueRange,
          rangeRatio: current.rangeRatio,
          trueRangeRatio: current.trueRangeRatio,
          distanceToUpper: seed.high - bars[last].close,
          distanceToLower: bars[last].close - seed.low,
        },
        pivotIds: [],
        levels: { upper: seed.high, lower: seed.low },
        objectiveDistance: seed.width,
        expiryBars: 12,
        supportingEvidence: [
          type === 'range-compression' ? 'contained-range-contraction' : 'true-range-contraction',
        ],
        conflictingEvidence: [],
      });
    }
  }
  return [...candidates.values()];
};
