/** @jest-environment node */

import { createSettlementHistoryReader } from '@/services/coinbase/settlementHistory.service';
import { createRoundPressureCapture } from '@/services/coinbase/roundPressure.service';
import { createCoinbaseTrades } from '@/services/coinbase/stream/coinbaseTrades.service';
import {
  createSpecifiedMarket,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { readSettlementWindow } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementWindow.utils';
import { estimateBasis } from '@/features/Forecasting/features/ProbabilisticForecast/utils/basis.utils';
import {
  describeCoinbaseMinute,
  replayCoinbaseMinute,
  summarizeProxyStudy,
} from '../../utils/settlementProxy.utils';

const expiry = 1797462900000;
const asOf = expiry + 6000;
const history = {
  expiry,
  receivedAt: asOf,
  executions: Array.from({ length: 64 }, (_, i) => {
    const lag = i - 1;
    return [
      2000 - i,
      new Date(expiry - lag * 1000).toISOString(),
      lag <= 0 ? 999 : lag <= 30 ? 110 : 100,
    ];
  }),
};
const replay = (executions) => replayCoinbaseMinute({ ...history, executions }, expiry, asOf);

it('retrieves a bracketed continuous Exchange tape via the public time cursor and keeps all averages distinct', async () => {
  const trades = history.executions.map(([trade_id, time, price]) => ({
    trade_id,
    time,
    price: String(price),
  }));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(asOf);
  const market = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json({ trades: [{ ...trades[0], product_id: 'BTC-USD' }] }))
    .mockResolvedValueOnce(Response.json(trades.slice(0, 33)))
    .mockResolvedValueOnce(Response.json(trades.slice(33)));
  try {
    const source = await createSettlementHistoryReader().trades(expiry);
    expect(market.mock.calls[1][0]).toContain('after=2001');
    expect(market.mock.calls[2][0]).toContain('after=1968');
    expect(replayCoinbaseMinute(source, expiry, source.receivedAt)).toMatchObject({
      count: 60,
      finalTrade: 110,
      tradeMean: 105,
      earlier: 105,
      seconds: (29 * 100 + 30 * 110 + 999) / 60,
      twap: 105,
    });
    expect(replayCoinbaseMinute(source, expiry, source.receivedAt - 1)).toBeNull();
  } finally {
    market.mockRestore();
    clock.mockRestore();
  }
});

it('does not move sub-millisecond prints back across their sampling boundary', () => {
  const executions = structuredClone(history.executions);
  executions[31][1] = executions[31][1].replace('.000Z', '.000001Z');
  expect(replay(executions).earlier).toBeCloseTo(105 - 10 / 60, 9);
  expect(replay(executions).twap).toBeCloseTo(105 - 10 / 60000000, 9);
  expect(replay(executions).integrationGap).toBeLessThan(1e-8);
});

it('adds a verified end-of-window TWAP only after coverage and heartbeat confirmation, keeping the official result empty', () => {
  const contract = createSpecifiedMarket({ now: marketStart, roundingRuleEvidence: null });
  const end = contract.expiresAt;
  const from = end - 60000;
  const capture = createRoundPressureCapture();
  const stream = createCoinbaseTrades({ captureExecutions: true, onTape: capture.onTape });
  expect(stream.apply({ type: 'last_match', trade_id: 1 }, from - 3000)).toBeNull();
  for (let i = 0; i <= 61; i++) {
    const at = from - 1000 + i * 1000;
    expect(
      stream.apply(
        {
          type: 'match',
          trade_id: i + 2,
          time: new Date(at).toISOString(),
          price: i < 31 ? '100' : i === 61 ? '999' : '110',
          side: 'buy',
          size: '1',
        },
        at,
      ),
    ).toBeNull();
  }
  stream.getSnapshot(end, { available: false });
  expect(capture.readSamples(from, end, end)).toHaveLength(0);
  expect(
    stream.apply(
      { type: 'heartbeat', last_trade_id: 63, time: new Date(end + 200).toISOString() },
      end + 300,
    ),
  ).toBeNull();
  stream.getSnapshot(end + 300, { available: false });
  const trades = capture.readSamples(from, end, end + 300);
  const window = (trades, asOf = end + 300) => readSettlementWindow({ contract, asOf, trades });
  expect(window(trades)).toMatchObject({
    coinbaseCount: 60,
    coinbaseTwap: 105,
    coinbaseAverage: (29 * 100 + 30 * 110 + 999) / 60,
    observedCount: 0,
    observedAverage: null,
  });
  expect(window(trades, end + 299).coinbaseTwap).toBeUndefined();
  expect(window(trades.slice(1)).coinbaseTwap).toBeUndefined();
  const legacy = trades.map(({ twap, ...trade }) => trade);
  expect(window(legacy).coinbaseTwap).toBeUndefined();
  expect(window(legacy).coinbaseAverage).toBe(window(trades).coinbaseAverage);
});

it('compares the target-anchored TWAP with sampled prices only on paired, fully received outcomes', () => {
  const row = {
    expiresAt: expiry,
    settledAt: expiry + 5000,
    proxyAvailableAt: asOf,
    target: 100,
    close: 101,
    outcome: 'UP',
    proxyOpen: 98,
    proxyClose: 99,
    proxyTwapOpen: 96,
    proxyTwapClose: 97,
  };
  expect(estimateBasis([row], asOf - 1).anchoredTwap).toBeUndefined();
  expect(estimateBasis([{ ...row, settledAt: asOf + 1 }], asOf).anchoredTwap).toBeUndefined();
  expect(estimateBasis([{ ...row, proxyTwapOpen: null }], asOf).anchoredTwap).toBeUndefined();
  expect(estimateBasis([row], asOf).anchoredTwap).toEqual({
    count: 1,
    mae: 0,
    sampledMae: 2,
    disagreements: 0,
    sampledDisagreements: 1,
  });
});

it('rejects duplicate and missing trades, clock reversals and unbracketed windows instead of filling them', () => {
  const a = history.executions;
  expect(replay(a.slice(1))).toBeNull();
  expect(replay(a.slice(0, -3))).toBeNull();
  expect(replay(a.filter((_, i) => i !== 5))).toBeNull();
  expect(replay([a[0], ...a])).toBeNull();
  const reversed = structuredClone(a);
  reversed[6][1] = a[4][1];
  expect(replay(reversed)).toBeNull();
  const stale = a
    .filter((_, i) => i < 10 || i > 17)
    .map(([, at, price], i) => [2000 - i, at, price]);
  expect(replay(stale)).toMatchObject({
    finalTrade: 110,
    seconds: null,
    twap: null,
    earlier: null,
  });
});

it('uses preceding returns for volatility and never bridges a missing bar', () => {
  const bars = new Map(
    Array.from({ length: 32 }, (_, i) => [
      expiry - (i + 1) * 60000,
      { close: i ? 100 + (i % 2) : 110 },
    ]),
  );
  expect(describeCoinbaseMinute(bars, expiry)).toMatchObject({ candleClose: 110, sudden: true });
  bars.delete(expiry - 120000);
  expect(describeCoinbaseMinute(bars, expiry)).toEqual({
    candleClose: 110,
    volatility: null,
    sudden: null,
  });
});

it('keeps the official target fixed, handles equality, counts reversals and discloses unmatched coverage', () => {
  const rows = [
    { expiry, official: 101, target: 100, late: 99, seconds: 100 },
    { expiry: expiry + 900000, official: 98, target: 100, late: 97, seconds: 100 },
    { expiry: expiry + 1800000, official: 96, target: 100, late: 99, seconds: null },
  ];
  const report = summarizeProxyStudy(rows);
  expect(report.all.late).toMatchObject({
    count: 3,
    mae: 2,
    medianAbsolute: 2,
    rmse: Math.sqrt(14 / 3),
    meanSigned: 0,
    disagreements: 1,
  });
  expect(report.diagnostics.lateToSeconds).toMatchObject({
    count: 2,
    changedToCorrect: 1,
    changedToWrong: 1,
  });
  expect(report.later.seconds.count).toBe(0);
});
