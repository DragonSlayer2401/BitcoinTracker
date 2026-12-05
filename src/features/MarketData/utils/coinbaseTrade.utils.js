import { matchesMarketIdentity } from '../features/MarketSnapshots/utils/marketObservations.utils';

const clock = (value) => Number.isSafeInteger(value) && value > 0;
const maximumAge = 20_000;

// The product-specific REST and stream parsers omit redundant product fields.
// Preserve the exchange trade clock independently from receipt and local availability.
export const matchesCoinbaseTradeSource = (ticker) =>
  matchesMarketIdentity(ticker, 'coinbase-btc-usd') &&
  (ticker.provenance === undefined || ticker.provenance === 'original-recording');

export const getCoinbaseTradeIssue = (ticker, availableAt, cutoff) => {
  if (!ticker) return 'coinbase_trade_unavailable';
  if (!matchesCoinbaseTradeSource(ticker)) return 'coinbase_trade_source_mismatch';
  if (!Number.isFinite(ticker.price) || ticker.price <= 0 || ticker.price > 1e9)
    return 'invalid_coinbase_trade_price';
  if (
    ![ticker.time, ticker.receivedAt, availableAt, cutoff].every(clock) ||
    ticker.time > ticker.receivedAt ||
    ticker.receivedAt > availableAt ||
    availableAt > cutoff
  )
    return 'invalid_coinbase_trade_clock';
  if (cutoff - ticker.time > maximumAge) return 'stale_coinbase_trade';
  return null;
};

export const readFreshCoinbaseTrade = (ticker, availableAt, cutoff) =>
  getCoinbaseTradeIssue(ticker, availableAt, cutoff)
    ? null
    : {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        price: ticker.price,
        time: ticker.time,
        receivedAt: ticker.receivedAt,
        availableAt,
      };

// The server issues forecasts from actual executions. Read only that observed
// anchor as a spot price, preserving both the exchange receipt and local arrival.
export const readCoinbaseIssueTrade = (issue, availableAt, cutoff) => {
  const { series, anchor, decisionAt } = issue ?? {};
  if (
    !matchesMarketIdentity(issue, 'coinbase-btc-usd') ||
    issue.provenance !== 'original-recording' ||
    series?.sourceId !== 'coinbase-btc-usd' ||
    !matchesMarketIdentity(anchor, 'coinbase-btc-usd') ||
    series.instrument !== 'BTC-USD' ||
    series.currency !== 'USD' ||
    series.construction !== 'trade-history' ||
    !clock(decisionAt) ||
    !clock(availableAt) ||
    anchor?.availableAt > decisionAt ||
    decisionAt > availableAt
  )
    return null;
  return readFreshCoinbaseTrade(
    { ...series, price: anchor?.price, time: anchor?.eventAt, receivedAt: anchor?.availableAt },
    availableAt,
    cutoff,
  );
};

export const readCoinbaseResponseTrade = (query, cutoff) => {
  const response = query?.currentData;
  const arrivedAt = query?.fulfilledTimeStamp;
  const trade = response?.trade;
  if (
    trade?.sourceId === 'coinbase-btc-usd' &&
    trade.instrument === 'BTC-USD' &&
    clock(trade.availableAt) &&
    trade.receivedAt <= trade.availableAt &&
    trade.availableAt <= arrivedAt
  ) {
    const observed = readFreshCoinbaseTrade(trade, arrivedAt, cutoff);
    if (observed) return observed;
  }
  return readCoinbaseIssueTrade(response?.issue, arrivedAt, cutoff);
};
