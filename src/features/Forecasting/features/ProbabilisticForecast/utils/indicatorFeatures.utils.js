import { analyzeTechnicalIndicators } from '../../TechnicalForecast/utils/technicalIndicators.utils';
import { candleVwap } from '../../TechnicalForecast/utils/chartConfirmation.utils';

export const indicatorFamilies = {
  trend: ['ema9', 'ema21', 'emaSpread', 'adx', 'diSpread'],
  momentum: [
    'rsi',
    'macd',
    'signal',
    'histogram',
    'awesomeOscillator',
    'kst',
    'kstSignal',
    'kstSpread',
  ],
  volatility: ['atr', 'bollingerBandwidth', 'realizedVolatility5', 'realizedVolatility30'],
  volume: ['relativeVolume5To30', 'relativeVolume5To120', 'obv'],
};
const denominator = new Set([
  'emaSpread',
  'macd',
  'signal',
  'histogram',
  'awesomeOscillator',
  'atr',
]);
const valueOf = (key, value, price) => {
  if (value === null) return null;
  if (denominator.has(key)) return value / price;
  if (key === 'ema9' || key === 'ema21') return Math.log(price / value);
  return value;
};

// Compare 60-minute initialization and longer initialization with the exact
// same close, on the exact same input vintage. The short features are controls.
export const getIndicatorFeatures = (entry, decisionAt) => {
  const { frame, bars } = entry;
  const readings = analyzeTechnicalIndicators(entry);
  const recent = bars.filter((bar) => bar.startAt >= decisionAt - 3600000);
  const control =
    recent.length === bars.length
      ? readings
      : analyzeTechnicalIndicators({
          frame: { ...frame, swings: null, startAt: recent[0]?.startAt },
          bars: recent,
        });
  const suffix = frame.intervalSeconds === 60 ? '' : '5m';
  const features = {};
  const missing = {};
  for (const [family, keys] of Object.entries(indicatorFamilies)) {
    for (const key of keys) {
      const name = family + '_' + key + suffix;
      const current = readings.features[key];
      if (current.reason) missing[key] = current.reason;
      const close = bars.at(-1)?.close;
      features[name] = valueOf(key, current.value, close);
      features['short_' + name] = valueOf(key, control.features[key].value, close);
    }
  }
  const divergence = Object.values(readings.divergenceComparisons).some((row) => row.available)
    ? Number(readings.divergences.some((row) => row.barsSinceConfirmation <= 2))
    : null;
  features['momentum_divergence' + suffix] = divergence;
  const vwap = candleVwap(bars);
  features['volume_vwap' + suffix] = vwap > 0 ? Math.log(bars.at(-1).close / vwap) : null;
  const evidence = {
    endAt: frame.endAt,
    availableAt: frame.availableAt,
    barCount: bars.length,
    missing,
    values: Object.fromEntries(
      Object.entries(readings.features).map(([key, entry]) => [key, entry.value]),
    ),
  };
  return { features, evidence };
};

const logReturn = (bars, minutes, offset = 0) =>
  bars.length > minutes + offset
    ? Math.log(bars.at(-1 - offset).close / bars.at(-1 - offset - minutes).close)
    : null;

export const getReturnFeatures = (bars) => {
  const { high, low, open, close } = bars.at(-1);
  const range = high - low;
  const short = logReturn(bars, 5);
  const prior = logReturn(bars, 5, 5);
  const recent = bars.slice(-31);
  const changes = recent.slice(1).map((bar, index) => Math.log(bar.close / recent[index].close));
  const averageDirection =
    changes.reduce((sum, change) => sum + Math.sign(change), 0) / changes.length;
  // EWMA with a 15-minute half life. Normalization prevents short records
  // implicitly carrying a zero-return history before their first observation.
  const decay = Math.pow(0.5, 1 / 15);
  const weights = changes.map((_, i) => decay ** (changes.length - 1 - i));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const mean = changes.reduce((sum, x, i) => sum + x * weights[i], 0) / total;
  const variance = changes.reduce((sum, x, i) => sum + weights[i] * (x - mean) ** 2, 0) / total;
  return {
    momentum_return1: logReturn(bars, 1),
    momentum_return5: short,
    momentum_return15: logReturn(bars, 15),
    momentum_return30: logReturn(bars, 30),
    momentum_return60: logReturn(bars, 60),
    momentum_acceleration: prior !== null ? short - prior : null,
    trend_directionalPersistence: averageDirection,
    structure_body: range > 0 ? (close - open) / range : null,
    structure_upperWick: range > 0 ? (high - Math.max(open, close)) / range : null,
    structure_lowerWick: range > 0 ? (Math.min(open, close) - low) / range : null,
    volatility_ewma: changes.length >= 2 ? Math.sqrt(variance) : null,
  };
};
