// @ts-check
export const CHART_INDICATOR_PERIODS = Object.freeze({
  ema9: 9,
  ema21: 21,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  rsi: 14,
});

/** SMA seed, then EMA = previous + (close - previous) * 2 / (period + 1). */
const createExponentialAverage = (period) => {
  let count = 0;
  let mean = 0;
  return (value) => {
    count++;
    mean += (value - mean) * (count <= period ? 1 / count : 2 / (period + 1));
    return count >= period ? mean : null;
  };
};

/** Wilder's initial 14-change averages, followed by smoothing with a 1/14 weight. */
const createRelativeStrengthIndex = (period) => {
  let previous = null;
  let changes = 0;
  let gain = 0;
  let loss = 0;
  return (close) => {
    if (previous === null) {
      previous = close;
      return null;
    }
    const change = close - previous;
    previous = close;
    changes++;
    const weight = changes <= period ? 1 / changes : 1 / period;
    gain += (Math.max(change, 0) - gain) * weight;
    loss += (Math.max(-change, 0) - loss) * weight;
    if (changes < period) return null;
    if (gain === 0 && loss === 0) return 50;
    if (loss === 0) return 100;
    if (gain === 0) return 0;
    return 100 - 100 / (1 + gain / loss);
  };
};

export const createIndicatorState = () => {
  return {
    ema9: createExponentialAverage(CHART_INDICATOR_PERIODS.ema9),
    ema21: createExponentialAverage(CHART_INDICATOR_PERIODS.ema21),
    fast: createExponentialAverage(CHART_INDICATOR_PERIODS.macdFast),
    slow: createExponentialAverage(CHART_INDICATOR_PERIODS.macdSlow),
    signal: createExponentialAverage(CHART_INDICATOR_PERIODS.macdSignal),
    rsi: createRelativeStrengthIndex(CHART_INDICATOR_PERIODS.rsi),
  };
};
