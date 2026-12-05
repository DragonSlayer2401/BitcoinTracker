import { readFreshCoinbaseTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';

// The ticker and public executions have separate exchange receipts. Keep a
// short history of observed trades for a pre-round trend when candles fail.
export const createCoinbaseRoundPriceReader = ({ loadTicker, loadTrade, now }) => {
  let trades = [];
  let lastTicker = null;
  const accept = async (reading, availableAt, publish) => {
    const at = now();
    const trade = readFreshCoinbaseTrade(reading, availableAt, at);
    if (!trade) return false;
    trades = trades.filter((row) => row.time >= at - 900_000);
    if (!trades.some((row) => row.time === trade.time && row.price === trade.price)) {
      trades.push(trade);
      trades.sort((a, b) => a.time - b.time);
    }
    const latest = trades.at(-1);
    await publish({
      spotTicker: latest,
      spotTickerAvailableAt: latest.availableAt,
      spotTrades: [...trades],
    });
    return true;
  };
  return async (refresh, publish) => {
    let timeout;
    const ticker = refresh('spot-ticker', 3000, async () => {
      lastTicker = null;
      const row = await loadTicker();
      const at = row?.availableAt ?? now();
      lastTicker = readFreshCoinbaseTrade(row, at, now());
      const valid = await accept(row, at, publish);
      if (!valid && row && !trades.length)
        await publish({ spotTicker: row, spotTickerAvailableAt: at, spotTrades: [] });
    });
    try {
      await Promise.race([
        ticker,
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(false), 75);
        }),
      ]);
      if (!readFreshCoinbaseTrade(lastTicker, lastTicker?.availableAt, now())) {
        const alternate = refresh('spot-executions', 3000, async () => {
          const row = await loadTrade();
          if (row?.sourceId === 'coinbase-btc-usd' && row.instrument === 'BTC-USD')
            return accept(row, row.availableAt, publish);
        });
        await alternate;
      }
      await ticker;
    } finally {
      clearTimeout(timeout);
    }
  };
};
