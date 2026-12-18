// @ts-check
import { createIndicatorState } from '../../../../../utils/priceIndicators.utils.js';
import { getBarTrueRange } from './zoneGeometry.utils.js';

// Units, minimum consecutive bars, and (where meaningful) the reference level for crossings.
export const indicatorDefinitions = {
  rsi: ['index_points', 15, 50],
  ema9: ['quote_per_BTC', 9],
  ema21: ['quote_per_BTC', 21],
  emaSpread: ['quote_per_BTC', 21, 0],
  macd: ['quote_per_BTC', 26, 0],
  signal: ['quote_per_BTC', 34, 0],
  histogram: ['quote_per_BTC', 34, 0],
  awesomeOscillator: ['quote_per_BTC', 34, 0],
  kst: ['weighted_percentage_points', 45, 0],
  kstSignal: ['weighted_percentage_points', 53, 0],
  kstSpread: ['weighted_percentage_points', 53, 0],
  atr: ['quote_per_BTC', 15],
  plusDi: ['index_points', 15],
  minusDi: ['index_points', 15],
  diSpread: ['index_points', 15, 0],
  adx: ['index_points', 28],
  bollingerBandwidth: ['fraction_of_midband', 20],
  realizedVolatility5: ['log_return_per_bar', 6],
  realizedVolatility30: ['log_return_per_bar', 31],
  relativeVolume5To30: ['ratio', 30],
  relativeVolume5To120: ['ratio', 61],
  obv: ['BTC', 1],
};

const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);
const difference = (a, b) =>
  Number.isFinite(a) && Number.isFinite(b) ? finiteOrNull(a - b) : null;
const direction = (value) =>
  value === null ? null : value > 0 ? 'bullish' : value < 0 ? 'bearish' : 'neutral';

// Online means avoid accumulating a price or volume sum before division.
const mean = (points, field, period) => {
  const start = points.length - period;
  if (start < 0) return null;
  let average = 0;
  for (let i = start; i < points.length; i++) {
    const value = points[i][field];
    if (!Number.isFinite(value)) return null;
    average += (value - average) / (i - start + 1);
  }
  return finiteOrNull(average);
};

const standardDeviation = (points, field, period, center) => {
  if (center === null) return null;
  const deviations = points
    .slice(-period)
    .map((point) => (point[field] - center) / Math.sqrt(period));
  return finiteOrNull(Math.hypot(...deviations));
};

export const getBollingerBandwidth = (points, period = 20) => {
  const midband = mean(points, 'close', period);
  const sigma = standardDeviation(points, 'close', period, midband);
  return midband > 0 && sigma !== null ? finiteOrNull(4 * (sigma / midband)) : null;
};

// Seed with the arithmetic mean, then apply Wilder's recursive smoothing.
export const createWilderAverage = (period = 14) => {
  let count = 0;
  let value = 0;
  return (observation) => {
    count++;
    value += (observation - value) / Math.min(period, count);
    return count >= period ? value : null;
  };
};

export const createDirectionalMovement = (period = 14) => {
  const range = createWilderAverage(period);
  const upward = createWilderAverage(period);
  const downward = createWilderAverage(period);
  const strength = createWilderAverage(period);
  return (bar, before) => {
    if (!before) return {};
    const up = bar.high - before.high;
    const down = before.low - bar.low;
    const atr = range(getBarTrueRange(bar, before.close));
    const positive = upward(up > down && up > 0 ? up : 0);
    const negative = downward(down > up && down > 0 ? down : 0);
    if (atr === null) return { atr };
    const plusDi = atr === 0 ? 0 : 100 * (positive / atr);
    const minusDi = atr === 0 ? 0 : 100 * (negative / atr);
    const diSpread = plusDi - minusDi;
    const sum = plusDi + minusDi;
    const adx = strength(sum === 0 ? 0 : 100 * (Math.abs(diSpread) / sum));
    return { atr, plusDi, minusDi, diSpread, adx };
  };
};

const addOscillators = (points, bars, index) => {
  const point = points[index];
  point.awesomeOscillator = difference(mean(points, 'midpoint', 5), mean(points, 'midpoint', 34));
  const periods = [10, 15, 20, 30];
  let weighted = 0;
  for (const [i, period] of periods.entries()) {
    const prior = bars[index - period];
    const field = 'roc' + period;
    point[field] = prior ? 100 * ((point.close - prior.close) / prior.close) : null;
    const smoothed = mean(points, field, i === 3 ? 15 : 10);
    if (smoothed === null) weighted = null;
    else if (weighted !== null) weighted += (i + 1) * smoothed;
  }
  point.kst = finiteOrNull(weighted);
  point.kstSignal = mean(points, 'kst', 9);
  point.kstSpread = difference(point.kst, point.kstSignal);
};

const addVolume = (points, point, prior, volumeBars) => {
  if (point.volume === null) return;
  if (!prior || prior.volume === null) point.obv = 0;
  else if (prior.obv !== null)
    point.obv = finiteOrNull(prior.obv + Math.sign(point.close - prior.close) * point.volume);
  const recent = mean(points, 'volume', 5);
  const long = Math.min(120, volumeBars);
  for (const [name, period, minimum] of [
    ['relativeVolume5To30', 30, 30],
    ['relativeVolume5To120', long, 61],
  ]) {
    if (volumeBars < minimum) continue;
    const baseline = mean(points, 'volume', period);
    if (baseline > 0) point[name] = finiteOrNull(recent / baseline);
    else point[name + 'Reason'] = 'zero_volume_baseline';
  }
};

const buildPoints = (bars) => {
  const closeIndicators = createIndicatorState();
  const directionalMovement = createDirectionalMovement();
  const points = [];
  let volumeBars = 0;
  for (const [index, bar] of bars.entries()) {
    const { close } = bar;
    const before = bars[index - 1];
    const previous = points.at(-1);
    const fast = closeIndicators.fast(close);
    const slow = closeIndicators.slow(close);
    const macd = difference(fast, slow);
    const signal = macd === null ? null : closeIndicators.signal(macd);
    const ema9 = closeIndicators.ema9(close);
    const ema21 = closeIndicators.ema21(close);
    const point = {
      close,
      ema9,
      ema21,
      emaSpread: difference(ema9, ema21),
      rsi: closeIndicators.rsi(close),
      macd,
      signal,
      histogram: difference(macd, signal),
      midpoint: bar.high / 2 + bar.low / 2,
      logReturn: before ? Math.log(close) - Math.log(before.close) : null,
      volume: bar.volume,
      obv: null,
      bollingerBandwidth: null,
      ...directionalMovement(bar, before),
      volumeBars: 0,
    };
    points.push(point);
    addOscillators(points, bars, index);
    point.bollingerBandwidth = getBollingerBandwidth(points);
    for (const period of [5, 30]) {
      point['realizedVolatility' + period] = standardDeviation(
        points,
        'logReturn',
        period,
        mean(points, 'logReturn', period),
      );
    }
    volumeBars = bar.volume === null ? 0 : volumeBars + 1;
    point.volumeBars = volumeBars;
    addVolume(points, point, previous, volumeBars);
  }
  return points;
};

const isVolumeField = (name) => name === 'obv' || name.startsWith('relativeVolume');

const describeFeature = (points, name, frame) => {
  const [unit, warmupBars, reference] = indicatorDefinitions[name];
  const current = points.at(-1);
  const value = finiteOrNull(current?.[name]);
  const volume = isVolumeField(name);
  const sampleBars = volume ? (current?.volumeBars ?? 0) : points.length;
  const reason =
    value !== null
      ? null
      : (frame.reason ??
        (volume && current?.volume === null ? 'missing_btc_volume' : null) ??
        current?.[name + 'Reason'] ??
        (sampleBars < warmupBars ? 'insufficient_history' : 'non_finite_indicator'));
  const previous = finiteOrNull(points.at(-2)?.[name]);
  const change = difference(value, previous);
  const previousChange = difference(previous, points.at(-3)?.[name]);
  const acceleration = difference(change, previousChange);
  let persistence = change === null ? null : 0;
  if (change !== null && change !== 0) {
    for (let i = points.length - 1; i > 0; i--) {
      const delta = difference(points[i][name], points[i - 1][name]);
      if (delta === null || Math.sign(delta) !== Math.sign(change)) break;
      persistence += Math.sign(change);
    }
  }
  let referenceCount = 0;
  let below = 0;
  let tied = 0;
  // Strictly prior consecutive observations. The current reading never ranks itself.
  if (value !== null) {
    for (let i = points.length - 2; i >= Math.max(0, points.length - 61); i--) {
      const prior = points[i][name];
      if (!Number.isFinite(prior)) break;
      referenceCount++;
      if (prior < value) below++;
      else if (prior === value) tied++;
    }
  }
  const crossover =
    reference === undefined || value === null || previous === null
      ? null
      : previous <= reference && value > reference
        ? 'bullish'
        : previous >= reference && value < reference
          ? 'bearish'
          : 'none';
  return {
    value,
    unit,
    warmupBars,
    sampleBars,
    reason,
    change,
    acceleration,
    persistence,
    crossover,
    percentile: referenceCount >= 20 ? (below + tied / 2) / referenceCount : null,
    referenceCount,
  };
};

// Compare RSI on the pivot bars. A delayed bar earlier in the RSI recursion can
// become available later than either local two-wing price confirmation.
const compareRsiPivots = (frame, bars, points) => {
  const divergences = [];
  const divergenceComparisons = {};
  const pivots = frame.swings?.pivots ?? [];
  for (const kind of ['low', 'high']) {
    const [previous, latest] = pivots
      .filter((pivot) => pivot.kind === kind && pivot.status === 'confirmed')
      .slice(-2);
    if (!latest) {
      divergenceComparisons[kind] = {
        available: false,
        reason: frame.reason ?? 'insufficient_confirmed_pivots',
      };
      continue;
    }
    const previousRsi = points[previous.barIndex].rsi;
    const rsi = points[latest.barIndex].rsi;
    const rsiMove = difference(rsi, previousRsi);
    const priceMove = latest.price - previous.price;
    const comparison = {
      previousPivotId: previous.id,
      pivotId: latest.id,
      previousPivotAt: previous.pivotAt,
      pivotAt: latest.pivotAt,
      previousConfirmedAt: previous.confirmedAt,
      confirmedAt: latest.confirmedAt,
      previousPrice: previous.price,
      price: latest.price,
      previousRsi,
      rsi,
      availableAt: Math.max(
        previous.confirmedAt,
        latest.confirmedAt,
        bars[latest.barIndex].availableAt,
      ),
      barsSinceConfirmation: bars.length - 1 - latest.confirmedBarIndex,
    };
    if (rsiMove === null) {
      divergenceComparisons[kind] = {
        ...comparison,
        available: false,
        reason: 'missing_pivot_rsi',
      };
      continue;
    }
    const diverged = Math.sign(rsiMove) * Math.sign(priceMove) === -1;
    const regular = kind === 'low' ? priceMove < 0 : priceMove > 0;
    const type = diverged ? (regular ? 'regular' : 'hidden') : 'none';
    divergenceComparisons[kind] = { ...comparison, available: true, reason: null, type };
    if (diverged)
      divergences.push({
        ...comparison,
        type,
        direction: kind === 'low' ? 'bullish' : 'bearish',
        kind,
      });
  }
  return { divergenceComparisons, divergences };
};

/** Analyze one vetted, contiguous, receipt-vintage frame from prepareStructureFrames. */
export const analyzeTechnicalIndicators = ({ frame, bars }) => {
  const points = buildPoints(bars);
  const features = Object.fromEntries(
    Object.keys(indicatorDefinitions).map((name) => [name, describeFeature(points, name, frame)]),
  );
  const histogram = features.histogram;
  const histChange = histogram.change;
  const previousHistogram = points.at(-2)?.histogram;
  // Fading magnitude while still on the same side of the signal line.
  const exhaustion =
    histogram.value === null || histChange === null
      ? null
      : previousHistogram > 0 && histogram.value > 0 && histChange < 0
        ? 'bullish-momentum-fading'
        : previousHistogram < 0 && histogram.value < 0 && histChange > 0
          ? 'bearish-momentum-fading'
          : 'none';
  return {
    schemaVersion: 'technical-indicators-v1',
    sourceId: frame.sourceId,
    instrument: frame.instrument,
    currency: frame.currency,
    construction: frame.construction,
    recordingId: frame.recordingId,
    connectionId: frame.connectionId,
    intervalSeconds: frame.intervalSeconds,
    barEndAt: frame.endAt,
    availableAt: frame.availableAt,
    historyStartAt: frame.startAt,
    volumeAnchorAt: points.at(-1)?.volumeBars ? bars.at(-points.at(-1).volumeBars).startAt : null,
    maxInputEventAt: frame.maxInputEventAt,
    inputEventTimeReason: frame.inputEventTimeReason,
    barCount: bars.length,
    features,
    ...compareRsiPivots(frame, bars, points),
    momentum: {
      emaDirection: direction(features.emaSpread.value),
      macdDirection: direction(histogram.value),
      histogramChangeDirection: direction(histChange),
      histogramExhaustion: exhaustion,
      dmiDirection: direction(features.diSpread.value),
    },
  };
};
