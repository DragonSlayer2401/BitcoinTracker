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
  const prices = Array.from({ length: 35 * 60 }, (_, index) => {
    const eventAt = start + (index - 5 * 60) * 1000;
    return {
      ...identity,
      kind: 'reference',
      instrument: 'BRTI',
      sourceId: 'cf-brti',
      id: 'second-' + index,
      eventAt,
      receivedAt: eventAt,
      price: index % 2 ? 3000 + index / 4 : (3000 + index / 4).toFixed(2),
    };
  });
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
    sources: { events: [...prices, ...candles], sources: [], inventory: [], issues: [] },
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
    const index = path.join(root, 'index-fit');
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
      index,
    );
    expect(interrupted.status).toBe(86);
    expect(existsSync(index)).toBe(false);
    for (const [sourceId, output] of [
      ['cf-brti', index],
      ['coinbase-btc-usd', spot],
    ]) {
      const command = run(panel, '--source', sourceId, '--output', output);
      if (command.status !== 0) throw command.error ?? new Error(command.stderr);
      const report = JSON.parse(read(output, 'report.json'));
      expect(report.dataset).toMatchObject({
        sourceId,
        provenance: 'synthetic-fixture',
        scheduledRows: 130,
      });
      expect(existsSync(path.join(output, 'model.json'))).toBe(false);
    }
    const find = (rows, when, seconds) =>
      rows.find((r) => r.decisionAt === when && r.horizonSeconds === seconds);
    const indexRows = readExamples(index).map(({ row }) => row);
    const spotExamples = readExamples(spot);
    const spotRows = spotExamples.map(({ row }) => row);
    expect(
      spotExamples.find(({ row }) => row.decisionAt === start && row.horizonSeconds === 60),
    ).toMatchObject({
      snapshotId: expect.stringMatching(/^[0-9a-f]{64}$/),
      anchor: { price: 1040, eventAt: start },
      endpoint: { price: 1041, eventAt: start + minute, availableAt: start + minute },
    });
    const firstIndex = find(indexRows, start, 60);
    const firstSpot = find(spotRows, start, 60);
    expect(firstIndex.realizedReturn).toBeCloseTo(15 / 3075, 12);
    expect(firstSpot).toMatchObject({
      anchorPrice: 1040,
      targetAt: start + minute,
      labelAvailableAt: start + 11 * minute,
    });
    expect(firstSpot.realizedReturn).toBeCloseTo(1 / 1040, 12);
    expect(find(spotRows, start, 15).realizedReturn).toBeNull();
    expect(find(spotRows, start + 12 * minute, 60).realizedReturn).toBeNull();
    expect(indexRows).toHaveLength(130);
    expect(spotRows).toHaveLength(130);
    const before = read(index, 'report.json');
    expect(run(panel, '--output', index).status).not.toBe(0);
    expect(read(index, 'report.json')).toBe(before);
    const rejected = path.join(root, 'rejected');
    expect(run(panel, panel, '--output', rejected).status).not.toBe(0);
    appendFileSync(path.join(panel, 'movement-labels.jsonl'), ' ');
    expect(run(panel, '--output', rejected).stderr).toMatch(/size mismatch|digest mismatch/);
    expect(existsSync(rejected)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
