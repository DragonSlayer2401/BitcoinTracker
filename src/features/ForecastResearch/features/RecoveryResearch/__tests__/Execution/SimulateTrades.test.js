import {
  createMarketMetadata,
  createSpecifiedMarket,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import {
  readExecutableQuote,
  getTakerFill,
  simulateRoundExecution,
} from '../../utils/executionSimulation.utils';

const quoteAt = (time, bid, ask, depth = 2) => {
  const now = marketStart + time;
  const market = createSpecifiedMarket({
    now,
    raw: createMarketMetadata({
      yes_bid_dollars: bid,
      yes_ask_dollars: ask,
      no_bid_dollars: (1 - ask).toFixed(4),
      no_ask_dollars: (1 - bid).toFixed(4),
      yes_ask_size_fp: String(depth),
      yes_bid_size_fp: String(depth),
    }),
  });
  return readExecutableQuote(market, now, now);
};
const first = quoteAt(1000, 0.49, 0.5);
const second = quoteAt(2000, 0.5, 0.51, 0.75);
const spike = quoteAt(10000, 0.85, 0.86);
const exit = quoteAt(11000, 0.82, 0.83, 0.25);
const run = (quotes, overrides = {}) =>
  simulateRoundExecution({
    startsAt: marketStart,
    direction: 'UP',
    probabilityUp: 0.65,
    outcome: 'UP',
    quotes,
    ...overrides,
  });

it('charges exact taker fees and carries fractional rounding across fills of one order', () => {
  expect(getTakerFill({ price: '0.5', quantity: 1 })).toEqual({
    net: -517500n,
    fee: 17500n,
    carry: 0n,
  });
  const buy = getTakerFill({ price: '0.85', quantity: '1' });
  expect(buy).toEqual({ net: -859000n, fee: 9000n, carry: 75n });
  expect(getTakerFill({ price: '0.85', quantity: '1', carry: buy.carry })).toEqual({
    net: -858900n,
    fee: 8900n,
    carry: 50n,
  });
  expect(getTakerFill({ price: 0.6, quantity: -1 })).toBeNull();
});

it('executes only against observed size after latency and settles remaining contracts', () => {
  const execution = run([first, second, spike, exit]);
  expect(execution).toMatchObject({
    status: 'settled',
    entryAsk: 0.51,
    entryLatencyMs: 1000,
    entryDepth: 0.75,
    quantity: 0.75,
    exitBid: 0.82,
    exitLatencyMs: 1000,
    exitDepth: 0.25,
    sold: 0.25,
    settlementPayout: 0.5,
  });
  expect(execution.evUp).toBeCloseTo(0.65 - 0.5175);
  expect(execution.evDown).toBeLessThan(0);
  expect(execution.exitSlippage).toBeCloseTo(0.03);
  expect(execution.entrySlippage).toBeCloseTo(0.01);
  expect(execution.netProfit).toBeCloseTo(
    0.5 - 0.75 * 0.51 + 0.25 * 0.82 - execution.entryFee - execution.exitFee,
  );
  expect(run([first, second], { outcome: 'DOWN' }).netProfit).toBeLessThan(0);
  expect(run([first, second], { direction: 'DOWN', probabilityUp: 0.2 })).toMatchObject({
    status: 'settled',
    entryAsk: 0.5,
    settlementPayout: 0,
  });
});

it('treats missing depth, unsupported schedules and unobservable exits as missing evidence', () => {
  expect(run([first, second, spike])).toMatchObject({
    status: 'missing-exit-evidence',
    netProfit: null,
  });
  expect(run([first, quoteAt(1100, 0.5, 0.51)])).toMatchObject({ status: 'missing-fill-evidence' });
  expect(run([first, second], { probabilityUp: 0.51 })).toMatchObject({
    status: 'no-edge',
    netProfit: null,
  });
  expect(run([first, second], { outcome: null })).toMatchObject({
    status: 'pending',
    netProfit: null,
  });
  expect(run([first, quoteAt(2000, 0.5, 0.51, 0)])).toMatchObject({ status: 'unfilled' });
  expect(run([quoteAt(0, 0.52, 0.51), second])).toMatchObject({ status: 'unavailable' });
  const market = createSpecifiedMarket({ now: marketStart });
  expect(readExecutableQuote(market, marketStart + 5001, marketStart)).toBeNull();
  expect(readExecutableQuote(market, marketStart, marketStart + 1)).toBeNull();
  expect(readExecutableQuote(market, marketStart, marketStart).usable).toBe(false);
  expect(
    readExecutableQuote({ ...market, feeMultiplier: 2 }, marketStart, marketStart).usable,
  ).toBe(false);
});
