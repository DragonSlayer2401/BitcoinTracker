/** @jest-environment node */
import { execFile } from 'node:child_process';
import { advanceLearning } from '@/services/research/probabilistic/learning.repository';
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { createOpeningRoundWebService } from '@/services/research/openingRound/openingRound.service';
import { startOwnedRoundRecorder } from '@/services/research/openingRound/openingRoundOwnership.service';
import { refreshCoinbaseRecoveryHistory } from '@/services/coinbase/coinbaseRecoveryHistory.service';
import {
  startOpeningRoundScheduler,
  startLocalOpeningRecorder,
} from '@/services/research/openingRound/openingRoundScheduler.service';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { researchFeatureVersion } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/contextMeasurements.utils';
import { marketStart, marketAt, patternFeeds } from '../helpers/openingFixtures';

jest.mock('server-only', () => ({}));
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFile: jest.fn((file, args, options, done) => done(null, { stdout: '', stderr: '' })),
}));
jest.mock('@/services/coinbase/roundPressure.service', () => ({
  startRoundPressureCapture: jest.fn(() => () => {}),
  readRoundPressure: jest.fn(() => null),
  readCoinbaseReferenceSamples: jest.fn(() => []),
}));
jest.mock('@/services/coinbase/coinbaseRecoveryHistory.service', () => ({
  refreshCoinbaseRecoveryHistory: jest.fn(async () => {}),
}));
jest.mock('@/services/research/openingRound/openingRoundOwnership.service', () => ({
  startOwnedRoundRecorder: jest.fn(({ start }) => start()),
}));
jest.mock('@/services/research/forecastJournal/forecastJournalRecording.service', () => ({
  checkForecastJournalPrices: jest.fn(async () => {}),
  recordScheduledReviews: jest.fn(async () => {}),
}));
jest.mock('@/services/research/roundMonitoring/roundMonitoring.service', () => ({
  checkScheduledRoundSettlement: jest.fn(async () => {}),
  observeScheduledRound: jest.fn(async () => {}),
}));
jest.mock('@/services/research/openingRound/openingRound.service', () => ({
  ...jest.requireActual('@/services/research/openingRound/openingRound.service'),
  captureScheduledOpening: jest.fn(async () => ({
    round: getOpeningRound(Date.now()),
    status: 'missed-opening',
  })),
  prepareScheduledOpening: jest.fn(async () => null),
}));

it('records the opening and its official settlement without a browser even when price history is delayed', async () => {
  jest.useFakeTimers({ now: marketStart - 75_000 });
  const client = createClient({ url: ':memory:' });
  const repository = createResearchRepository({ client });
  let finishHistory;
  const history = new Promise((resolve) => {
    finishHistory = resolve;
  });
  refreshCoinbaseRecoveryHistory.mockClear().mockImplementationOnce(() => history);
  const worker = createOpeningRoundWebService({
    repository,
    loadCandles: () => patternFeeds(Date.now()).candles,
    loadTicker: async () => null,
    loadTrade: async () => null,
    loadModel: async () => ({ model: null }),
    loadSpotHistory: () => history,
    loadMarkets: async () => ({ markets: [marketAt(Date.now(), 49_900)] }),
  });
  const loadMarket = jest.fn(async () => ({
    ...marketAt(marketStart, 49_900),
    receivedAt: Date.now(),
    settledAt: Date.now(),
    status: 'finalized',
    result: 'yes',
    settlementPrice: 50_000,
  }));
  const monitor = createRoundMonitor({ repository, loadMarket });
  const capture = jest.fn(worker.capture);
  const checkPrices = jest.fn(async () => {});
  const review = jest.fn(() => repository.maintainRoundReviews());
  let settlement;
  const stop = startOpeningRoundScheduler({
    prepare: worker.prepare,
    capture,
    checkPrices,
    review,
    drainFeeds: worker.drain,
    settle: () => {
      settlement = monitor.checkSettlement();
      return settlement;
    },
  });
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
    expect(refreshCoinbaseRecoveryHistory).toHaveBeenCalledWith(12);
    await jest.advanceTimersByTimeAsync(60_000);
    const linked = await repository.readOpeningRound(round);
    expect(linked.technical).toEqual(early.technical);
    expect(linked.decision).toMatchObject({
      side: 'UP',
      issuedAt: early.decision.issuedAt,
      reference: { target: 49_900 },
    });
    expect(loadMarket).not.toHaveBeenCalled();
    // No new opening was recorded while the server was asleep. The expired call still settles.
    capture.mockResolvedValue({
      round: getOpeningRound(round.expiresAt),
      status: 'missed-opening',
    });
    jest.setSystemTime(round.expiresAt + 10_000);
    await jest.advanceTimersByTimeAsync(10_000);
    await settlement;
    expect(checkPrices).toHaveBeenCalled();
    expect(loadMarket).toHaveBeenCalledWith(linked.decision.reference.ticker);
    const restarted = createResearchRepository({ client });
    expect(await restarted.readRoundAssessment(round)).toMatchObject({
      openingDecisionAt: early.decision.issuedAt,
      outcome: { result: 'yes', marketTicker: linked.decision.reference.ticker },
    });
    await jest.advanceTimersByTimeAsync(10_000);
    await review.mock.results.at(-1).value;
    // The CLI projected the verified outcome while the dashboard remained closed.
    const durable = await client.execute({
      sql: 'SELECT prediction,outcome FROM round_learning_reviews WHERE starts_at=?',
      args: [round.startsAt],
    });
    expect(durable.rows[0]).toMatchObject({ prediction: 'UP', outcome: 'UP' });
    expect(await restarted.readTrainingProgress()).toMatchObject({
      eligible: 1,
      verified: 1,
      completed: 1,
      required: 480,
    });
  } finally {
    const stopped = stop();
    finishHistory({ minutes: [] });
    await jest.advanceTimersByTimeAsync(0);
    await stopped;
    client.close();
    jest.useRealTimers();
  }
});

it('records a failed review, retries automatically and resumes the next quarter-hour', async () => {
  jest.useFakeTimers({ now: marketStart + 60000 });
  const client = createClient({ url: ':memory:' });
  const repository = createResearchRepository({ client });
  await repository.initialize();
  const report = jest.fn();
  const learn = jest
    .fn(() => advanceLearning(client))
    .mockRejectedValueOnce(
      Object.assign(new Error('private worker details'), {
        stderr: 'SQLITE_BUSY other private details',
      }),
    );
  const stop = startOpeningRoundScheduler({
    learn,
    failure: repository.recordTrainingFailure,
    report,
  });
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledWith(
      expect.stringMatching(/^Probabilistic model training failed at [0-9T:.Z-]+$/),
    );
    expect(await repository.readTrainingProgress()).toMatchObject({
      lastFailureAt: marketStart + 60000,
      lastFailureReason: 'Database busy',
      retryAt: marketStart + 120000,
    });
    await jest.advanceTimersByTimeAsync(59999);
    expect(learn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await learn.mock.results.at(-1).value;
    expect(await repository.readTrainingProgress()).toMatchObject({
      lastReviewAt: marketStart + 120000,
      retryAt: null,
      nextReviewAt: marketStart + 960000,
    });
    await jest.advanceTimersByTimeAsync(840000);
    expect(learn).toHaveBeenCalledTimes(3);
  } finally {
    await stop();
    client.close();
    jest.useRealTimers();
  }
});

it('rechecks the new minute on each opening tick and issues on its first complete receipt', async () => {
  const firstCheckedAt = marketStart - 60_000;
  const readyAt = firstCheckedAt + 7000;
  jest.useFakeTimers({ now: marketStart - 75_000 });
  const client = createClient({ url: ':memory:' });
  const repository = createResearchRepository({ client });
  const round = getOpeningRound(marketStart);
  const checks = [];
  const worker = createOpeningRoundWebService({
    repository,
    loadCandles: () => {
      const at = Date.now();
      checks.push(at);
      return at < readyAt
        ? patternFeeds(firstCheckedAt - 1, 51_000, -1).candles
        : patternFeeds(at).candles;
    },
    // The alternate trend arrives first, while the closing candle is still outstanding.
    loadTicker: () => ({
      price: 50_000 + Math.floor((marketStart - Date.now()) / 1000),
      time: Date.now() - 100,
      receivedAt: Date.now(),
    }),
    loadModel: () => ({ model: null }),
    loadSpotHistory: () => ({ minutes: [] }),
  });
  const stop = startOpeningRoundScheduler({
    prepare: worker.prepare,
    drainFeeds: worker.drain,
  });
  try {
    await jest.advanceTimersByTimeAsync(21_999);
    expect(await repository.readOpeningRound(round)).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    expect(checks.filter((at) => at >= firstCheckedAt)).toEqual(
      Array.from({ length: 8 }, (_, i) => firstCheckedAt + 1000 * i),
    );
    const opening = await repository.readOpeningRound(round);
    expect(opening).toMatchObject({
      status: 'issued',
      technical: {
        decisionAt: readyAt,
        readiness: { firstCheckedAt, lastReason: 'stale_completed_candle' },
        anchor: { eventAt: firstCheckedAt, availableAt: readyAt },
      },
      decision: { issuedAt: readyAt, side: 'UP' },
    });
    await jest.advanceTimersByTimeAsync(5000);
    expect(checks.at(-1)).toBe(readyAt);
    expect(await repository.readOpeningRound(round)).toEqual(opening);
  } finally {
    await stop();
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
    let drained = false;
    const stopped = stop().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
    finishPrevious({ round: getOpeningRound(marketStart - 500), status: 'missed-opening' });
    await stopped;
    expect(drained).toBe(true);
  } finally {
    finishPrevious({ round: getOpeningRound(marketStart - 500), status: 'missed-opening' });
    stop();
    jest.useRealTimers();
  }
});

it('contains a local recorder configuration error without logging the database URL', async () => {
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NODE_ENV: 'development',
  });
  const report = jest.spyOn(console, 'error').mockImplementation(() => {});
  const key = Symbol.for('bitcointracker.openingRoundScheduler');
  startOwnedRoundRecorder.mockImplementationOnce(() => {
    throw new Error('Invalid database URL containing-private-details');
  });
  try {
    startLocalOpeningRecorder();
    await new Promise((resolve) => setImmediate(resolve));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]).toEqual([
      expect.stringMatching(/could not start.*configuration/i),
    ]);
    expect(report.mock.calls[0][0]).not.toContain('containing-private-details');
    await expect(process[key]()).resolves.toBeUndefined();
  } finally {
    delete process[key];
    report.mockRestore();
    environment.restore();
  }
});

it('waits for the old owner to drain once when a running dev server adopts shared ownership', async () => {
  jest.useFakeTimers({ now: marketStart + 60_000 });
  const key = Symbol.for('bitcointracker.openingRoundScheduler');
  let finishOld;
  const oldStop = jest.fn(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      }),
  );
  const priorGlobalStop = jest.fn();
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NODE_ENV: 'development',
  });
  process[key] = Object.assign(oldStop, {
    protocol: 'owned-round-recorder-context-1.1-' + openingFeatureVersion,
  });
  globalThis[key] = priorGlobalStop;
  try {
    startLocalOpeningRecorder();
    const replacement = process[key];
    expect(replacement.protocol).toContain(researchFeatureVersion);
    startLocalOpeningRecorder();
    expect(oldStop).toHaveBeenCalledTimes(1);
    expect(priorGlobalStop).toHaveBeenCalledTimes(1);
    expect(process[key]).toBe(replacement);
    expect(jest.getTimerCount()).toBe(0);
    finishOld();
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(1);
    await replacement();
    expect(execFile).not.toHaveBeenCalled();
  } finally {
    finishOld?.();
    await process[key]?.();
    delete process[key];
    delete globalThis[key];
    environment.restore();
    jest.useRealTimers();
  }
});
