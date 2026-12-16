// Durations count completed one-minute bars. These are research defaults.
export const REGIME_INDICATOR_DEFAULTS = Object.freeze({
  erFastPeriod: 8,
  erSlowPeriod: 30,
  chopPeriod: 14,
  atrPeriod: 14,
  adxPeriod: 14,
  bandwidthPeriod: 20,
  percentilePeriod: 180,
  returnWindows: Object.freeze([60, 180]),
  returnLags: Object.freeze([1, 2, 5, 15]),
  minimumPairs: 45,
  minimumCorrelation: 0.15,
  significanceAlpha: 0.05,
});

export const SUPERTREND_PERIOD = 300;
export const SUPERTREND_MULTIPLIER = 2;
// One prior close, one full ATR seed and one further period of band updates.
export const SUPERTREND_WARMUP_BARS = 1 + 2 * SUPERTREND_PERIOD;
