/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';

const minute = 60_000;
const start = Date.UTC(2026, 0, 3, 12);
const makePanel = (directory) => {
  const identity = {
    currency: 'USD',
    provenance: 'synthetic-fixture',
    recordingId: 'chart-panel-test',
  };
  const candles = Array.from({ length: 61 }, (_, index) => {
    const endAt = start + (index - 40) * minute;
    const price = 1000 + index;
    return {
      ...identity,
      kind: 'candle',
      instrument: 'BTC-USD',
      sourceId: 'coinbase-btc-usd',
      id: 'minute-' + index,
      startAt: endAt - minute,
      endAt,
      eventAt: endAt,
      receivedAt: endAt,
      open: price - 1,
      high: price + 0.5,
      low: price - 1.5,
      close: price,
      volume: 5,
    };
  });
  buildMarketBenchmarkReport({
    directory,
    startAt: start,
    endAt: start + 12 * minute,
    asOf: start + 40 * minute,
    synthetic: true,
    sources: { events: candles, sources: [], inventory: [], issues: [] },
    implementation: { gitCommit: 'fixture' },
  });
};

const runWithNodeOptions = (options, ...args) =>
  spawnSync(
    process.execPath,
    [...options, '--import', 'tsx', 'scripts/research/train-chart-model.mjs', ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') },
    },
  );
const run = (...args) => runWithNodeOptions([], ...args);
const read = (directory, file) => readFileSync(path.join(directory, file), 'utf8');
const readExamples = (directory) =>
  read(directory, 'examples.jsonl')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

it('builds same-source receipt-time examples, accounts for uncovered labels and protects prior exports', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'chart-panel-'));
  try {
    const panel = path.join(root, 'market');
    const spot = path.join(root, 'spot-fit');
    makePanel(panel);
    const interruptExport = `
      import fs from 'node:fs/promises';
      import path from 'node:path';
      import { syncBuiltinESMExports } from 'node:module';
      const open = fs.open;
      fs.open = (...args) => {
        if (path.basename(args[0]) === 'report.json') process.exit(86);
        return open(...args);
      };
      syncBuiltinESMExports();
    `;
    const interrupted = runWithNodeOptions(
      ['--import', 'data:text/javascript,' + encodeURIComponent(interruptExport)],
      panel,
      '--output',
      spot,
    );
    expect(interrupted.status).toBe(86);
    expect(existsSync(spot)).toBe(false);
    const command = run(panel, '--output', spot);
    if (command.status !== 0) throw command.error ?? new Error(command.stderr);
    expect(JSON.parse(read(spot, 'report.json')).dataset).toMatchObject({
      sourceId: 'coinbase-btc-usd',
      provenance: 'synthetic-fixture',
      scheduledRows: 130,
    });
    expect(existsSync(path.join(spot, 'model.json'))).toBe(false);
    const find = (rows, when, seconds) =>
      rows.find((r) => r.decisionAt === when && r.horizonSeconds === seconds);
    const spotExamples = readExamples(spot);
    const spotRows = spotExamples.map(({ row }) => row);
    expect(
      spotExamples.find(({ row }) => row.decisionAt === start && row.horizonSeconds === 60),
    ).toMatchObject({
      snapshotId: expect.stringMatching(/^[0-9a-f]{64}$/),
      anchor: { price: 1040, eventAt: start },
      endpoint: { price: 1041, eventAt: start + minute, availableAt: start + minute },
    });
    const firstSpot = find(spotRows, start, 60);
    expect(firstSpot).toMatchObject({
      anchorPrice: 1040,
      targetAt: start + minute,
      labelAvailableAt: start + 11 * minute,
    });
    expect(firstSpot.realizedReturn).toBeCloseTo(1 / 1040, 12);
    expect(find(spotRows, start, 15).realizedReturn).toBeNull();
    expect(find(spotRows, start + 12 * minute, 60).realizedReturn).toBeNull();
    expect(spotRows).toHaveLength(130);
    const before = read(spot, 'report.json');
    expect(run(panel, '--output', spot).status).not.toBe(0);
    expect(read(spot, 'report.json')).toBe(before);
    const rejected = path.join(root, 'rejected');
    expect(run(panel, panel, '--output', rejected).status).not.toBe(0);
    expect(run(panel, '--source', 'unknown', '--output', rejected).status).not.toBe(0);
    appendFileSync(path.join(panel, 'market-snapshots.jsonl'), '\n');
    expect(run(panel, '--output', rejected).status).not.toBe(0);
    expect(existsSync(rejected)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
