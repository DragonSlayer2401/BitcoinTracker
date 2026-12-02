/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { createOpeningRoundWebService } from '@/services/research/openingRound/openingRound.service';
import {
  startOpeningRoundScheduler,
  startLocalOpeningRecorder,
} from '@/services/research/openingRound/openingRoundScheduler.service';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketStart, marketAt, indexFeeds } from '../helpers/openingFixtures';

jest.mock('server-only', () => ({}));
jest.mock('@/services/research/openingRound/openingRound.service', () => ({
  ...jest.requireActual('@/services/research/openingRound/openingRound.service'),
  captureScheduledOpening: jest.fn(async () => ({
    round: getOpeningRound(Date.now()),
    status: 'missed-opening',
  })),
  prepareScheduledOpening: jest.fn(async () => null),
}));

it('records the opening without a browser while spot and history requests are still pending', async () => {
  jest.useFakeTimers({ now: marketStart - 75_000 });
  const client = createClient({ url: ':memory:' });
  const repository = createResearchRepository({ client });
  let finishHistory;
  const history = new Promise((resolve) => {
    finishHistory = resolve;
  });
  let finishCandles;
  const candles = new Promise((resolve) => {
    finishCandles = resolve;
  });
  let index;
  const worker = createOpeningRoundWebService({
    repository,
    loadCandles: () => candles,
    loadBenchmark: async () => {
      index = indexFeeds(Date.now());
      return index.presentationBenchmark;
    },
    readReference: () => index.chartReferenceBatch,
    loadModel: async () => ({ model: null }),
    loadSpotHistory: () => history,
    loadIndexHistory: () => history,
    loadMarkets: async () => ({ markets: [marketAt(Date.now(), 49_900)] }),
  });
  const stop = startOpeningRoundScheduler({ prepare: worker.prepare, capture: worker.capture });
  const round = getOpeningRound(marketStart);
  try {
    await jest.advanceTimersByTimeAsync(14_999);
    expect(await repository.readOpeningRound(round)).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    const early = await repository.readOpeningRound(round);
    expect(early).toMatchObject({
      status: 'issued',
      technicalObservedAt: marketStart - 60_000,
      technical: { decisionAt: marketStart - 60_000 },
      decision: { side: 'UP', issuedAt: marketStart - 60_000, reference: null },
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const linked = await repository.readOpeningRound(round);
    expect(linked.technical).toEqual(early.technical);
    expect(linked.decision).toMatchObject({
      side: 'UP',
      issuedAt: early.decision.issuedAt,
      reference: { target: 49_900 },
    });
  } finally {
    stop();
    finishCandles([]);
    finishHistory({ minutes: [] });
    await jest.advanceTimersByTimeAsync(0);
    client.close();
    jest.useRealTimers();
  }
});

it('checks the new active round while the previous round is busy and retries a reference write', async () => {
  jest.useFakeTimers({ now: marketStart - 500 });
  const round = getOpeningRound(marketStart);
  let finishPrevious;
  const previous = new Promise((resolve) => {
    finishPrevious = resolve;
  });
  const capture = jest
    .fn()
    .mockReturnValueOnce(previous)
    .mockRejectedValueOnce(new Error('Storage busy'))
    .mockResolvedValue({ round, status: 'issued' });
  const report = jest.fn();
  const stop = startOpeningRoundScheduler({ prepare: async () => {}, capture, report });
  try {
    await jest.advanceTimersByTimeAsync(500);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(capture).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(capture).toHaveBeenCalledTimes(3);
    stop();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    finishPrevious({ round: getOpeningRound(marketStart - 500), status: 'missed-opening' });
    stop();
    jest.useRealTimers();
  }
});

it('retires the old at-open timers once when a running dev server adopts the pre-round protocol', () => {
  jest.useFakeTimers({ now: marketStart + 60_000 });
  const key = Symbol.for('bitcointracker.openingRoundScheduler');
  const oldStop = jest.fn();
  const priorGlobalStop = jest.fn();
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NODE_ENV: 'development',
  });
  process[key] = oldStop;
  globalThis[key] = priorGlobalStop;
  try {
    startLocalOpeningRecorder();
    const replacement = process[key];
    startLocalOpeningRecorder();
    expect(oldStop).toHaveBeenCalledTimes(1);
    expect(priorGlobalStop).toHaveBeenCalledTimes(1);
    expect(process[key]).toBe(replacement);
    expect(jest.getTimerCount()).toBe(1);
  } finally {
    process[key]?.();
    delete process[key];
    delete globalThis[key];
    environment.restore();
    jest.useRealTimers();
  }
});
