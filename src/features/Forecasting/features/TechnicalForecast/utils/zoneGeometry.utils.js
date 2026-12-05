import { ZONE_DETECTION as rules } from '../zoneDetection.config.js';

export const getBarTrueRange = (bar, previousClose) =>
  Math.max(bar.high, previousClose ?? bar.high) - Math.min(bar.low, previousClose ?? bar.low);

export const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
};

export const getZoneScale = (bars, index) => {
  const first = Math.max(0, index - rules.atrBars + 1);
  const ranges = [];
  let low = Infinity;
  let high = -Infinity;
  let atr = 0;
  for (let i = first; i <= index; i++) {
    const range = getBarTrueRange(bars[i], bars[i - 1]?.close);
    ranges.push(range);
    atr += (range - atr) / ranges.length;
    low = Math.min(low, bars[i].low);
    high = Math.max(high, bars[i].high);
  }
  const localRange = high - low;
  if (ranges.length < rules.minimumBars || !Number.isFinite(atr) || atr <= 0) return null;
  const localVolatility = median(ranges);
  const maximumWidth = Math.min(
    atr * rules.maximumWidthAtr,
    localRange * rules.maximumRangeFraction,
  );
  return {
    atr,
    atrBarCount: ranges.length,
    atrWindowStartAt: bars[first].startAt,
    localRange,
    localVolatility,
    maximumWidth,
  };
};

// Measure a completed swing using only the two confirming bars and their preceding wing.
// Candle bodies quantify rejection; the wick tip is the price marker.
export const measureZonePivot = (pivot, bars, index, scale) => {
  if (!scale) return null;
  if (pivot.geometryAnchors) return pivot;
  const origin = index - 2;
  if (origin < 2 || bars[origin].startAt !== pivot.pivotAt) return null;
  const bar = bars[origin];
  const high = pivot.kind === 'high';
  const distance = (price) => (high ? pivot.price - price : price - pivot.price);
  const approach = Math.max(...bars.slice(origin - 2, origin).map((row) => distance(row.close)));
  const reaction = Math.max(...bars.slice(origin + 1, index + 1).map((row) => distance(row.close)));
  const rejection = distance(bar.close);
  const wick = distance(high ? Math.max(bar.open, bar.close) : Math.min(bar.open, bar.close));
  if (Math.min(approach, reaction) < rules.minimumPivotReactionAtr * scale.atr) return null;
  return { ...pivot, reactionAtr: reaction / scale.atr, rejectionAtr: rejection / scale.atr, wick };
};

// Every included pivot fits inside both hard caps. A remote pivot starts its own
// cluster; it cannot broaden a previous cluster by chaining nearest neighbors.
export const fitZoneGeometry = (points, scale) => {
  const prices = points.map((point) => point.price);
  const center = median(prices);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const spread = max - min;
  const padding = Math.min(
    scale.maximumWidth / 4,
    Math.max(
      scale.localVolatility * 0.09,
      Math.min(scale.atr * 0.14, median(points.map((point) => point.wick)) * 0.2),
    ),
  );
  if (spread + 2 * padding > scale.maximumWidth) return null;
  const lower = min - padding;
  const upper = max + padding;
  if (!(lower > 0 && upper > lower && Number.isFinite(upper))) return null;
  return { center, lower, upper };
};

export const getPivotPoints = (pivot) =>
  (pivot.geometryAnchors ?? [{ ...pivot, time: pivot.pivotAt }]).map((point) => ({
    time: point.time,
    price: point.price,
    wick: point.wick,
    reactionAtr: point.reactionAtr,
    rejectionAtr: point.rejectionAtr,
  }));
