// Prespecified alternatives for the expanding training window. Removing an
// indicator is diagnostic only and cannot win the model selection step.
export const REGIME_TRIALS = {
  standard: {},
  shorter: {
    indicators: {
      erFastPeriod: 5,
      erSlowPeriod: 20,
      chopPeriod: 10,
      atrPeriod: 10,
      adxPeriod: 10,
      bandwidthPeriod: 15,
      percentilePeriod: 120,
      returnWindows: [60, 120],
    },
  },
  longer: {
    indicators: {
      erFastPeriod: 12,
      erSlowPeriod: 45,
      chopPeriod: 21,
      atrPeriod: 21,
      adxPeriod: 21,
      bandwidthPeriod: 30,
      percentilePeriod: 240,
      returnWindows: [90, 240],
    },
  },
  stricter: { trendEntry: 0.72, trendExit: 0.52, noiseEntry: 0.7, noiseExit: 0.55 },
  quicker: { entryBars: 2, exitBars: 1, changePeriod: 3 },
  slower: { entryBars: 5, exitBars: 3, changePeriod: 8 },
  lighter: { weightScale: 0.5 },
  stronger: { weightScale: 1.5 },
};

export const REGIME_ABLATIONS = [
  'er',
  'chop',
  'atr',
  'adx',
  'bandwidth',
  'supertrend',
  'autocorrelation',
];
export const REGIME_FOLD_SIZE = 96;
