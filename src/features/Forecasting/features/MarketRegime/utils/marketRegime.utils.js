import {
  isMarketTime,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { getCoinbaseChartData } from '@/features/MarketData/features/PriceChart/utils/coinbaseChart.utils';
import { getOpeningFeedsAtCutoff } from '../../RoundForecast/utils/openingPriceFeeds.utils';
import { getRegimeConfig } from './marketRegime.config';
import { REGIME_INDICATOR_DEFAULTS } from './regimeIndicators.config';
import { createRegimeIndicators } from './regimeIndicators.utils';
import { classifyRegime } from './regimeClassification.utils';
import { weightRegimeEvidence } from './regimeEvidence.utils';

const minute = 60_000;
const source = 'coinbase-btc-usd';
const fields = ['open', 'high', 'low', 'close'];
const ablations = {
  er: ['erFast', 'erSlow'],
  chop: ['chop'],
  atr: ['atr', 'normalizedAtr', 'atrPercentile'],
  adx: ['adx', 'plusDi', 'minusDi'],
  bandwidth: ['bandwidth', 'bandwidthPercentile'],
  supertrend: ['supertrend', 'supertrendSide', 'supertrendBars'],
  autocorrelation: ['persistence', 'autocorrelation'],
};
const validMinute = (bar, cutoff) =>
  matchesObservedPriceSeries(bar, source, 'native-minutes') &&
  isMarketTime(bar.startAt) &&
  bar.startAt % minute === 0 &&
  bar.endAt === bar.startAt + minute &&
  isMarketTime(bar.availableAt) &&
  bar.endAt <= bar.availableAt &&
  bar.availableAt <= cutoff &&
  (bar.receivedAt === undefined ||
    (isMarketTime(bar.receivedAt) &&
      bar.receivedAt >= bar.endAt &&
      bar.receivedAt <= bar.availableAt)) &&
  (bar.intervalSeconds === undefined || bar.intervalSeconds === 60) &&
  (bar.state === undefined || bar.state === 'complete') &&
  bar.isComplete !== false &&
  !bar.isPartial &&
  !bar.isForming &&
  fields.every((key) => Number.isFinite(bar[key]) && bar[key] > 0 && bar[key] <= 1e9) &&
  bar.low <= Math.min(bar.open, bar.close) &&
  bar.high >= Math.max(bar.open, bar.close);

// Share the opening receipt checks and the chart's duplicate/conflict policy.
// Batch receipts set a lower bound on when a reconstructed line could be shown.
const readMarketBars = (marketData, cutoff) => {
  if (!matchesObservedPriceSeries(marketData, source, 'native-minutes')) return [];
  const feeds = getOpeningFeedsAtCutoff(marketData, cutoff);
  const history = feeds.structureHistory[source];
  const { candles } = getCoinbaseChartData({ ...feeds, history, now: cutoff });
  const liveStarts = new Set(feeds.candles.map((bar) => bar.time));
  return candles.map(({ time, endTime, open, high, low, close }) => ({
    startAt: time,
    endAt: endTime,
    open,
    high,
    low,
    close,
    availableAt: liveStarts.has(time) ? feeds.candlesAvailableAt : history?.availableAt,
  }));
};

// A disputed minute is a gap, including when it appears twice in an input file.
const orderedMinutes = (bars, cutoff, limit) => {
  const slots = new Map();
  const floor = Math.floor(cutoff / minute) * minute - limit * minute;
  for (const bar of bars) {
    if (
      !isMarketTime(bar?.startAt) ||
      bar.startAt < floor ||
      bar.startAt + minute > cutoff ||
      bar.availableAt > cutoff
    )
      continue;
    const prior = slots.get(bar.startAt);
    if (
      !validMinute(bar, cutoff) ||
      prior === null ||
      (prior && fields.some((key) => bar[key] !== prior[key]))
    )
      slots.set(bar.startAt, null);
    else if (!prior || prior.availableAt > bar.availableAt) slots.set(bar.startAt, bar);
  }
  return [...slots.values()].filter(Boolean).sort((a, b) => a.startAt - b.startAt);
};

export const applyRegimePressure = (current, pressure, cutoff, options = {}) =>
  current && current.availableAt <= cutoff
    ? weightRegimeEvidence(current, pressure, cutoff, getRegimeConfig(options))
    : null;

// One chronological tracker per uninterrupted input stream. Pressure is local
// to its decision cutoff and is never carried forward as a candle feature.
export const createMarketRegimeTracker = (options = {}) => {
  const config = getRegimeConfig(options);
  config.indicators = { ...REGIME_INDICATOR_DEFAULTS, ...config.indicators };
  const settings = config.indicators;
  const minimum = Math.max(
    config.structurePeriod,
    settings.erSlowPeriod + 1,
    settings.adxPeriod * 2,
    settings.chopPeriod + 1,
    settings.atrPeriod + 1,
  );
  const exclude = config.omit ? ablations[config.omit] : [];
  if (!Array.isArray(exclude)) throw new RangeError('Unknown indicator ablation');
  let indicators = createRegimeIndicators(settings);
  let previous = null,
    endAt = null,
    count = 0,
    availableAt = 0;
  const bars = [],
    history = [];
  const reset = () => {
    indicators = createRegimeIndicators(settings);
    bars.length = history.length = 0;
    previous = null;
    count = availableAt = 0;
    endAt = null;
  };
  return (bar, pressure = null, cutoff = bar?.availableAt) => {
    if (!isMarketTime(cutoff) || !validMinute(bar, cutoff)) {
      reset();
      return null;
    }
    if (endAt !== null && bar.startAt !== endAt) reset();
    endAt = bar.endAt;
    availableAt = Math.max(availableAt, bar.availableAt);
    bars.push(bar);
    if (bars.length > minimum) bars.shift();
    count++;
    const readings = indicators(bar);
    for (const field of exclude) readings[field] = field === 'autocorrelation' ? [] : null;
    const prior = history.length === config.changePeriod ? history.shift() : null;
    history.push(readings);
    if (count < minimum) return null;
    const state = classifyRegime(readings, prior, bars, previous, config);
    previous = state;
    return weightRegimeEvidence(
      {
        schemaVersion: 'market-regime-v1',
        endAt,
        availableAt,
        barCount: count,
        price: bar.close,
        ...state,
      },
      pressure,
      cutoff,
      config,
    );
  };
};

const labels = {
  bullish: 'Bullish trend',
  bearish: 'Bearish trend',
  ranging: 'Range',
  transitional: 'Transition',
  choppy: 'Choppy market',
};

export const analyzeMarketRegime = ({
  marketData,
  bars,
  cutoff,
  config = {},
  pressure = marketData?.regimePressure,
  allowPreviousClose = false,
  retainMinutes = false,
} = {}) => {
  const empty = {
    cutoff,
    current: null,
    levels: [],
    transitions: [],
    barCount: 0,
    reason: 'insufficient_history',
  };
  if (!isMarketTime(cutoff)) return empty;
  const settings = getRegimeConfig(config);
  const input = bars ?? readMarketBars(marketData, cutoff);
  // A dashboard waiting for its next poll may show the last completed reading
  // with its original end time. Preserve its full lookback and omit new pressure.
  const minutes = orderedMinutes(
    Array.isArray(input) ? input : [],
    cutoff,
    settings.historyMinutes + (allowPreviousClose ? 1 : 0),
  );
  const expected = Math.floor(cutoff / minute) * minute;
  if (!minutes.length) return empty;
  const delayed = allowPreviousClose && minutes.at(-1).endAt === expected - minute;
  if (minutes.at(-1).endAt !== expected && !delayed) return { ...empty, reason: 'stale_close' };
  let start = minutes.length - 1;
  while (
    start > 0 &&
    minutes.length - start < settings.historyMinutes &&
    minutes[start - 1].endAt === minutes[start].startAt
  )
    start--;
  const track = createMarketRegimeTracker(settings);
  let current = null;
  const { transitions, levels } = empty;
  for (const bar of minutes.slice(start)) {
    const prior = current;
    current = track(bar, bar.endAt === expected ? pressure : null, cutoff);
    if (!current) continue;
    const { endAt, price, availableAt, regime, volatility, readings } = current;
    if (readings.supertrend !== null)
      levels.push({
        endAt,
        availableAt,
        price: readings.supertrend,
        side: readings.supertrendSide,
      });
    if (!prior) continue;
    const transition = (from, to, reason) =>
      transitions.push({ endAt, availableAt, price, from, to, reason });
    if (prior.regime !== regime)
      transition(labels[prior.regime], labels[regime], current.changeReason);
    if (
      prior.volatility &&
      prior.volatility !== volatility &&
      [prior.volatility, volatility].includes('extreme')
    )
      transition(
        prior.volatility + ' volatility',
        volatility + ' volatility',
        'The normalized trading range changed relative to recent history.',
      );
  }
  return {
    ...empty,
    ...(retainMinutes &&
      current && {
        regimeMinutes: minutes
          .slice(start)
          .map(({ startAt, availableAt, open, high, low, close }) => [
            startAt,
            availableAt,
            open,
            high,
            low,
            close,
          ]),
      }),
    ...(delayed && { delayed: true }),
    barCount: minutes.length - start,
    current,
    reason: current ? null : empty.reason,
  };
};
