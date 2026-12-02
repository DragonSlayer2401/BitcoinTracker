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
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { createResearchRepository } from '@/services/research/research.repository';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import { createCollectorHealthService } from '@/services/research/collectorHealth.service';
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
  const values = Array.from({ length: 360 }, (_, i) => ({
    time: time - (359 - i) * 1000,
    value: (price - (359 - i) * 0.02).toFixed(2),
  }));
  const samples = values.map((row) => ({ time: row.time, price: Number(row.value) }));
  return {
    once: true,
    statePath,
    repository,
    now: () => time,
    log: jest.fn(),
    loadModel: async () => ({ model: null }),
    loadMarkets: async () => ({ markets: [market] }),
    loadBenchmark: async () => ({
      source: 'CF Benchmarks BRTI',
      status: 'live',
      available: true,
      receivedAt: time,
      samples,
      current: samples.at(-1),
    }),
    readReferenceBatch: () => ({ receivedAt: time, rows: values.slice(-91) }),
    loadCandles: async () => [],
    loadSpotHistory: () => ({ minutes: [] }),
    loadIndexHistory: () => ({ minutes: [] }),
    loadMarket: async () => null,
  };
};

it('predicts the next round before open and preserves that call across reference binding and a collector restart', async () => {
  let time = marketStart - 60_000;
  const store = createResearchRepository({ client, now: () => time });
  const run = (price) => runResearchCollector({ ...options(time, price), repository: store });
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

it('continues recording and releases the collector lock while optional historical pages are pending', async () => {
  const load = jest.fn(() => new Promise(() => {}));
  const report = await runResearchCollector({
    ...options(),
    loadSpotHistory: load,
    loadIndexHistory: load,
    shutdownTimeoutMs: 1000,
  });
  expect(load).toHaveBeenCalledTimes(2);
  expect(report.sourceId).toBe('cf-brti');
  expect(report.issuedHorizons).toBeGreaterThan(0);
  await expect(runResearchCollector(options())).resolves.toMatchObject({ sourceId: 'cf-brti' });
});

it('archives the regular forecast, stops paper services and releases its lock while opening writes are stalled', async () => {
  const input = options();
  const blocked = new Promise(() => {});
  const observeOpeningRound = jest.fn(() => blocked);
  const paper = { advance: jest.fn(), stop: jest.fn() };
  const advisor = { advance: jest.fn(), stop: jest.fn() };
  const report = await runResearchCollector({
    ...input,
    repository: { ...repository, observeOpeningRound },
    paperTradingService: paper,
    tradingAdvisorService: advisor,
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
  expect(
    [paper, advisor].every(
      (service) =>
        service.advance.mock.calls.length === 1 && service.stop.mock.calls[0]?.[0] === 'stopped',
    ),
  ).toBe(true);
  expect(input.log).toHaveBeenCalledWith('Round opening storage shutdown timed out.');
  await expect(readFile(statePath + '.lock')).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(runResearchCollector(options())).resolves.toMatchObject({ sourceId: 'cf-brti' });
});

it('preserves source-specific structural history while saving the upcoming chart trend', async () => {
  const input = options();
  const store = createResearchRepository({ client, now: () => at });
  await runResearchCollector({ ...input, repository: store });
  const saved = await store.readOpeningRound(getOpeningRound(at + 20_000), at);
  const checkpoint = JSON.parse(
    gunzipSync(await readFile(statePath + '.structure.cf-brti.json.gz')).toString('utf8'),
  );
  expect(saved).toMatchObject({
    technicalObservedAt: at,
    technical: { decisionAt: at, trend: { side: 'UP' } },
  });
  expect(checkpoint).toMatchObject({
    sourceId: 'cf-brti',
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
    pathSettlement: { status: 'available', remainingMs: 20_000, probabilityYes: null },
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
  await expect(runResearchCollector(options())).resolves.toMatchObject({ sourceId: 'cf-brti' });
});

it('continues ticks and stops services while an active structural write retains exclusive ownership until it finishes', async () => {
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
  const paper = { advance: jest.fn(), stop: jest.fn() };
  const write = jest.fn(async (...args) => {
    startWrite();
    await waiting;
    return writeCollectorState(...args);
  });
  const first = runResearchCollector({
    ...input,
    once: false,
    signal: controller.signal,
    paperTradingService: paper,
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
    expect(paper.advance).toHaveBeenCalledTimes(3);
    expect(paper.stop).toHaveBeenCalled();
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
  const file = statePath + '.structure.cf-brti.json.gz';
  expect(JSON.parse(gunzipSync(await readFile(file)).toString('utf8')).decisionAt).toBe(at);
  await expect(runResearchCollector(options(at + 5000))).resolves.toMatchObject({
    sourceId: 'cf-brti',
  });
});

it('keeps the chart issue, simulation callback and durable forecast when structure analysis throws', async () => {
  const input = options();
  const write = jest.fn();
  const paper = { advance: jest.fn(), stop: jest.fn() };
  const report = await runResearchCollector({
    ...input,
    paperTradingService: paper,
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
    expect.stringContaining('Could not analyze cf-brti structure'),
  );
  expect(report.settlementStatus).toBe('available');
  expect(paper.advance).toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect((await repository.readChartEvidence({ limit: 50 })).rows).toHaveLength(1);
});

it('archives real chart issues once per observed minute, serves matching simulation odds, and resolves only from an official result', async () => {
  const old = '{"recorderId":"old","pendingRows":[{"event":"decision"}]}\n';
  await writeFile(statePath, old);
  const captures = [];
  const refused = [];
  const paperTradingService = {
    advance: async ({ market, getForecast }) => {
      captures.push(getForecast({ contract: market, now: at }));
      refused.push(getForecast({ contract: { ...market, target: market.target + 1 }, now: at }));
      refused.push(getForecast({ contract: market, now: at + 1 }));
    },
    stop: jest.fn(),
  };
  const report = await runResearchCollector({ ...options(), paperTradingService });
  const {
    rows: [issued],
  } = await repository.readChartEvidence({ limit: 50 });
  expect(issued).toMatchObject({
    event: 'forecast',
    recordedAt: at,
    chartIssue: {
      schemaVersion: 'chart-price-forecast-v2',
      decisionAt: at,
      series: { sourceId: 'cf-brti' },
      provenance: 'original-recording',
    },
    settlement: { status: 'available', cutoff: at, quality: 'chart-path-assumption' },
  });
  expect(report.issuedHorizons).toBeGreaterThan(0);
  expect(captures).toHaveLength(1);
  expect(refused).toEqual([null, null]);
  expect(captures[0]).toMatchObject({
    available: true,
    aboveProbability: issued.settlement.probabilityYes,
    belowProbability: issued.settlement.probabilityNo,
    provenance: issued.chartIssue.provenance,
    modelVersion: 'chart-settlement-v1',
    capturedAt: at,
  });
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

it('records a withheld estimate when original BRTI receipts are missing', async () => {
  const report = await runResearchCollector({ ...options(), readReferenceBatch: () => null });
  expect(report.settlementStatus).toBe('unavailable');
  const {
    rows: [saved],
  } = await repository.readChartEvidence({ limit: 50 });
  expect(saved.chartIssue.series.sourceId).toBe('cf-brti');
  expect(saved.settlement).toMatchObject({
    probabilityYes: null,
    probabilityNo: null,
    reason: expect.any(String),
  });
});

it('resumes technical structure separately from archived forecasts and retains an unreadable checkpoint', async () => {
  const file = statePath + '.structure.cf-brti.json.gz';
  const read = async () => JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
  await runResearchCollector(options());
  const first = await read();
  expect(first).toMatchObject({
    sourceId: 'cf-brti',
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
it('recaptures a delayed execution cutoff and withholds when its newly elapsed BRTI second was never observed', async () => {
  let executionTime = at;
  const captures = [];
  const service = {
    advance: async ({ market, getForecast }) => {
      captures.push(getForecast({ contract: market, now: at }));
      executionTime += 1000;
      captures.push(getForecast({ contract: market, now: executionTime }));
    },
    stop: jest.fn(),
  };
  await runResearchCollector({
    ...options(),
    now: () => executionTime,
    tradingAdvisorService: service,
  });
  expect(captures).toHaveLength(2);
  expect(captures[0]).toMatchObject({
    available: true,
    capturedAt: at,
    provenance: 'original-recording',
  });
  expect(captures[1]).toMatchObject({
    available: false,
    capturedAt: at + 1000,
    aboveProbability: null,
    belowProbability: null,
  });
  const {
    rows: [issued],
  } = await repository.readChartEvidence({ limit: 50 });
  expect(issued.settlement).toMatchObject({
    cutoff: at,
    status: 'available',
    probabilityYes: captures[0].aboveProbability,
  });
});
