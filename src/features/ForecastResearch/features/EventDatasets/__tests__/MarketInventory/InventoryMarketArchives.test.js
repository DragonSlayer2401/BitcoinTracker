/** @jest-environment node */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadMarketFoundationSources } from '@/services/research/marketFoundation/marketFoundationSources.service';
import {
  marketRecordingRepository,
  recordMarketSource,
} from '@/services/research/marketFoundation/marketRecording.service';
import { createKalshiIngestionState } from '@/services/kalshi/ingestion/kalshiIngestionState.utils';
import { createKalshiRecordingStore } from '@/services/kalshi/recording/kalshiRecording.repository';
import { createCoinbaseSpotNormalizer } from '@/services/coinbase/recording/coinbaseSpotNormalizer.utils';
import { createSpotRecordingStore } from '@/services/coinbase/recording/spotRecording.repository';
import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';

const at = Date.UTC(2026, 0, 1, 6);
let directory;
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'bitcoin-foundation-'));
});
afterEach(async () => {
  if (
    path.dirname(path.resolve(directory)) !== path.resolve(os.tmpdir()) ||
    !path.basename(directory).startsWith('bitcoin-foundation-')
  )
    throw new Error('Unsafe fixture cleanup path.');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('reports empty and remote coverage without creating or connecting archives', async () => {
  const report = await loadMarketFoundationSources({
    dataDirectory: directory,
    configuredDatabaseUrl: 'libsql://unused.invalid',
    asOf: at,
  });
  expect(report.events).toEqual([]);
  expect(report.records).toEqual([]);
  expect(report.sources).toContainEqual(
    expect.objectContaining({ status: 'uninspected', reason: 'remote_not_read' }),
  );
  expect(report.inventory).toContainEqual(
    expect.objectContaining({ kind: 'openInterest', count: 0, reason: 'archive_absent' }),
  );
  expect(JSON.stringify(report)).not.toContain('unused.invalid');
});

test('builds a raw price panel next to a chart-only database without modifying its schema or evidence', async () => {
  const filename = path.join(directory, 'bitcoin-research.db');
  // Give the archive reader a closed, offline copy after the SQLite writer exits.
  execFileSync(process.execPath, [
    '--conditions=react-server',
    '--import',
    'tsx',
    '--input-type=module',
    '--eval',
    `
    import { createClient } from '@libsql/client';
    import { pathToFileURL } from 'node:url';
    import { initializeResearchSchema } from './src/services/research/research.schema.js';
    const client = createClient({ url: pathToFileURL(process.argv[1]).href });
    try { await initializeResearchSchema(client); } finally { client.close(); }
  `,
    filename,
  ]);
  const original = await readFile(filename);
  const store = await marketRecordingRepository.createStore({
    directory: path.join(directory, 'market-raw'),
    now: () => at,
  });
  for (const [index, fields] of [
    { kind: 'started', receivedAt: at - 10 },
    {
      kind: 'candles',
      requestAt: at,
      receivedAt: at + 10,
      payload: JSON.stringify([[(at - 60_000) / 1000, 99, 103, 100, 102, 3]]),
    },
    { kind: 'stopped', receivedAt: at + 20 },
  ].entries()) {
    await store.append({
      ...fields,
      schemaVersion: 'bitcoin-market-raw-v1',
      sourceId: 'coinbase-btc-usd',
      ordinal: index + 1,
    });
  }
  await store.close();
  const output = path.join(directory, 'panel');
  const decision = new Date(at + 60_000).toISOString();
  const run = (extra) =>
    spawnSync(
      process.execPath,
      [
        '--conditions=react-server',
        'scripts/research/market-foundation.mjs',
        '--synthetic',
        '--data-directory',
        directory,
        '--start',
        decision,
        '--end',
        decision,
        '--as-of',
        new Date(at + 31 * 60_000).toISOString(),
        ...extra,
      ],
      { encoding: 'utf8' },
    );
  const result = run(['--output', output]);
  if (result.status !== 0) throw result.error ?? new Error(result.stderr);
  const quality = JSON.parse(await readFile(path.join(output, 'quality.json'), 'utf8'));
  expect(quality.sources).toContainEqual(
    expect.objectContaining({
      sourceId: 'sqlite-selected',
      status: 'missing',
      reason: 'historical_snapshot_tables_absent',
    }),
  );
  expect(quality.inventory).toContainEqual(
    expect.objectContaining({
      origin: 'sqlite-selected',
      count: 0,
      status: 'missing',
      reason: 'historical_snapshot_tables_absent',
    }),
  );
  expect(quality.issues).not.toContainEqual(
    expect.objectContaining({ sourceId: 'sqlite-selected' }),
  );
  const snapshot = JSON.parse(await readFile(path.join(output, 'market-snapshots.jsonl'), 'utf8'));
  expect(snapshot.observations).toContainEqual(
    expect.objectContaining({
      kind: 'candle',
      sourceId: 'coinbase-btc-usd',
      close: 102,
      receivedAt: at + 10,
    }),
  );
  expect(run(['--max-sequence', '1']).stderr).toContain(
    '--max-sequence exceeds the available archive',
  );
  expect(await readFile(filename)).toEqual(original);
});

const createSnapshotArchive = () => {
  const databasePath = path.join(directory, 'bitcoin-research.db');
  const db = new DatabaseSync(databasePath);
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE evidence_events (sequence INTEGER PRIMARY KEY,event_id TEXT,forecast_id TEXT,recorded_at INTEGER,content_hash TEXT,payload TEXT); CREATE TABLE research_input_snapshots(sequence INTEGER PRIMARY KEY,snapshot_id TEXT,forecast_id TEXT,captured_at INTEGER,content_hash TEXT,payload TEXT)',
  );
  const appendSnapshot = (sequence, batchAt, price, extra = {}, inputFields = {}) => {
    const capturedAt = batchAt + 1000;
    const payload = JSON.stringify({
      version: 'kalshi-input-replay-v1',
      capturedAt,
      timing: { receiptTimeVerified: false },
      input: {
        now: capturedAt,
        target: 999,
        ticker: { time: at, receivedAt: batchAt, price, bid: price, ask: price, ...extra },
        candles: [{ time: at - 60000, low: 1, high: 3, open: 2, close: 3, volume: 0 }],
        ...inputFields,
      },
    });
    const id = 'unrelated-contract-' + sequence;
    const checksum = (value) => createHash('sha256').update(value).digest('hex');
    const evidence = JSON.stringify({
      event: 'decision',
      eventId: id,
      forecastId: id,
      featureCutoffAt: capturedAt,
      recordedAt: capturedAt,
      researchReplay: { snapshotId: id, status: 'stored', contentHash: checksum(payload) },
    });
    db.prepare('INSERT INTO evidence_events VALUES(?,?,?,?,?,?)').run(
      sequence,
      id,
      id,
      capturedAt,
      checksum(evidence),
      evidence,
    );
    db.prepare('INSERT INTO research_input_snapshots VALUES(?,?,?,?,?,?)').run(
      sequence,
      id,
      id,
      capturedAt,
      createHash('sha256').update(payload).digest('hex'),
      payload,
    );
  };
  return { db, databasePath, appendSnapshot };
};

test('a checksummed archive does not change the venue of individually tagged prices', async () => {
  const { db, appendSnapshot } = createSnapshotArchive();
  const candle = { time: at - 60000, low: 1, high: 3, open: 2, close: 3, volume: 0 };
  appendSnapshot(
    1,
    at + 100,
    99,
    { source: 'foreign-market' },
    {
      candlesReceivedAt: at + 100,
      candles: [{ ...candle, product: 'OTHER-USD' }],
    },
  );
  appendSnapshot(2, at + 200, 98, {}, { sourceId: 'foreign-market', candlesReceivedAt: at + 200 });
  appendSnapshot(3, at + 300, 12, { source: 'coinbase' }, { candlesReceivedAt: at + 300 });
  db.close();
  const report = await loadMarketFoundationSources({
    dataDirectory: directory,
    asOf: at + 5000,
    marketStartAt: at - 60000,
    marketEndAt: at + 5000,
  });
  expect(report.events).toHaveLength(2);
  expect(report.events.every((row) => row.receivedAt === at + 300)).toBe(true);
});

test('pins both sequence and clock, admits verifiable fields and retains disputes without inventing revisions', async () => {
  const { db, databasePath, appendSnapshot } = createSnapshotArchive();
  appendSnapshot(1, at + 100, 12);
  appendSnapshot(2, at + 200, 12);
  appendSnapshot(3, at + 300, 15);
  appendSnapshot(4, at + 400, 13, { time: at + 9999 });
  appendSnapshot(5, at + 9000, 99);
  appendSnapshot(6, at + 550, 543);
  appendSnapshot(7, at + 600, 101);
  db.exec(
    'UPDATE research_input_snapshots SET payload=(SELECT payload FROM research_input_snapshots WHERE sequence=7), content_hash=(SELECT content_hash FROM research_input_snapshots WHERE sequence=7) WHERE sequence=6',
  );
  db.close();
  const before = await readFile(databasePath);
  const report = await loadMarketFoundationSources({
    dataDirectory: directory,
    asOf: at + 5000,
    maxSequence: 6,
    marketStartAt: at - 60000,
    marketEndAt: at + 5000,
  });
  expect(report.events.map((event) => [event.price, event.receivedAt, event.revision])).toEqual([
    [12, at + 100, undefined],
    [12, at + 200, undefined],
    [15, at + 300, undefined],
  ]);
  expect(report.inventory).toContainEqual(
    expect.objectContaining({
      sourceId: 'coinbase-btc-usd',
      count: 4,
      reason: 'missing_batch_receipt',
    }),
  );
  expect(report.inventory).toContainEqual(
    expect.objectContaining({ sourceId: 'coinbase-btc-usd', reason: 'invalid_quote_or_clock' }),
  );
  const replay = createMarketReplay({ observations: report.events });
  expect(replay.observationsAsOf(at + 99)).toHaveLength(0);
  expect(replay.observationsAsOf(at + 299)[0].price).toBe(12);
  expect(replay.observationsAsOf(at + 300)).toHaveLength(0);
  expect(report.inventory).toContainEqual(
    expect.objectContaining({ count: 1, reason: 'decision_snapshot_link_invalid' }),
  );
  expect(JSON.stringify(report.events)).not.toContain('unrelated-contract');
  expect(await readFile(databasePath)).toEqual(before);
  expect(await readdir(directory)).toEqual(['bitcoin-research.db']);
});

test('retains public frames, measured zero and the pre-stop live snapshot for replay', async () => {
  const controller = new AbortController();
  let time = at,
    live;
  const createStream = ({ onCapture }) => ({
    start: () => {
      time += 1000;
      onCapture({ kind: 'connected', receivedAt: time });
      const frame = (topic, data) => {
        time += 1000;
        onCapture({
          kind: 'frame',
          receivedAt: time,
          subscribed: true,
          accepted: true,
          payload: JSON.stringify({ topic, type: 'snapshot', ts: time - 1, data }),
        });
      };
      frame('tickers.BTCUSDT', { symbol: 'BTCUSDT', lastPrice: '100.34', openInterest: '0' });
      frame('publicTrade.BTCUSDT', [
        { s: 'BTCUSDT', T: time, p: '100', v: '2', S: 'Sell', i: '123', seq: 42 },
      ]);
      frame('allLiquidation.BTCUSDT', [{ s: 'BTCUSDT', T: time, p: '99', v: '1', S: 'Buy' }]);
      time += 50;
      controller.abort();
    },
    stop: () => {},
  });
  const manifest = await recordMarketSource({
    directory: path.join(directory, 'market-raw'),
    sourceId: 'bybit-btcusdt',
    durationMs: 10000,
    signal: controller.signal,
    now: () => time,
    createStream,
    onSnapshot: (sample) => {
      live = sample;
    },
  });
  const report = await loadMarketFoundationSources({ dataDirectory: directory, asOf: time });
  const replay = createMarketReplay({ observations: report.events });
  expect(manifest.complete).toBe(true);
  expect(live.snapshot).toEqual(replay.asOf(live.decisionAt));
  expect(live.snapshot.observations).toContainEqual(
    expect.objectContaining({ kind: 'openInterest', openInterest: 0, currency: 'USDT' }),
  );
  expect(live.snapshot.observations).toContainEqual(
    expect.objectContaining({ kind: 'liquidation', side: 'buy' }),
  );
  expect(report.events).toContainEqual(
    expect.objectContaining({
      kind: 'trade',
      tradeId: '123',
      sequence: 42,
      sourcePublishedAt: at + 2999,
    }),
  );
  expect(await readFile(manifest.location, 'utf8')).toContain('100.34');
});

test('records native minute responses and keeps a candle open at request time out of replay', async () => {
  const controller = new AbortController();
  let time = at + 59000;
  const fetchImpl = jest.fn(async () => ({
    ok: true,
    text: async () => {
      time = at + 61000;
      controller.abort();
      return JSON.stringify([
        [(at - 60000) / 1000, 99, 102, 100, 101, 0],
        [at / 1000, 101, 104, 102, 103, 1],
      ]);
    },
  }));
  await recordMarketSource({
    directory: path.join(directory, 'market-raw'),
    sourceId: 'coinbase-btc-usd',
    durationMs: 10000,
    signal: controller.signal,
    now: () => time,
    fetchImpl,
  });
  const report = await loadMarketFoundationSources({ dataDirectory: directory, asOf: time });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(report.events.filter((event) => event.kind === 'candle')).toEqual([
    expect.objectContaining({ startAt: at - 60000, endAt: at, volume: 0, receivedAt: time }),
  ]);
  expect(report.inventory).toContainEqual(
    expect.objectContaining({ kind: 'gap', reason: 'open_minute_excluded', count: 1 }),
  );
  expect(
    createMarketReplay({ observations: report.events })
      .observationsAsOf(time - 1)
      .some((row) => row.kind === 'candle'),
  ).toBe(false);
});
