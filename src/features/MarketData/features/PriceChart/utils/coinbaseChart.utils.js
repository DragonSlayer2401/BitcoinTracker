import { getCoinbaseTradeIssue } from '../../../utils/coinbaseTrade.utils';
import {
  matchesObservedPriceSeries,
  matchesMarketIdentity,
} from '../../MarketSnapshots/utils/marketObservations.utils';

const MINUTE = 60_000;
const candleFields = ['open', 'high', 'low', 'close', 'volume'];
const isTime = (value) => Number.isSafeInteger(value) && value > 0;
const isPrice = (value) => Number.isFinite(value) && value > 0 && value <= 1_000_000_000;

function isCompletedCandle(candle, now) {
  return Boolean(
    candle &&
    isTime(candle.time) &&
    candle.time % MINUTE === 0 &&
    candle.time + MINUTE <= now &&
    ['open', 'high', 'low', 'close'].every((field) => isPrice(candle[field])) &&
    candle.low <= Math.min(candle.open, candle.close) &&
    candle.high >= Math.max(candle.open, candle.close) &&
    Number.isFinite(candle.volume) &&
    candle.volume >= 0 &&
    candle.isComplete !== false &&
    candle.isPartial !== true &&
    candle.isForming !== true,
  );
}

/** Reuse Coinbase's completed OHLCV bars without inventing intraminute trades or filling gaps. */
export function getCoinbaseChartData(input = {}) {
  const {
    candles,
    ticker,
    now,
    isQuoteFresh,
    tickerAvailableAt,
    tickerSource,
    history,
    candlesAvailableAt,
  } = matchesMarketIdentity(input, 'coinbase-btc-usd') ? input : { now: input?.now };
  const observations = new Map();
  const append = (rows, availableAt) => {
    if (
      !Array.isArray(rows) ||
      !isTime(now) ||
      (availableAt != null && (!isTime(availableAt) || availableAt > now))
    )
      return;
    for (const candle of rows) {
      if (!isTime(candle?.time) || candle.time % MINUTE !== 0) continue;
      if (availableAt != null && candle.time + MINUTE > availableAt) continue;
      if (!matchesObservedPriceSeries(candle, 'coinbase-btc-usd', 'native-minutes')) continue;
      if (
        candle.receivedAt != null &&
        (!isTime(candle.receivedAt) ||
          candle.receivedAt > (availableAt ?? now) ||
          candle.time + MINUTE > candle.receivedAt)
      )
        continue;
      if (!isCompletedCandle(candle, now) || !candle.volume) {
        observations.set(candle.time, null);
        continue;
      }
      if (observations.has(candle.time)) {
        const previous = observations.get(candle.time);
        if (!previous || candleFields.some((field) => previous[field] !== candle[field]))
          observations.set(candle.time, null);
      } else observations.set(candle.time, candle);
    }
  };
  if (
    history?.sourceId === 'coinbase-btc-usd' &&
    matchesObservedPriceSeries(history, 'coinbase-btc-usd', 'native-minutes') &&
    isTime(history.receivedAt) &&
    history.receivedAt <= (history.availableAt ?? now) &&
    (history.availableAt ?? now) <= now
  ) {
    append(history.minutes, history.availableAt ?? history.receivedAt);
    for (const time of history.conflicts ?? []) observations.set(time, null);
  }
  append(candles, candlesAvailableAt);
  const completedCandles = [...observations.values()]
    .filter(Boolean)
    .sort((left, right) => left.time - right.time)
    .map((candle) => ({
      source: 'coinbase',
      time: candle.time,
      endTime: candle.time + MINUTE,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
      intervalMinutes: 1,
      sampleCount: 1,
      expectedSampleCount: 1,
      sampleUnit: 'minute candles',
      isComplete: true,
      isPartial: false,
      isForming: false,
    }));
  // A close belongs to a whole minute. Its x-coordinate is that minute's end, not a trade time.
  const readings = completedCandles.map((candle) => ({
    time: candle.endTime,
    price: candle.close,
  }));
  const lastClose = readings.at(-1) ?? null;
  const tradeIssue = getCoinbaseTradeIssue(ticker, tickerAvailableAt ?? ticker?.receivedAt, now);
  // A bucket end is not a trade timestamp. At a minute boundary a verified
  // live execution can precede that boundary by a second or two.
  const hasCurrentTicker =
    (tradeIssue === null && isQuoteFresh === true) ||
    ((tradeIssue === null || tradeIssue === 'stale_coinbase_trade') &&
      (!lastClose || ticker.time >= lastClose.time));
  const current = hasCurrentTicker ? { time: ticker.time, price: ticker.price } : lastClose;
  const isFresh = hasCurrentTicker && isQuoteFresh === true && tradeIssue === null;
  const previous =
    current && readings.findLast((point) => point.time <= current.time - 15 * MINUTE);
  const priceChange =
    previous && current.time - 15 * MINUTE - previous.time < MINUTE
      ? current.price / previous.price - 1
      : null;
  return {
    source: 'coinbase',
    readings,
    candles: completedCandles,
    current,
    observationKind: hasCurrentTicker ? (tickerSource ?? 'rest') : 'candle',
    priceChange,
    isFresh,
    status: isFresh ? 'live' : current ? 'stale' : 'unavailable',
    reason: isFresh
      ? null
      : current
        ? 'Coinbase price is delayed; showing the latest available observation.'
        : 'Waiting for Coinbase price history.',
  };
}
