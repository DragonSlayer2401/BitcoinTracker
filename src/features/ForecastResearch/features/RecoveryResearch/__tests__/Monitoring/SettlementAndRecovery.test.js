/** @jest-environment node */
import { readSettlementWindow } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementWindow.utils';
import { getAdverseFrequencyLowerBound } from '@/features/Forecasting/features/RoundForecast/utils/roundCallStatus.utils';
import {
  createSpecifiedMarket,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { estimateRecovery, getRecoveryCheckpoint } from '../../utils/recoveryModel.utils';
import {
  readSettlementTick,
  startSettlementFeed,
  readSettlementSamples,
} from '@/services/research/roundMonitoring/settlementFeed.service';
import { EventEmitter } from 'node:events';
import { createRoundPressureCapture } from '@/services/coinbase/roundPressure.service';
import { createCoinbaseTrades } from '@/services/coinbase/stream/coinbaseTrades.service';

jest.mock('server-only', () => ({}));

const contract = createSpecifiedMarket({ now: marketStart, roundingRuleEvidence: null });
const close = contract.expiresAt;
const start = close - 60_000;
const frame = (time, value = '49999.75') => ({
  type: 'cfbenchmarks_value',
  msg: { index_id: 'BRTI', data: JSON.stringify({ id: 'BRTI', type: 'value', time, value }) },
});
const samples = Array.from({ length: 60 }, (_, i) => {
  const time = start + (i + 1) * 1000;
  return readSettlementTick(frame(time), time);
});
const windowAt = (asOf, ticks = samples) =>
  readSettlementWindow({ contract, asOf, samples: ticks });

it('accepts only the final-minute BRTI prefix received at the observation cutoff', () => {
  const startTick = readSettlementTick(frame(start), start);
  expect(windowAt(start, [startTick])).toMatchObject({ status: 'pending', observedCount: 0 });
  const now = start + 30_000;
  expect(windowAt(now, [startTick, ...samples, samples[0]])).toMatchObject({
    observedCount: 30,
    remainingCount: 30,
    observedAverage: 49999.75,
    requiredRemainingAverage: 50000.25,
    roundingBoundary: 50000.24,
    boundaryInclusive: null,
  });
  expect(windowAt(now, [{ ...samples[0], value: '49999.99' }, ...samples])).toMatchObject({
    status: 'conflicting',
    requiredRemainingAverage: null,
  });
  expect(
    windowAt(now, [{ ...samples[0], availableAt: now + 1 }, ...samples.slice(1)]),
  ).toMatchObject({
    status: 'incomplete',
    observedCount: 29,
    requiredRemainingAverage: null,
  });
  expect(windowAt(close)).toMatchObject({
    status: 'complete',
    calculatedDirection: 'DOWN',
    remainingCount: 0,
    requiredRemainingAverage: null,
  });
  expect(
    readSettlementWindow({ contract: { ...contract, target: 49000 }, asOf: now, samples }),
  ).toMatchObject({
    status: 'unverified',
    source: null,
  });
});

it('keeps an undocumented halfway tie unresolved and uses the exact quoted target', () => {
  const around = (price) => samples.map((row) => ({ ...row, value: price }));
  expect(windowAt(close, around('49999.995'))).toMatchObject({
    calculatedDirection: null,
    status: 'ambiguous-rounding',
  });
  expect(windowAt(close, around('49999.99500001')).calculatedDirection).toBe('UP');
  expect(windowAt(close, around('49999.99499999')).calculatedDirection).toBe('DOWN');
  expect(windowAt(close, around('50000.00')).calculatedDirection).toBe('UP');
});

it('uses the preceding quarter-hour close as the opening average, excluding Coinbase observations', () => {
  const earlier = samples.map(({ eventAt, ...row }) => ({
    ...row,
    eventAt: eventAt - 900000,
    receivedAt: marketStart,
    availableAt: marketStart,
  }));
  const trades = earlier.map(({ eventAt, receivedAt, availableAt }) => ({
    eventAt,
    receivedAt,
    availableAt,
    price: 50001,
  }));
  const read = (samples) =>
    readSettlementWindow({ contract, asOf: marketStart, opening: true, samples, trades });
  expect(read(earlier)).toMatchObject({
    observedAverage: 49999.75,
    coinbaseAverage: 50001,
    observedCount: 60,
    coinbaseCount: 60,
    calculatedDirection: null,
  });
  expect(read([])).toMatchObject({
    observedAverage: null,
    coinbaseAverage: 50001,
    status: 'unavailable',
  });
});

it('waits for exchange continuity and both clocks before using a clock-leading Coinbase execution', () => {
  const capture = createRoundPressureCapture();
  const stream = createCoinbaseTrades({ captureExecutions: true, onTape: capture.onTape });
  const slot = marketStart;
  const receivedAt = slot - 1200;
  const tradeAt = slot - 300;
  stream.apply({ type: 'last_match', trade_id: 60 }, slot - 4000);
  expect(
    stream.apply(
      {
        type: 'match',
        trade_id: 61,
        time: new Date(tradeAt).toISOString(),
        price: '50001',
        size: '1',
        side: 'buy',
      },
      receivedAt,
    ),
  ).toBeNull();
  expect(
    stream.apply(
      { type: 'heartbeat', last_trade_id: 61, time: new Date(slot + 100).toISOString() },
      slot - 750,
    ),
  ).toBeNull();
  stream.getSnapshot(slot, { available: false });
  expect(capture.readSamples(slot - 1000, slot, slot)).toHaveLength(0);
  stream.getSnapshot(slot + 200, { available: false });
  const trades = capture.readSamples(slot - 1000, slot, slot + 200);
  expect(trades).toMatchObject([
    {
      tradeAt,
      receivedAt,
      heartbeatAt: slot - 750,
      confirmedThrough: slot + 100,
      availableAt: slot + 200,
    },
  ]);
  const read = (overrides = {}, asOf = slot + 200) =>
    readSettlementWindow({
      contract,
      asOf,
      opening: true,
      trades: [{ ...trades[0], ...overrides }],
    });
  expect(read()).toMatchObject({
    coinbaseCount: 1,
    coinbaseClockLeadCount: 1,
    coinbaseAverage: 50001,
    observedCount: 0,
    observedAverage: null,
  });
  expect(read({}, slot + 199).coinbaseCount).toBe(0);
  for (const changes of [
    { confirmedThrough: undefined },
    { confirmedThrough: slot - 1 },
    { confirmedThrough: slot + 201 },
    { heartbeatAt: slot + 201 },
    { receivedAt: tradeAt - 2001 },
    { tradeAt: slot + 1 },
  ]) {
    expect(read(changes).coinbaseCount).toBe(0);
  }
});

it('subscribes only with explicit authorization, and closes the shared read-only feed', () => {
  const socket = Object.assign(new EventEmitter(), { terminate: jest.fn(), send: jest.fn() });
  const Socket = jest.fn(() => socket);
  const settings = {
    Socket,
    now: () => close,
    sign: () => ({}),
    environment: { KALSHI_API_KEY_ID: 'fixture', KALSHI_PRIVATE_KEY: 'fixture' },
  };
  startSettlementFeed(settings)();
  expect(Socket).not.toHaveBeenCalled();
  settings.environment.KALSHI_BRTI_ENABLED = '1';
  const stop = startSettlementFeed(settings);
  const release = startSettlementFeed(settings);
  try {
    socket.emit('open');
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({
      cmd: 'subscribe',
      params: { channels: ['cfbenchmarks_value'], index_ids: ['BRTI'] },
    });
    socket.emit('message', JSON.stringify(frame(close)));
    socket.emit('message', JSON.stringify(frame(close + 1000)));
    socket.emit('message', JSON.stringify({ ...frame(close), type: 'ticker' }));
    expect(readSettlementSamples(start, close, close)).toHaveLength(1);
    expect(readSettlementSamples(start, close, close - 1)).toHaveLength(0);
  } finally {
    stop();
    release();
  }
  expect(socket.terminate).toHaveBeenCalledTimes(1);
});

const input = {
  direction: 'DOWN',
  openingProbabilityUp: 0.1,
  startsAt: marketStart,
  observedAt: close - 30000,
  checkpoint: 30,
  features: { normalizedDistance: -0.1, requiredMove: null, invalidated: false },
};
const completed = Array.from({ length: 120 }, (_, index) => ({
  startsAt: marketStart - 900000 * (index + 2),
  expiresAt: marketStart - 900000 * (index + 1),
  knownAt: marketStart - 10000,
  outcome: 'DOWN',
  features: input.features,
  checkpoint: 30,
}));

it('requires positive evidence of support and never interprets a small lower loss bound as support', () => {
  expect(getAdverseFrequencyLowerBound(20, 20)).toBeCloseTo(0.8808, 3);
  expect(getAdverseFrequencyLowerBound(25, 25)).toBeGreaterThan(0.9);
  expect(getRecoveryCheckpoint(30.2)).toBe(40);
  expect(getRecoveryCheckpoint(60.2)).toBe(120);
  expect(estimateRecovery(input, completed.slice(0, 20))).toMatchObject({
    status: 'Insufficient evidence',
    probabilityWin: null,
  });
  const balanced = completed.map((row, index) => ({ ...row, outcome: index % 2 ? 'UP' : 'DOWN' }));
  expect(estimateRecovery(input, balanced)).toMatchObject({
    status: 'Uncertain',
    probabilityWin: 0.5,
  });
  const winning = estimateRecovery(input, completed);
  expect(winning.status).toBe('Supported');
  expect(winning.probabilityWin + winning.probabilityUp).toBe(1);
  expect(estimateRecovery(input, balanced, winning).status).toBe('Deteriorating');
  const losing = estimateRecovery(
    input,
    completed.map((row) => ({ ...row, outcome: 'UP' })),
  );
  expect(losing.status).toBe('High loss probability');
  expect(losing.probabilityWin).toBeLessThan(0.01);
  expect(losing.changeSinceOpening).toBeCloseTo(losing.probabilityWin - 0.9);
  expect(input.direction).toBe('DOWN');
});

it('separates checkpoints, unobserved outcomes, partial windows and overlapping rounds', () => {
  const extra = [
    { knownAt: close },
    { checkpoint: 90 },
    { expiresAt: marketStart + 1 },
    { outcome: null },
    { features: { normalizedDistance: 0, requiredMove: 1 } },
  ].map((change) => ({ ...completed[0], ...change }));
  expect(estimateRecovery(input, [...completed, ...extra])).toEqual(
    estimateRecovery(input, completed),
  );
});
