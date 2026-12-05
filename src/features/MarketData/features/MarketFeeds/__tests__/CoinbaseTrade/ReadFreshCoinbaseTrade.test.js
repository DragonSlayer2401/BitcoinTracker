import {
  getCoinbaseTradeIssue,
  readFreshCoinbaseTrade,
} from '../../../../utils/coinbaseTrade.utils';

const at = Date.UTC(2026, 11, 1, 12);
const trade = {
  sourceId: 'coinbase-btc-usd',
  product_id: 'BTC-USD',
  time: at - 20_000,
  receivedAt: at - 100,
  price: 50100.15,
};

it('separates trade time, receipt and availability and accepts the exact age boundary', () => {
  expect(readFreshCoinbaseTrade(trade, at - 50, at)).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    time: at - 20_000,
    price: 50100.15,
    receivedAt: at - 100,
    availableAt: at - 50,
  });
  expect(getCoinbaseTradeIssue(trade, at - 50, at + 1)).toBe('stale_coinbase_trade');
});
it.each([
  [{ product_id: 'ETH-USD' }, 'coinbase_trade_source_mismatch'],
  [{ sourceId: 'other' }, 'coinbase_trade_source_mismatch'],
  [{ provenance: 'synthetic-fixture' }, 'coinbase_trade_source_mismatch'],
  [{ currency: 'EUR' }, 'coinbase_trade_source_mismatch'],
  [{ receivedAt: at - 20_001 }, 'invalid_coinbase_trade_clock'],
  [{ time: at + 1 }, 'invalid_coinbase_trade_clock'],
  [{ price: NaN }, 'invalid_coinbase_trade_price'],
])('rejects mismatched or noncausal input %j', (change, reason) => {
  expect(getCoinbaseTradeIssue({ ...trade, ...change }, at, at)).toBe(reason);
  expect(readFreshCoinbaseTrade({ ...trade, ...change }, at, at)).toBeNull();
});
it('rejects a late local or exchange receipt', () => {
  expect(getCoinbaseTradeIssue(trade, at + 1, at)).toBe('invalid_coinbase_trade_clock');
  expect(getCoinbaseTradeIssue(trade, at - 101, at)).toBe('invalid_coinbase_trade_clock');
});
