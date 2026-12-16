import {
  createDirectionalMovement,
  createWilderAverage,
  getBollingerBandwidth,
} from '../../TechnicalForecast/utils/technicalIndicators.utils.js';
import { getBarTrueRange } from '../../TechnicalForecast/utils/zoneGeometry.utils.js';
import {
  REGIME_INDICATOR_DEFAULTS,
  SUPERTREND_MULTIPLIER,
  SUPERTREND_PERIOD,
  SUPERTREND_WARMUP_BARS,
} from './regimeIndicators.config.js';
import { createReturnAutocorrelation } from './returnAutocorrelation.utils.js';

const isPeriod = (value) => Number.isSafeInteger(value) && value > 0;
const isPeriodList = (values) =>
  Array.isArray(values) &&
  values.length > 0 &&
  values.every(isPeriod) &&
  new Set(values).size === values.length;

const getSettings = (options) => {
  const rules = { ...REGIME_INDICATOR_DEFAULTS, ...options };
  if (
    ![
      rules.erFastPeriod,
      rules.erSlowPeriod,
      rules.chopPeriod,
      rules.atrPeriod,
      rules.adxPeriod,
      rules.bandwidthPeriod,
      rules.percentilePeriod,
      rules.minimumPairs,
    ].every(isPeriod) ||
    rules.erSlowPeriod <= rules.erFastPeriod ||
    rules.chopPeriod < 2 ||
    rules.bandwidthPeriod < 2 ||
    rules.minimumPairs < 4 ||
    !isPeriodList(rules.returnWindows) ||
    !isPeriodList(rules.returnLags) ||
    Math.min(...rules.returnWindows) - Math.max(...rules.returnLags) < 4 ||
    !Number.isFinite(rules.minimumCorrelation) ||
    rules.minimumCorrelation < 0 ||
    rules.minimumCorrelation > 1 ||
    !Number.isFinite(rules.significanceAlpha) ||
    rules.significanceAlpha <= 0 ||
    rules.significanceAlpha >= 1
  )
    throw new RangeError('Invalid market regime indicator settings.');
  return rules;
};

const getEfficiency = (bars, period) => {
  const start = bars.length - period - 1;
  if (start < 0) return null;
  let travel = 0;
  for (let i = start + 1; i < bars.length; i++)
    travel += Math.abs(bars[i].close - bars[i - 1].close);
  if (!Number.isFinite(travel)) return null;
  if (!travel) return 0;
  return Math.min(1, Math.abs(bars.at(-1).close - bars[start].close) / travel);
};

const getChoppiness = (bars, period) => {
  if (bars.length <= period) return null;
  let low = Infinity;
  let high = -Infinity;
  let travel = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    low = Math.min(low, bars[i].low);
    high = Math.max(high, bars[i].high);
    travel += getBarTrueRange(bars[i], bars[i - 1].close);
  }
  if (high === low || !Number.isFinite(travel)) return null;
  // An initial gap from outside the high/low window can exceed the usual bound.
  const chop = (100 * Math.log(travel / (high - low))) / Math.log(period);
  return Math.max(0, Math.min(100, chop));
};

// A reading ranks against the preceding distribution, never itself.
const createPercentile = (period) => {
  const prior = [];
  return (value) => {
    if (!Number.isFinite(value)) {
      prior.length = 0;
      return null;
    }
    let rank = null;
    if (prior.length === period) {
      let below = 0;
      for (const previous of prior) below += previous < value ? 1 : previous === value ? 0.5 : 0;
      rank = below / period;
      prior.shift();
    }
    prior.push(value);
    return rank;
  };
};

const createSupertrend = () => {
  const average = createWilderAverage(SUPERTREND_PERIOD);
  const warming = { supertrend: null, supertrendSide: null, supertrendBars: null };
  let upper = Infinity;
  let lower = -Infinity;
  let side = 'bearish';
  let duration = 0;
  let count = 0;
  return (bar, previous, range) => {
    count++;
    if (!previous) return warming;
    const atr = average(range);
    if (atr === null) return warming;
    const center = bar.high / 2 + bar.low / 2;
    const offset = SUPERTREND_MULTIPLIER * atr;
    if (previous.close > upper || center + offset < upper) upper = center + offset;
    if (previous.close < lower || center - offset > lower) lower = center - offset;
    const prior = side;
    if (side === 'bearish' && bar.close > upper) side = 'bullish';
    else if (side === 'bullish' && bar.close < lower) side = 'bearish';
    duration = side === prior ? duration + 1 : 1;
    const level = side === 'bullish' ? lower : upper;
    if (count < SUPERTREND_WARMUP_BARS || !atr || !Number.isFinite(level) || level <= 0)
      return warming;
    return { supertrend: level, supertrendSide: side, supertrendBars: duration };
  };
};

/** Consume one vetted, consecutive, completed minute at a time. The caller
 * starts a new stream on a gap, disputed bar or change of series. */
export const createRegimeIndicators = (options = {}) => {
  const rules = getSettings(options);
  const bars = [];
  const history = Math.max(rules.erSlowPeriod + 1, rules.chopPeriod + 1, rules.bandwidthPeriod);
  const movement = createDirectionalMovement(rules.adxPeriod);
  const separateAtr =
    rules.atrPeriod === rules.adxPeriod ? null : createWilderAverage(rules.atrPeriod);
  const rankAtr = createPercentile(rules.percentilePeriod);
  const rankBandwidth = createPercentile(rules.percentilePeriod);
  const supertrend = createSupertrend();
  const returns = createReturnAutocorrelation(rules);

  return (bar) => {
    const previous = bars.at(-1);
    bars.push(bar);
    if (bars.length > history) bars.shift();
    const range = getBarTrueRange(bar, previous?.close);
    const direction = movement(bar, previous);
    const atr = separateAtr && previous ? separateAtr(range) : (direction.atr ?? null);
    const ratio = atr === null ? null : atr / bar.close;
    const normalizedAtr = Number.isFinite(ratio) ? ratio : null;
    const bandwidth = getBollingerBandwidth(bars, rules.bandwidthPeriod);
    return {
      erFast: getEfficiency(bars, rules.erFastPeriod),
      erSlow: getEfficiency(bars, rules.erSlowPeriod),
      chop: getChoppiness(bars, rules.chopPeriod),
      atr,
      normalizedAtr,
      atrPercentile: rankAtr(normalizedAtr),
      adx: direction.adx ?? null,
      plusDi: direction.plusDi ?? null,
      minusDi: direction.minusDi ?? null,
      bandwidth,
      bandwidthPercentile: rankBandwidth(bandwidth),
      ...supertrend(bar, previous, range),
      ...returns(bar.close, previous?.close),
    };
  };
};
