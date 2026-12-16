/** @jest-environment node */
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { writeCollectorState } from '@/services/research/collectorStorage.service';
import { createTechnicalStructureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils';
import {
  createSpecifiedMarket,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { createResearchRepository } from '@/services/research/research.repository';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import { createCollectorHealthService } from '@/services/research/collectorHealth.service';
import { patternFeeds } from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import { runResearchCollector } from '../../runResearchCollector';

jest.mock('server-only', () => ({}));
const at = marketStart + 880_000;

let dir, client, repository, statePath;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'bitcoin-chart-collector-'));
  client = createClient({ url: ':memory:' });
  repository = createResearchRepository({ client, mode: 'local-database' });
  statePath = path.join(dir, 'collector.json');
});
afterEach(async () => {
  client.close();
  await rm(dir, { recursive: true, force: true });
});

const options = (time = at, price = 50_000) => {
  const market = createSpecifiedMarket({
    now: time,
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });
  return {
    once: true,
    recoveryArchive: null,
    statePath,
    repository,
    now: () => time,
    log: jest.fn(),
    loadModel: async () => ({ model: null }),
    loadMarkets: async () => ({ markets: [market] }),
    loadCandles: async () => patternFeeds(time, price).candles,
    loadTradeForecast: async () => null,
    loadTicker: async () => null,
    loadTrade: async () => null,
    loadSpotHistory: () => ({ minutes: [] }),
    loadMarket: async () => null,
    loadReviewMarket: async () => null,
  };
};

it('preserves the next-round call across restarts and scores its journal from the continuous collector', async () => {
  let time = marketStart - 60_000;
  const store = createResearchRepository({ client, now: () => time });
  const loadJournalPrices = jest.fn(async ({ ticker, startsAt, expiresAt }) => ({
    ticker,
    startsAt,
    expiresAt,
    throughAt: time,
    highYesBps: 8500,
    lowYesBps: 5000,
    complete: false,
  }));
  const run = (price, overrides) =>
    runResearchCollector({
      ...options(time, price),
      repository: store,
      loadJournalPrices,
      ...overrides,
    });
  await run(50_090);
  const round = getOpeningRound(marketStart);
  const original = await store.readOpeningRound(round, time);
  expect(original).toMatchObject({
    status: 'issued',
    decision: { side: 'UP', issuedAt: time, reference: null },
    technical: { decisionAt: time, trend: { side: 'UP' } },
  });
  time = marketStart;
  await run(45_000);
  const linked = await store.readOpeningRound(round, time);
  expect(linked.technical).toEqual(original.technical);
  expect(linked.decision).toMatchObject({
    side: 'UP',
    issuedAt: original.decision.issuedAt,
    reference: { ticker: expect.any(String) },
  });
  time += 180_000;
  await run(45_000);
  expect(await store.readOpeningRound(round, time)).toEqual(linked);
  expect(await store.readRoundAssessment(round, time)).toMatchObject({ round, observedAt: time });
  expect(loadJournalPrices).not.toHaveBeenCalled();
  expect((await store.readForecastJournal()).entries[0].status).toBe('pending');

  const controller = new AbortController();
  await run(45_000, {
    once: false,
    signal: controller.signal,
    sleep: async () => controller.abort(),
  });
  expect(loadJournalPrices).toHaveBeenCalledTimes(1);
  expect(loadJournalPrices).toHaveBeenCalledWith({
    ticker: linked.decision.reference.ticker,
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    asOf: time,
  });
  expect((await store.readForecastJournal()).entries[0]).toMatchObject({
    prediction: 'UP',
    outcome: null,
    status: 'correct',
    resultReason: 'price_threshold',
  });
  expect(await store.readOpeningRound(round, time)).toEqual(linked);
});

it('refreshes a stale candle each second in the last minute and stops retrying after issuance', async () => {
  const firstCheckedAt = marketStart - 60_000;
  const readyAt = firstCheckedAt + 7000;
  let time = firstCheckedAt - 1000;
  const store = createResearchRepository({ client, now: () => time });
  const controller = new AbortController();
  const checks = [];
  const round = getOpeningRound(marketStart);
  await runResearchCollector({
    ...options(time),
    once: false,
    now: () => time,
    repository: store,
    loadCandles: () => {
      checks.push(time);
      return time < readyAt
        ? patternFeeds(firstCheckedAt - 1).candles
        : patternFeeds(time, 49_999, -1).candles;
    },
    signal: controller.signal,
    sleep: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      if (time < readyAt) expect(await store.readOpeningRound(round)).toBeNull();
      if (time >= readyAt + 2000) controller.abort();
      else time += 1000;
    },
  });
  expect(checks).toEqual(Array.from({ length: 9 }, (_, i) => firstCheckedAt - 1000 + i * 1000));
  expect(await store.readOpeningRound(round)).toMatchObject({
    technical: {
      decisionAt: readyAt,
      readiness: { firstCheckedAt, lastReason: 'stale_completed_candle' },
    },
    decision: { side: 'DOWN', issuedAt: readyAt },
  });
});

it('persists the first usable startup price while contract discovery is still pending', async () => {
  const time = marketStart - 60_000;
  const store = createResearchRepository({ client, now: () => time });
  let finishMarkets, confirm;
  const markets = new Promise((resolve) => {
    finishMarkets = resolve;
  });
  const saved = new Promise((resolve) => {
    confirm = resolve;
  });
  const run = runResearchCollector({
    ...options(time),
    loadMarkets: () => markets,
    repository: {
      ...store,
      observeOpeningRound: async (input) => {
        const record = await store.observeOpeningRound(input);
        if (input.technical) confirm(record);
        return record;
      },
    },
  });
  try {
    const early = await saved;
    expect(early).toMatchObject({
      technicalObservedAt: time,
      decision: { issuedAt: time, side: 'UP', reference: null },
    });
  } finally {
    finishMarkets({ markets: [] });
    await run;
  }
});

it('continues checking the next round while the chart archive is blocked', async () => {
  let time = at;
  const store = createResearchRepository({ client, now: () => time });
  const controller = new AbortController();
  let confirm;
  const saved = new Promise((resolve) => {
    confirm = resolve;
  });
  const input = options(time);
  await runResearchCollector({
    ...input,
    once: false,
    now: () => time,
    operationTimeoutMs: 4000,
    signal: controller.signal,
    sleep: async () => controller.abort(),
    loadCandles: () => patternFeeds(time === at ? at - 60_000 : time).candles,
    repository: {
      ...store,
      observeOpeningRound: async (packet) => {
        const opening = await store.observeOpeningRound(packet);
        if (packet.technical) confirm(opening);
        return opening;
      },
      persistChartEvidence: async (rows) => {
        time += 1000;
        await saved;
        await store.persistChartEvidence(rows);
      },
    },
  });
  expect((await saved).technical).toMatchObject({
    decisionAt: at + 1000,
    readiness: { firstCheckedAt: at, lastReason: 'stale_completed_candle' },
  });
  const archive = await store.readChartEvidence({ limit: 10 });
  expect(archive.rows[0].chartIssue.decisionAt).toBe(at);
}, 10_000);

it('ignores candle receipts arriving after the collector stops accepting work', async () => {
  const store = createResearchRepository({ client, now: () => at });
  let finish;
  const delayed = new Promise((resolve) => {
    finish = resolve;
  });
  const controller = new AbortController();
  await runResearchCollector({
    ...options(),
    repository: store,
    once: false,
    signal: controller.signal,
    loadCandles: () => delayed,
    sleep: async () => {
      controller.abort();
      finish(patternFeeds(at).candles);
    },
  });
  expect(await store.readOpeningRound(getOpeningRound(at + 20_000))).toBeNull();
});

it.each(['ticker', 'public executions'])(
  'records independently received spot guidance from %s during collector startup while candle loading is stalled',
  async (transport) => {
    let time = marketStart - 60_000;
    const store = createResearchRepository({ client, now: () => time });
    const run = (overrides = {}) =>
      runResearchCollector({ ...options(time, 50090), repository: store, ...overrides });
    await run();
    time = marketStart;
    await run();
    time += 120000;
    let release;
    const delayed = new Promise((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const trade = { price: 49000, time: time - 100, receivedAt: time };
    const loadTicker = jest.fn(async () =>
      transport === 'ticker' ? trade : { ...trade, time: time - 20_001 },
    );
    const loadTrade = jest.fn(async () => ({
      ...trade,
      sourceId: 'coinbase-btc-usd',
      instrument: 'BTC-USD',
      availableAt: time,
    }));
    await run({
      loadTicker,
      loadTrade,
      loadCandles: () => delayed,
      once: false,
      signal: controller.signal,
      sleep: async () => {
        controller.abort();
        release([]);
      },
      loadJournalPrices: async () => null,
    });
    expect(loadTicker).toHaveBeenCalledTimes(1);
    expect(loadTrade).toHaveBeenCalledTimes(transport === 'ticker' ? 0 : 1);
    const latest = await store.readRoundAssessment(getOpeningRound(time), time);
    expect(latest).toMatchObject({
      observedAt: time,
      thesis: {
        sourceId: 'coinbase-btc-usd',
        status: 'unavailable',
        settlementRisk: {
          version: 'coinbase-minute-close-risk-v1',
          currentPrice: trade.price,
          anchorAt: trade.time,
          anchorAvailableAt: time,
        },
      },
    });
  },
);

it('continues recording and releases the collector lock while optional historical pages are pending', async () => {
  const load = jest.fn(() => new Promise(() => {}));
  const recoveryArchive = {
    refresh: jest.fn(() => new Promise(() => {})),
    restore: jest.fn(() => new Promise(() => {})),
    read: () => null,
  };
  const report = await runResearchCollector({
    ...options(),
    recoveryArchive,
    loadSpotHistory: load,
    shutdownTimeoutMs: 1000,
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(recoveryArchive.refresh.mock.calls).toEqual([[12]]);
  expect(report.sourceId).toBe('coinbase-btc-usd');
  expect(report.issuedHorizons).toBeGreaterThan(0);
  await expect(runResearchCollector(options())).resolves.toMatchObject({
    sourceId: 'coinbase-btc-usd',
  });
});

it('archives the regular forecast and releases its lock while opening writes are stalled', async () => {
  const input = options();
  const blocked = new Promise(() => {});
  const observeOpeningRound = jest.fn(() => blocked);
  const report = await runResearchCollector({
    ...input,
    repository: { ...repository, observeOpeningRound },
    operationTimeoutMs: 1000,
    shutdownTimeoutMs: 150,
  });
  expect(report.issuedHorizons).toBeGreaterThan(0);
  expect(observeOpeningRound).toHaveBeenCalled();
  expect(observeOpeningRound).toHaveBeenCalledWith(
    expect.objectContaining({
      technical: expect.objectContaining({ schemaVersion: 'round-opening-technical-v2' }),
    }),
  );
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(1);
  expect(input.log).toHaveBeenCalledWith('Round opening storage shutdown timed out.');
  await expect(readFile(statePath + '.lock')).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(runResearchCollector(options())).resolves.toMatchObject({
    sourceId: 'coinbase-btc-usd',
  });
});

it('preserves source-specific structural history while saving the upcoming chart trend', async () => {
  const input = options();
  const store = createResearchRepository({ client, now: () => at });
  await runResearchCollector({ ...input, repository: store });
  const saved = await store.readOpeningRound(getOpeningRound(at + 20_000), at);
  const checkpoint = JSON.parse(
    gunzipSync(await readFile(statePath + '.structure.coinbase-btc-usd.json.gz')).toString('utf8'),
  );
  expect(saved).toMatchObject({
    technicalObservedAt: at,
    technical: { decisionAt: at, trend: { side: 'UP' } },
  });
  expect(checkpoint).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    provenance: 'original-recording',
    decisionAt: at,
  });
});

it('reports the same-cutoff paths after structural restore when requested and preserves the ordinary chart archive', async () => {
  const input = options();
  const report = await runResearchCollector({ ...input, paths: true });
  const records = input.log.mock.calls
    .map(([message]) => String(message))
    .filter((message) => message.startsWith('{'))
    .map((message) => JSON.parse(message));
  const diagnostic = records.find((record) => record.type === 'price-path-assessment');
  expect(diagnostic).toMatchObject({
    decisionAt: at,
    pricePaths: { status: 'available', decisionAt: at },
    boundaryEvents: { status: 'available' },
    remainingEvents: { horizonMs: 20_000 },
    pathSettlement: {
      status: 'unavailable',
      remainingMs: 20_000,
      sourceId: 'coinbase-btc-usd',
      scenarios: [],
    },
  });
  expect(diagnostic.pathSettlement.pathIssueId).toBe(diagnostic.pricePaths.id);
  expect(report.settlementStatus).toBe('available');
  expect(records.filter((record) => record.type === 'price-path-assessment')).toHaveLength(1);
});

it('bounds a stalled structural restore and prevents a late read from starting a write after shutdown', async () => {
  let finishRead;
  const pending = new Promise((resolve) => {
    finishRead = resolve;
  });
  const write = jest.fn();
  const input = options();
  const report = await runResearchCollector({
    ...input,
    shutdownTimeoutMs: 150,
    structureStorage: { read: () => pending, write },
  });
  expect(report.issuedHorizons).toBeGreaterThan(0);
  expect(input.log).toHaveBeenCalledWith(
    expect.stringContaining('structure checkpoint shutdown timed out'),
  );
  await expect(readFile(statePath + '.lock')).rejects.toMatchObject({ code: 'ENOENT' });
  finishRead(null);
  await delay(0);
  expect(write).not.toHaveBeenCalled();
  await expect(runResearchCollector(options())).resolves.toMatchObject({
    sourceId: 'coinbase-btc-usd',
  });
});

it('continues recording while an active structural write retains exclusive ownership until it finishes', async () => {
  const input = options();
  let finishWrite, startWrite;
  const waiting = new Promise((resolve) => {
    finishWrite = resolve;
  });
  const started = new Promise((resolve) => {
    startWrite = resolve;
  });
  let ticks = 0;
  const controller = new AbortController();
  const write = jest.fn(async (...args) => {
    startWrite();
    await waiting;
    return writeCollectorState(...args);
  });
  const first = runResearchCollector({
    ...input,
    once: false,
    signal: controller.signal,
    now: () => at + ticks * 1000,
    shutdownTimeoutMs: 150,
    structureStorage: { read: () => null, write },
    sleep: async () => {
      await started;
      if (++ticks === 3) controller.abort();
    },
  });
  try {
    await first;
    expect(ticks).toBe(3);
    expect(write).toHaveBeenCalledTimes(1);
    await expect(runResearchCollector(options())).rejects.toThrow('Another collector lock exists');
  } finally {
    finishWrite();
  }
  // The old writer must finish its atomic rename before the lock is released.
  for (let attempt = 0; attempt < 100; attempt++) {
    const lock = await readFile(statePath + '.lock').catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (!lock) break;
    await delay(20);
  }
  expect(write).toHaveBeenCalledTimes(1);
  const file = statePath + '.structure.coinbase-btc-usd.json.gz';
  expect(JSON.parse(gunzipSync(await readFile(file)).toString('utf8')).decisionAt).toBe(at);
  await expect(runResearchCollector(options(at + 5000))).resolves.toMatchObject({
    sourceId: 'coinbase-btc-usd',
  });
});

it('keeps the chart issue and durable forecast when structure analysis throws', async () => {
  const input = options();
  const write = jest.fn();
  const report = await runResearchCollector({
    ...input,
    structureStorage: {
      read: () => null,
      write,
      createTracker: () => ({
        observe: () => {
          throw new Error('Invalid structural state');
        },
      }),
    },
  });
  expect(input.log).toHaveBeenCalledWith(
    expect.stringContaining('Could not analyze coinbase-btc-usd structure'),
  );
  expect(report.settlementStatus).toBe('available');
  expect(write).not.toHaveBeenCalled();
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(1);
});

it('archives real chart issues once per observed minute and resolves only from an official result', async () => {
  const old = '{"recorderId":"old","pendingRows":[{"event":"decision"}]}\n';
  await writeFile(statePath, old);
  const report = await runResearchCollector(options());
  const {
    rows: [issued],
  } = await repository.readChartEvidence({ limit: 50 });
  expect(issued).toMatchObject({
    event: 'forecast',
    recordedAt: at,
    chartIssue: {
      schemaVersion: 'chart-price-forecast-v2',
      decisionAt: at,
      series: { sourceId: 'coinbase-btc-usd' },
      provenance: 'original-recording',
    },
    settlement: { status: 'available', cutoff: at, quality: 'coinbase-close-projection' },
  });
  expect(report.issuedHorizons).toBeGreaterThan(0);
  await runResearchCollector(options(at + 1000, 70_000));
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toEqual([issued]);
  const expired = at + 25_000;
  const market = createSpecifiedMarket({ now: expired });
  const after = { ...options(expired), loadMarkets: async () => ({ markets: [] }) };
  await runResearchCollector({
    ...after,
    loadMarket: async () => ({ ...market, status: 'closed', settlementPrice: market.target + 10 }),
  });
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toEqual([issued]);
  await runResearchCollector({
    ...after,
    loadMarket: async () => ({
      ...market,
      status: 'settled',
      result: 'yes',
      settlementPrice: market.target + 10,
    }),
  });
  const archive = await repository.readChartEvidence({ limit: 50 });
  expect(archive.rows).toHaveLength(2);
  expect(archive.rows[1]).toMatchObject({
    event: 'outcome',
    contractTicker: issued.contractTicker,
    outcome: { result: 'yes' },
  });
  expect(
    (await createCollectorHealthService(repository).getCollectorHealth({ now: expired })).counts,
  ).toMatchObject({ forecasts: 1, projected: 1, outcomes: 1 });
  expect(await readFile(statePath, 'utf8')).toBe(old);
});

it('drains the exact original outbox after a failed archive write even when a later price changes', async () => {
  const original = options();
  const failing = {
    ...repository,
    persistChartEvidence: async () => {
      throw new Error('storage interrupted');
    },
  };
  await expect(runResearchCollector({ ...original, repository: failing })).rejects.toThrow(
    'storage interrupted',
  );
  const pending = JSON.parse(await readFile(statePath + '.chart.json', 'utf8'));
  expect(pending.pendingRows).toHaveLength(1);
  const incompatible = {
    ...pending,
    pendingRows: [{ ...pending.pendingRows[0], version: 'earlier-event' }],
  };
  const originalQueue = JSON.stringify(incompatible);
  await writeFile(statePath + '.chart.json', originalQueue);
  await expect(runResearchCollector(options(at + 1000))).rejects.toMatchObject({
    code: 'COLLECTOR_STATE_INVALID',
  });
  expect(await readFile(statePath + '.chart.json', 'utf8')).toBe(originalQueue);
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(0);
  await writeFile(statePath + '.chart.json', JSON.stringify(pending));
  await runResearchCollector(options(at + 1000, 70_000));
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toEqual(pending.pendingRows);
  expect(JSON.parse(await readFile(statePath + '.chart.json', 'utf8')).pendingRows).toEqual([]);
});

it('records a withheld estimate when Coinbase prices are missing', async () => {
  const report = await runResearchCollector({ ...options(), loadCandles: () => [] });
  expect(report.settlementStatus).toBe('unavailable');
  const {
    rows: [saved],
  } = await repository.readChartEvidence({ limit: 50 });
  expect(saved.chartIssue.series.sourceId).toBe('coinbase-btc-usd');
  expect(saved.horizonForecasts).toEqual(report.horizonForecasts);
  expect(saved.horizonForecasts.filter((row) => row.status === 'issued').length).toBe(
    report.issuedHorizons,
  );
  expect(saved.settlement).toMatchObject({
    probabilityYes: null,
    probabilityNo: null,
    reason: expect.any(String),
  });
});

it('resumes technical structure separately from archived forecasts and retains an unreadable checkpoint', async () => {
  const file = statePath + '.structure.coinbase-btc-usd.json.gz';
  const read = async () => JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
  await runResearchCollector(options());
  const first = await read();
  expect(first).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    decisionAt: at,
    provenance: 'original-recording',
  });
  expect(() => createTechnicalStructureTracker([first])).not.toThrow();
  await runResearchCollector(options(at + 1000));
  expect((await read()).decisionAt).toBe(at + 1000);
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(1);
  await writeFile(file, 'damaged structural checkpoint');
  const retry = options(at + 2000);
  await runResearchCollector(retry);
  expect(retry.log).toHaveBeenCalledWith(expect.stringContaining('Existing file retained'));
  expect(await readFile(file, 'utf8')).toBe('damaged structural checkpoint');
});
it('keeps independent collectors’ original vintages when they observe the same minute in one archive', async () => {
  await runResearchCollector(options());
  await runResearchCollector({
    ...options(at + 1000, 70_000),
    statePath: path.join(dir, 'other.json'),
  });
  const { rows } = await repository.readChartEvidence({ limit: 50 });
  expect(rows.map((row) => row.recordedAt)).toEqual([at, at + 1000]);
  expect(new Set(rows.map((row) => row.recorderId)).size).toBe(2);
  expect(new Set(rows.map((row) => row.eventId)).size).toBe(2);
});

it('prevents a second process from writing to the same recording state', async () => {
  let open, release;
  const writing = new Promise((resolve) => {
    open = resolve;
  });
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const first = runResearchCollector({
    ...options(),
    repository: {
      ...repository,
      persistChartEvidence: async (rows) => {
        open();
        await hold;
        return repository.persistChartEvidence(rows);
      },
    },
  });
  try {
    await writing;
    await expect(runResearchCollector(options())).rejects.toThrow('Another collector lock exists');
  } finally {
    release();
    await first;
  }
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(1);
});

it('retains an invalid sidecar for recovery and does not substitute a new recorder', async () => {
  const bytes = JSON.stringify({ recorderId: 'invalid', state: { version: 2 }, pendingRows: [] });
  await writeFile(statePath + '.chart.json', bytes);
  await expect(runResearchCollector(options())).rejects.toMatchObject({
    code: 'COLLECTOR_STATE_INVALID',
  });
  expect(await readFile(statePath + '.chart.json', 'utf8')).toBe(bytes);
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toEqual([]);
});
