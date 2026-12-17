import { setTimeout as pause } from 'node:timers/promises';
import { fetchCoinbaseRecoveryCandles, fetchCoinbaseTradePage } from './coinbase.service.js';

// Research only. The bounded Advanced Trade query supplies a cursor, never
// prices. Use a single Exchange tape for prices, IDs and microsecond clocks.
const getCursor = async (expiry) => {
  const start = expiry / 1000;
  const query = new URLSearchParams({ start, end: start + 5, limit: 1 });
  const response = await fetch(
    'https://api.coinbase.com/api/v3/brokerage/market/products/BTC-USD/ticker?' + query,
    { cache: 'no-store', signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) throw new Error('Coinbase time cursor unavailable.');
  const [trade] = (await response.json()).trades;
  const id = Number(trade?.trade_id);
  const time = Date.parse(trade?.time);
  if (
    trade?.product_id !== 'BTC-USD' ||
    !Number.isSafeInteger(id) ||
    !(id > 0 && time >= expiry && time <= expiry + 5000)
  )
    throw new Error('Invalid Coinbase time cursor.');
  return id + 1;
};

export const createSettlementHistoryReader = () => {
  let next = 0;
  const request = async (read) => {
    for (let attempt = 0; ; attempt++) {
      const at = Math.max(next, Date.now());
      next = at + 200;
      if (at > Date.now()) await pause(Math.max(1, at - Date.now()));
      try {
        return await read();
      } catch (error) {
        if (attempt >= 2) throw error;
        next = Math.max(next, Date.now() + Math.max(error.retryAfterMs ?? 0, 1000 * 2 ** attempt));
      }
    }
  };
  const trades = async (expiry) => {
    if (!Number.isSafeInteger(expiry) || expiry % 900000 || expiry + 5000 > Date.now())
      throw new Error('Expected a past quarter-hour.');
    let cursor = await request(() => getCursor(expiry));
    const executions = [];
    for (let page = 0; page < 32; page++) {
      const response = await request(() => fetchCoinbaseTradePage(String(cursor)));
      if (!response.trades.length) throw new Error('Missing Coinbase page.');
      for (const trade of response.trades) {
        if (trade.trade_id !== cursor - 1) throw new Error('Coinbase ID gap.');
        cursor = trade.trade_id;
        executions.push([cursor, trade.time, Number(trade.price)]);
        if (Date.parse(trade.time) <= expiry - 62000)
          return { expiry, receivedAt: response.receivedAt, executions };
      }
    }
    throw new Error('Coinbase history truncated.');
  };
  return {
    trades,
    candles: (start, end) => request(() => fetchCoinbaseRecoveryCandles(start, end)),
  };
};
