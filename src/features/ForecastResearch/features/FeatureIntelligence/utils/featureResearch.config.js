import { MARKET_REGIME_DEFAULTS } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.config';

export const ABLATIONS = Object.freeze({
  momentum: 'Momentum',
  patterns: 'Chart patterns',
  structure: 'Market structure',
  regime: 'Market regime',
  lifecycle: 'Trend lifecycle',
  deterioration: 'Structural deterioration',
  timeframes: 'Multiple timeframes',
  analogs: 'Historical analogs',
  scenarios: 'Scenario hypotheses',
  pressure: 'Market pressure',
  projections: 'V2 technical projections',
  ema: 'EMA movement',
  recentPrice: 'Recent price movement',
  volume: 'Volume',
  raw: 'Raw market baseline',
});

// Only these pairs enter the interaction study. Compare each product with
// its own two constituent terms, retaining exactly the same observations.
export const INTERACTIONS = Object.freeze([
  ['Structure × acceleration', 'structure_direction', 'momentum_acceleration'],
  ['Structure × exhaustion', 'structure_direction', 'context_trendExhausted'],
  ['Structure × recovery speed', 'structure_direction', 'opposingVelocity'],
  ['Resistance distance × compression', 'structure_resistance', 'frameCompression'],
  ['Resistance distance × rejection', 'structure_resistance', 'context_resistanceRejection'],
  ['Support distance × pressure response', 'structure_support', 'spotResponse'],
  ['Break strength × volume', 'structure_breakoutStrength', 'volume_relativeVolume5To30'],
  ['Break direction × weak volume', 'structure_break', 'conflict_weakVolume'],
  ['Momentum divergence × maturity', 'momentum_divergence', 'context_trendMature'],
  ['Spot pressure × price response', 'pressure_spot', 'spotResponse'],
  [
    'Frame opposition × weakening momentum',
    'context_opposingFrames',
    'context_momentumDeterioration',
  ],
]);

const aggressive = MARKET_REGIME_DEFAULTS.spotImbalance;

// The optional final field is descriptive post-issue evidence. Only the
// finite inputs to the predicate can become predictors.
export const CONDITIONS = Object.freeze([
  ['Higher high and higher low', ['structure_high', 'structure_low'], (h, l) => h > 0 && l > 0],
  ['Lower high and lower low', ['structure_high', 'structure_low'], (h, l) => h < 0 && l < 0],
  [
    'Mature bullish trend',
    ['context_trendDirection', 'context_trendMature'],
    (d, m) => d > 0 && m === 1,
    'reversal',
  ],
  [
    'Mature bearish trend',
    ['context_trendDirection', 'context_trendMature'],
    (d, m) => d < 0 && m === 1,
    'reversal',
  ],
  [
    'Cross-frame volatility compression',
    ['frameCompression'],
    (width) => width <= 2 / 3,
    'breakoutSuccess',
  ],
  [
    'Short-frame upside breach within one parent ATR of resistance',
    ['context_upperBreachDistance'],
    (distance) => Math.abs(distance) <= 1,
    'breakoutFailure',
  ],
  ['Increasing impulse', ['context_impulseRatio'], (ratio) => ratio > 1, 'continuation'],
  ['Decreasing impulse', ['context_impulseRatio'], (ratio) => ratio < 1, 'reversal'],
  ['Bullish RSI divergence', ['context_rsiBullishDivergence'], (flag) => flag === 1],
  ['Bearish RSI divergence', ['context_rsiBearishDivergence'], (flag) => flag === 1],
  ['Conflicting timeframes', ['context_opposingFrames'], (flag) => flag === 1],
  ['Support rejection', ['context_supportRejection'], (flag) => flag === 1],
  ['Resistance rejection', ['context_resistanceRejection'], (flag) => flag === 1],
  ['Aggressive spot buying', ['pressure_spot'], (spot) => spot >= aggressive],
  ['Aggressive spot selling', ['pressure_spot'], (spot) => spot <= -aggressive],
  ['Aggressive buying with weak response', ['context_buyAbsorption'], (flag) => flag === 1],
  ['Aggressive selling with weak response', ['context_sellAbsorption'], (flag) => flag === 1],
]);
