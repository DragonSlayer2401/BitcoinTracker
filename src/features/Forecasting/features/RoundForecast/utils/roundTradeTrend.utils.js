import { readFreshCoinbaseTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { openingRoundDurationMs } from './roundSchedule.utils';

export const openingTradeSeries = Object.freeze({
  ...chartPriceSeries['coinbase-btc-usd'],
  construction: 'trade-history',
});

export const readRoundTradePrices = (rows, cutoff, startsAt = cutoff - openingRoundDurationMs) => {
  const prices = new Map();
  for (const row of rows ?? []) {
    if (
      row?.sourceId !== 'coinbase-btc-usd' ||
      row.instrument !== 'BTC-USD' ||
      row.availableAt > cutoff ||
      row.time < startsAt
    )
      continue;
    const trade = readFreshCoinbaseTrade(row, row.availableAt, row.availableAt);
    if (!trade) continue;
    const previous = prices.get(trade.time);
    if (previous === null || (previous && previous.price !== trade.price)) {
      prices.set(trade.time, null);
    } else if (!previous || trade.availableAt < previous.availableAt) {
      prices.set(trade.time, {
        eventAt: trade.time,
        price: trade.price,
        receivedAt: trade.receivedAt,
        availableAt: trade.availableAt,
      });
    }
  }
  return [...prices.values()].filter(Boolean).sort((a, b) => a.eventAt - b.eventAt);
};

export const readLatestRoundTrade = (
  { spotTicker, spotTickerAvailableAt, spotTrades },
  cutoff,
  startsAt,
) => {
  const ticker = readFreshCoinbaseTrade(spotTicker, spotTickerAvailableAt, spotTickerAvailableAt);
  const trades = ticker ? [...(spotTrades ?? []), ticker] : spotTrades;
  return readRoundTradePrices(trades, cutoff, startsAt).at(-1);
};

export const readOpeningTradeTrend = (rows, cutoff) => {
  const observations = readRoundTradePrices(rows, cutoff);
  const anchor = observations.at(-1);
  if (
    !anchor ||
    cutoff - anchor.eventAt > 20_000 ||
    !observations.some((point) => point.price !== anchor.price)
  )
    return null;
  return {
    series: openingTradeSeries,
    anchor,
    fresh: true,
    observations,
  };
};
