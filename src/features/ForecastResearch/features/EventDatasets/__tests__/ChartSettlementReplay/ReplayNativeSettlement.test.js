/** @jest-environment node */
import { createHash } from 'node:crypto';
import jStat from 'jstat';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createKalshiRecordingStore } from '@/services/kalshi/recording/kalshiRecording.repository';
import {
  createMarketMetadata,
  createSeriesMetadata,
  marketStart,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';

const close = marketStart + 900000;
const cutoff = close - 20_000;
const raw = createMarketMetadata();
const invoke = (...args) =>
  execFileSync(
    process.execPath,
    [
      'node_modules/tsx/dist/cli.mjs',
      '--tsconfig',
      'jsconfig.json',
      '--conditions=react-server',
      'scripts/research/validate-chart-settlement.mjs',
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
let dir;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chart-settlement-replay-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const prices = () =>
  Array.from({ length: 360 }, (_, i) => ({
    time: cutoff - (359 - i) * 1000,
    value: (50000 - (359 - i) * 0.02 + (i < 200 ? 1.5 : 0.001) * Math.sin(i)).toFixed(3),
  }));
const capture = async (name, result, complete = true, firstTick = cutoff) => {
  let now = firstTick - 100;
  const store = await createKalshiRecordingStore({
    directory: path.join(dir, name),
    now: () => now,
  });
  const ticks = prices();
  const event = (kind, time, rawPayload, resourcePath = '') => ({
    kind,
    receivedAt: time,
    resourcePath,
    rawPayload,
  });
  const benchmark = (rows) => JSON.stringify({ data: { payload: rows } });
  const rows = [
    event('series', now, createSeriesMetadata()),
    event('market-page', now, { markets: [raw], cursor: '' }, '/markets?status=open'),
    event('market-page', now, { markets: [], cursor: '' }, '/markets?status=unopened'),
    event(
      'benchmark-rest',
      firstTick,
      benchmark(ticks),
      '/cfbenchmarks/values?id=BRTI&maxResolution=PER_SECOND',
    ),
    event(
      'benchmark-rest',
      close + 100,
      benchmark(
        Array.from({ length: 21 }, (_, i) => ({
          time: cutoff + i * 1000,
          value: i === 0 ? ticks.at(-1).value : result === 'yes' ? '50050' : '49950',
        })),
      ),
    ),
    event('market', close + 3000, {
      market: {
        ...raw,
        status: 'finalized',
        result,
        settlement_ts: new Date(close + 1000).toISOString(),
        expiration_value: result === 'yes' ? '50010.12' : '49990.12',
      },
    }),
  ];
  await store.appendBatch(
    rows.map((input, i) => ({
      schemaVersion: 'kalshi-market-recording-v1',
      ordinal: i + 1,
      input,
    })),
  );
  now = close + 3100;
  await store.close({ complete });
  return store.location;
};

it('freezes receipt-time odds, changes scores only after a different official result and refuses to overwrite the export', async () => {
  const first = await capture('yes', 'yes');
  const second = await capture('no', 'no');
  const output = path.join(dir, 'frozen');
  const alt = path.join(dir, 'alternative');
  const report = JSON.parse(invoke('--capture', first, '--paths', '--output', output));
  const changed = JSON.parse(invoke('--paths', '--capture', second, '--output', alt));
  const atDecision = async (folder) =>
    (await readFile(path.join(folder, 'decisions.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .find((row) => row.cutoff === cutoff);
  const yes = await atDecision(output),
    no = await atDecision(alt);
  expect(yes).toMatchObject({
    tags: expect.arrayContaining(['collectorMinute', 'benchmarkReceipt']),
    available: true,
    result: { result: 'yes' },
    observedSlots: 40,
  });
  expect(yes.probabilityYes).toBeGreaterThan(0);
  expect(yes.probabilityYes).toBeLessThan(1);
  expect(yes.zeroDrift).toBeGreaterThan(0);
  expect(yes.zeroDrift).toBeLessThan(1);
  expect(yes.volatilityReturns).toBe(359);
  const readings = prices().map((row) => Number(row.value));
  const returns = readings.slice(1).map((p, i) => Math.log(p / readings[i]));
  const variance = jStat.variance(returns, true);
  const future = Array.from({ length: 20 }, (_, i) => i + 1);
  const covariance = future
    .flatMap((t) => future.map((u) => Math.min(t, u)))
    .reduce((a, b) => a + b);
  const sigma = (readings.at(-1) * Math.sqrt(variance * covariance)) / 60;
  const center = (readings.slice(-40).reduce((a, b) => a + b) + 20 * readings.at(-1)) / 60;
  expect(yes.zeroDrift).toBeCloseTo(
    jStat.normal.cdf((center - yes.target + 0.005) / sigma, 0, 1),
    10,
  );
  expect(no.result.result).toBe('no');
  expect(no.probabilityYes).toBe(yes.probabilityYes);
  expect(no.zeroDrift).toBe(yes.zeroDrift);
  expect(no.pricePaths).toEqual(yes.pricePaths);
  expect(yes.pricePaths.scenarios.some((row) => Number.isFinite(row.projectedAverage))).toBe(true);
  expect(report.pricePaths).toMatchObject({ observations: 1, distinctContracts: 1 });
  expect(report.pricePaths.scenarioCount).toBe(yes.pricePaths.scenarios.length);
  expect(changed.pricePaths.statuses).toEqual(report.pricePaths.statuses);
  expect(report.scores.benchmarkReceipt.chart.brier).toBeCloseTo((1 - yes.probabilityYes) ** 2);
  expect(changed.scores.benchmarkReceipt.chart.brier).toBeCloseTo(no.probabilityYes ** 2);
  expect(report.scores.benchmarkReceipt.pairedCurrentSide).not.toHaveProperty('logLoss');
  await writeFile(path.join(output, 'sentinel'), 'unchanged');
  expect(() => invoke('--capture', first, '--output', output)).toThrow();
  expect(await readFile(path.join(output, 'sentinel'), 'utf8')).toBe('unchanged');
}, 30_000);

it('refuses incomplete native files and documents the offline comparison', async () => {
  const incomplete = await capture('incomplete', 'no', false);
  expect(() => invoke('--capture', incomplete)).toThrow(/completed capture/);
  expect(invoke('--help')).toMatch(/--archive-panel/);
}, 20_000);

it('pairs only a frozen matching decision and verifies its panel digest before comparison', async () => {
  const file = await capture('frozen', 'yes');
  const panel = path.join(dir, 'archive');
  await mkdir(panel);
  const row = {
    ticker: raw.ticker,
    target: raw.floor_strike,
    expiresAt: close,
    cutoffAt: cutoff,
    issueAt: cutoff,
    eventId: 'original',
    eventContentHash: 'a'.repeat(64),
    predictions: {
      production: {
        available: true,
        referenceSource: 'cf-brti',
        probability: 0.75,
        modelVersion: 'frozen',
      },
      currentSide: { referenceAt: cutoff, referencePrice: 50000 },
    },
  };
  const bytes = JSON.stringify(row) + '\n';
  const hash = (b) => createHash('sha256').update(b).digest('hex');
  const name = 'settlement-panel.jsonl';
  const manifest = {
    schemaVersion: 'market-foundation-manifest-v1',
    configuration: { provenance: 'original-recording' },
    files: { [name]: { bytes: Buffer.byteLength(bytes), sha256: hash(bytes) } },
  };
  await writeFile(
    path.join(panel, 'manifest.json'),
    JSON.stringify({ ...manifest, datasetId: hash(JSON.stringify(manifest)) }),
  );
  await writeFile(path.join(panel, name), bytes);
  const report = JSON.parse(invoke('--capture', file, '--archive-panel', panel));
  expect(report.scores.archivedCheckpoint.pairedArchivedForecast.baseline).toMatchObject({
    n: 1,
    brier: 0.0625,
    sideCorrect: 1,
  });
  expect(report.chartVersion).toBe('chart-price-forecast-v2');
  expect(report.projectorVersions).toEqual(['chart-settlement-v1']);
  expect(report).not.toHaveProperty('pricePaths');
  await writeFile(path.join(panel, name), bytes.replace('0.75', '0.25'));
  expect(() => invoke('--capture', file, '--archive-panel', panel)).toThrow(/digest mismatch/);
}, 20_000);

it('counts only the earliest observed contract-minute tick across sessions while retaining both actual benchmark arrivals', async () => {
  const later = await capture('later', 'no', true, cutoff + 1000);
  const earlier = await capture('earlier', 'no');
  const output = path.join(dir, 'merged');
  const report = JSON.parse(invoke('--capture', later, '--capture', earlier, '--output', output));
  expect(report.scores.collectorMinute.opportunities).toBe(1);
  expect(report.scores.benchmarkReceipt.opportunities).toBe(2);
  const rows = (await readFile(path.join(output, 'decisions.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(rows.find((row) => row.cutoff === cutoff).tags).toEqual([
    'collectorMinute',
    'benchmarkReceipt',
  ]);
  expect(rows.find((row) => row.cutoff === cutoff + 1000).tags).toEqual(['benchmarkReceipt']);
}, 20_000);
