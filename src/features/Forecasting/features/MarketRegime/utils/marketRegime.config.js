// Exploratory defaults. These describe context, never calibrated odds of settlement.
export const MARKET_REGIME_DEFAULTS = Object.freeze({
  historyMinutes: 780,
  structurePeriod: 30,
  changePeriod: 5,
  trendEntry: 0.64,
  trendExit: 0.48,
  noiseEntry: 0.63,
  noiseExit: 0.51,
  entryBars: 3,
  exitBars: 2,
  erLow: 0.2,
  erHigh: 0.5,
  chopLow: 40,
  chopHigh: 60,
  adxLow: 16,
  adxHigh: 29,
  levelToleranceAtr: 0.35,
  lowPercentile: 0.15,
  elevatedPercentile: 0.8,
  extremePercentile: 0.96,
  volatilityHysteresis: 0.06,
  volatilityBars: 2,
  suddenExpansion: 1.45,
  pressureAgeMs: 15_000,
  liquidationBtc: 5,
  futuresImbalance: 0.55,
  spotImbalance: 0.65,
  depthImbalance: 0.55,
  weightScale: 1,
  selectionMargin: 0.08,
  contextWeight: 0.05,
  pressureWeight: 0.65,
  persistenceAdjustment: 0.1,
  supertrendMinimumBars: 5,
  unconfirmedPenalty: 0.35,
  smallMovePenalty: 0.4,
  bandwidthExpansion: 1.2,
  minimumReversalRate: 0.2,
  exhaustionAdxDrop: 3,
  exhaustionEfficiencyDrop: 0.15,
  // The five columns cover existing evidence families. A family is used once per projection.
  weights: {
    trending: {
      continuation: 1.35,
      momentum: 1.25,
      reversal: 0.62,
      rejection: 0.82,
      breakout: 1.15,
    },
    ranging: { continuation: 0.75, momentum: 0.8, reversal: 1.3, rejection: 1.45, breakout: 0.6 },
    choppy: { continuation: 0.48, momentum: 0.4, reversal: 0.55, rejection: 0.7, breakout: 0.42 },
    transitional: {
      continuation: 0.95,
      momentum: 0.9,
      reversal: 0.95,
      rejection: 1,
      breakout: 0.85,
    },
    crisis: { continuation: 0.36, momentum: 0.42, reversal: 0.26, rejection: 0.35, breakout: 0.3 },
  },
});

export const getRegimeConfig = (overrides = {}) => {
  const config = { ...MARKET_REGIME_DEFAULTS, ...overrides };
  for (const key of [
    'historyMinutes',
    'structurePeriod',
    'changePeriod',
    'entryBars',
    'exitBars',
    'volatilityBars',
    'pressureAgeMs',
    'supertrendMinimumBars',
  ])
    if (!Number.isSafeInteger(config[key]) || config[key] < 1)
      throw new RangeError('Invalid regime period ' + key);
  if (
    config.structurePeriod < 8 ||
    config.historyMinutes > 10000 ||
    config.changePeriod >= config.historyMinutes
  )
    throw new RangeError('Invalid regime history');
  for (const key of Object.keys(MARKET_REGIME_DEFAULTS))
    if (key !== 'weights' && !(Number.isFinite(config[key]) && config[key] >= 0))
      throw new RangeError('Invalid regime parameter ' + key);
  for (const key of [
    'contextWeight',
    'pressureWeight',
    'persistenceAdjustment',
    'unconfirmedPenalty',
    'smallMovePenalty',
    'minimumReversalRate',
    'futuresImbalance',
    'spotImbalance',
    'depthImbalance',
    'volatilityHysteresis',
  ])
    if (config[key] > 1) throw new RangeError('Invalid regime fraction ' + key);
  for (const [low, high, max] of [
    ['erLow', 'erHigh', 1],
    ['adxLow', 'adxHigh', 100],
    ['chopLow', 'chopHigh', 100],
    ['trendExit', 'trendEntry', 1],
    ['noiseExit', 'noiseEntry', 1],
    ['lowPercentile', 'elevatedPercentile', 1],
    ['elevatedPercentile', 'extremePercentile', 1],
  ])
    if (config[low] >= config[high] || config[high] > max)
      throw new RangeError('Invalid regime thresholds ' + low);
  config.weights = Object.fromEntries(
    Object.entries(MARKET_REGIME_DEFAULTS.weights).map(([name, defaults]) => {
      const row = { ...defaults, ...overrides.weights?.[name] };
      if (!Object.values(row).every((value) => Number.isFinite(value) && value >= 0 && value <= 4))
        throw new RangeError('Invalid regime weight');
      return [name, row];
    }),
  );
  return config;
};
