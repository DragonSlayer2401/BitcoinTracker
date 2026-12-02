/** @jest-environment node */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createForecastPresentationTracker } from '@/features/Forecasting/features/LiveEstimates/utils/forecastPresentation.utils';

const issueAt = 1_750_000_000_000;
const ticker = 'KXBTC15M-FIXTURE';
let url;
const headers = {
  origin: null,
  authorization: 'Basic ' + Buffer.from('monitor:test').toString('base64'),
  'content-type': 'application/json',
};
const makeSnapshot = (asOf) => ({
  schemaVersion: 'forecast-presentation-v1',
  ticker,
  asOf,
  feeds: [{ sourceId: 'cf-brti', available: true, reason: null }],
  frames: [
    {
      intervalSeconds: 60,
      pivots: [],
      patterns: [{ id: 'formation-1', type: 'double-top', state: 'developing' }],
    },
  ],
  versions: { market: 'market-snapshot-v1', directional: 'directional-forecast-v1' },
  quality: { unavailableFeeds: 0 },
  position: { side: 'UP' },
  coverage: { issued: 0, scheduled: 10 },
  horizons: [60, 15, 30, 120, 180, 300, 360, 540, 720, 900].map((horizonSeconds) => ({
    horizonSeconds,
    status: 'unavailable',
    reasons: ['no_model_artifact'],
  })),
  settlement: {
    incumbent: {
      available: true,
      modelVersion: 'fixture-v1',
      probabilityYes: 0.51,
      probabilityNo: 0.49,
    },
    shadow: {
      status: 'unavailable',
      reason: 'missing_directional_forecast',
      observedSampleCount: 0,
    },
  },
});
const observe = (snapshot, streamId = 'observer-a') => ({ snapshot, streamId, latencyMs: 7.5 });
const save = (body, requestHeaders = headers) =>
  fetch(url, { method: 'POST', headers: requestHeaders, body: JSON.stringify(body) });
const get = (query = '', requestHeaders = headers) =>
  fetch(url + query, { headers: requestHeaders });
let temporaryDirectory;
let server;

beforeEach(async () => {
  temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'forecast-monitor-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LOCALAPPDATA|USERPROFILE|COMSPEC|PATHEXT)$/i.test(
        name,
      ),
    ),
  );
  server = fork(path.join(__dirname, 'helpers', 'monitorServer.mjs'), [], {
    execArgv: ['--import', 'tsx', '--conditions=react-server'],
    env: {
      ...env,
      TSX_TSCONFIG_PATH: path.resolve('jsconfig.json'),
      FORECAST_V2_MONITOR_DIRECTORY: path.join(temporaryDirectory, 'monitor'),
      TURSO_DATABASE_URL: pathToFileURL(path.join(temporaryDirectory, 'research.db')).href,
      RESEARCH_API_USERNAME: 'monitor',
      RESEARCH_API_PASSWORD: 'test',
    },
  });
  const [port] = await once(server, 'message');
  headers.origin = 'http://127.0.0.1:' + port;
  url = headers.origin + '/api/research/forecast-v2';
});
afterEach(async () => {
  if (server.exitCode == null && server.signalCode == null) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  const directory = path.resolve(temporaryDirectory);
  expect(path.dirname(directory)).toBe(path.resolve(os.tmpdir()));
  expect(path.basename(directory)).toMatch(/^forecast-monitor-/);
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('saves the observed issue, explains the next cutoff and retrieves each original without recomputation', async () => {
  const first = makeSnapshot(issueAt);
  const second = makeSnapshot(issueAt + 1000);
  second.feeds[0] = { sourceId: 'cf-brti', available: false, reason: 'stale_price' };
  second.quality.unavailableFeeds = 1;
  second.frames[0].pivots.push({ id: 'high-2', kind: 'high' });
  second.frames[0].patterns[0].state = 'failed';
  second.versions.market = 'market-snapshot-v2';
  second.settlement.shadow.observedSampleCount = 1;
  const response = await save(observe(first));
  expect(response.status).toBe(201);
  const { record } = await response.json();
  expect(record).toMatchObject({
    asOf: issueAt,
    previousAsOf: null,
    latencyMs: 7.5,
    snapshot: first,
  });
  expect(record.endToEndMs).toBe(record.recordedAt - issueAt);
  const next = await save(observe(second));
  expect(next.status).toBe(201);
  expect((await next.json()).record).toMatchObject({
    previousAsOf: issueAt,
    omittedChanges: 0,
    snapshot: second,
    changes: expect.arrayContaining([
      { kind: 'version', subject: 'market', from: 'market-snapshot-v1', to: 'market-snapshot-v2' },
      {
        kind: 'feed_status',
        subject: 'cf-brti',
        from: 'available',
        to: 'unavailable / stale_price',
      },
      { kind: 'settlement_slots', subject: 'Verified V2 observed', from: 0, to: 1 },
      {
        kind: 'pattern_state',
        subject: '60s / double-top / formation-1',
        from: 'developing',
        to: 'failed',
      },
      { kind: 'pivot_observed', subject: '60s / high-2', from: null, to: 'high' },
    ]),
  });
  const retried = await save({ ...observe(first), latencyMs: 12 });
  expect(retried.status).toBe(200);
  expect(await retried.json()).toEqual({ duplicate: true, record });
  expect((await save(observe({ ...first, position: { side: 'DOWN' } }))).status).toBe(409);
  expect((await save(observe(makeSnapshot(issueAt - 1)))).status).toBe(409);
  const history = await (await get('?ticker=' + ticker)).json();
  expect(history.records.map((row) => row.asOf)).toEqual([second.asOf, first.asOf]);
  expect(history.totals).toEqual({
    records: 2,
    errors: 0,
    issuedHorizons: 0,
    scheduledHorizons: 20,
    settlementIssued: 0,
    incumbentAvailable: 2,
  });
  expect((await (await get('?ticker=' + ticker + '&asOf=' + issueAt)).json()).records).toEqual([
    record,
  ]);
  expect(await readdir(temporaryDirectory)).toEqual(['monitor']);
});

it('separates streams, contracts, errors and resolved observations when counting coverage and paging', async () => {
  const first = makeSnapshot(issueAt);
  const other = makeSnapshot(issueAt);
  other.horizons[0] = { horizonSeconds: 60, status: 'issued', reasons: [], direction: 'up' };
  other.coverage.issued = 1;
  other.settlement.shadow = {
    status: 'available',
    quality: 'complete-local-window',
    probabilityYes: 1,
    probabilityNo: 0,
  };
  expect((await save(observe(first))).status).toBe(201);
  expect((await save(observe(other, 'observer-b'))).status).toBe(201);
  const changedContract = { ...makeSnapshot(issueAt + 1), ticker: null };
  expect((await (await save(observe(changedContract))).json()).record.previousAsOf).toBeNull();
  const failure = {
    asOf: issueAt + 2,
    streamId: 'observer-a',
    ticker,
    errorCode: 'projection_failed',
    latencyMs: 17,
  };
  const failed = (await (await save(failure)).json()).record;
  expect(failed).toMatchObject({
    previousAsOf: issueAt,
    snapshot: null,
    latencyMs: 17,
    changes: [
      {
        kind: 'observation_error',
        subject: 'Projection',
        from: 'available',
        to: 'projection_failed',
      },
    ],
  });
  const recovered = (await (await save(observe(makeSnapshot(issueAt + 3)))).json()).record;
  expect(recovered.changes).toEqual([
    {
      kind: 'observation_error',
      subject: 'Projection',
      from: 'projection_failed',
      to: 'available',
    },
  ]);
  const page = await (await get('?limit=4')).json();
  expect(page.totals).toEqual({
    records: 5,
    errors: 1,
    issuedHorizons: 1,
    scheduledHorizons: 50,
    settlementIssued: 0,
    incumbentAvailable: 4,
  });
  expect(page.records.at(-1).streamId).toBe('observer-b');
  expect(page.records.at(-1).previousAsOf).toBeNull();
  const older = await (await get('?limit=4&before=' + page.nextCursor)).json();
  expect(older.records).toHaveLength(1);
  expect(older.records[0]).toMatchObject({ streamId: 'observer-a', asOf: issueAt });
  expect(older.nextCursor).toBeNull();
  expect((await (await get('?streamId=observer-b')).json()).totals.records).toBe(1);
});

it('bounds change explanations and keeps duplicate concurrent deliveries idempotent', async () => {
  const first = makeSnapshot(issueAt);
  const statuses = await Promise.all([save(observe(first)), save(observe(first))]);
  expect(statuses.map((response) => response.status).sort()).toEqual([200, 201]);
  const later = makeSnapshot(issueAt + 1);
  later.frames[0].pivots = Array.from({ length: 45 }, (_, index) => ({
    id: 'fixture-' + index,
    kind: 'low',
  }));
  const { record } = await (await save(observe(later))).json();
  expect(record.changes).toHaveLength(32);
  expect(record.omittedChanges).toBe(13);
});

it('archives a full projection with BRTI observations and reads back the exact chart evidence', async () => {
  const tracker = createForecastPresentationTracker();
  // Synthetic numerical inputs for the ordinary browser projection and persistence path.
  const samples = Array.from({ length: 600 }, (_, index) => ({
    time: issueAt - (599 - index) * 1000,
    price: 60_000 + 50 * Math.sin(index / 8),
  }));
  const snapshot = tracker.observe({
    asOf: issueAt,
    benchmarkAvailableAt: issueAt,
    benchmark: {
      source: 'CF Benchmarks BRTI',
      status: 'live',
      receivedAt: issueAt,
      samples,
    },
  });
  expect(snapshot.quality.referenceSamples).toBe(600);
  expect(snapshot.coverage).toEqual({ issued: 0, scheduled: 10 });
  const saved = await save(observe(snapshot));
  expect(saved.status).toBe(201);
  expect((await (await get()).json()).records[0].snapshot).toEqual(snapshot);
});

it('leaves storage untouched for initial reads, invalid comparisons and unauthorized requests', async () => {
  const empty = await get();
  expect(empty.headers.get('cache-control')).toBe('no-store');
  expect((await empty.json()).records).toEqual([]);
  const first = makeSnapshot(issueAt);
  expect((await save(observe(first), { ...headers, origin: 'http://other.test' })).status).toBe(
    403,
  );
  expect((await get('', {})).status).toBe(401);
  expect((await get('?limit=21')).status).toBe(400);
  expect((await get('?before=broken')).status).toBe(400);
  expect((await save(observe({ ...first, coverage: { issued: 1, scheduled: 1 } }))).status).toBe(
    400,
  );
  expect((await save(observe({ ...first, rawDashboard: {} }))).status).toBe(400);
  for (const frame of [
    { ...first.frames[0], regimes: { bad: true } },
    { ...first.frames[0], regime: { descriptors: 'unknown' } },
    { ...first.frames[0], hypotheses: [{ supporters: 'invalid list' }] },
    { ...first.frames[0], invalidations: [{ rule: { comparison: {} } }] },
    { ...first.frames[0], counts: { pivots: 0, zones: 0, patterns: 0 } },
  ])
    expect((await save(observe({ ...first, frames: [frame] }))).status).toBe(400);
  expect((await save(observe({ ...first, quality: { unavailableFeeds: 12 } }))).status).toBe(400);
  expect(
    (
      await save({
        streamId: 'observer-a',
        errorCode: 'free-form text',
        ticker,
        asOf: issueAt,
        latencyMs: 12,
      })
    ).status,
  ).toBe(400);
  expect(await readdir(temporaryDirectory)).toEqual([]);
});

it('reports a damaged archived comparison without returning invalid chart evidence', async () => {
  expect((await save(observe(makeSnapshot(issueAt)))).status).toBe(201);
  const archive = new DatabaseSync(path.join(temporaryDirectory, 'monitor', 'monitor.sqlite'));
  try {
    archive.exec(
      "UPDATE forecast_presentations SET payload=json_set(payload,'$.snapshot.frames[0].zones','damaged')",
    );
  } finally {
    archive.close();
  }
  const history = await get();
  expect(history.status).toBe(503);
  expect(await history.json()).toEqual({
    available: false,
    error: 'A saved forecast comparison has invalid evidence or metadata.',
  });
});
