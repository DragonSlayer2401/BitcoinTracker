/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';
import {
  createFormationFollowUp,
  minuteCloses,
  labelRangeBreak,
} from '../../../../../../../scripts/research/chartMovementMetrics.mjs';

const minute = 60_000;
const start = Date.UTC(2026, 0, 3, 12);
const read = (directory, file) => readFileSync(path.join(directory, file), 'utf8');

it('scores only paired causal predictions, distinguishes an unavailable path vintage and preserves a completed export', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'chart-movement-eval-'));
  expect(path.dirname(root)).toBe(path.resolve(os.tmpdir()));
  expect(path.basename(root)).toMatch(/^chart-movement-eval-/);
  const market = path.join(root, 'panel'),
    exportDir = path.join(root, 'review');
  const events = Array.from({ length: 80 }, (_, index) => {
    const at = start - 40 * minute + index * minute;
    return {
      kind: 'candle',
      sourceId: 'coinbase-btc-usd',
      instrument: 'BTC-USD',
      currency: 'USD',
      provenance: 'synthetic-fixture',
      eventAt: at,
      receivedAt: at,
      id: 'price-' + index,
      recordingId: 'coinbase-fixture',
      startAt: at - minute,
      endAt: at,
      open: 1000 + index / 4,
      high: 1001 + index / 4,
      low: 999 + index / 4,
      close: 1000 + index / 4,
      volume: 1,
    };
  });
  try {
    buildMarketBenchmarkReport({
      directory: market,
      startAt: start,
      endAt: start + 13 * minute,
      asOf: start + 40 * minute,
      sources: { events, sources: [], issues: [], inventory: [] },
      synthetic: true,
      implementation: { gitCommit: 'fixture' },
    });
    const run = (...args) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/research/evaluate-chart-movement.mjs',
          market,
          '--output',
          exportDir,
          ...args,
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') },
        },
      );
    expect(run().status).not.toBe(0);
    const command = run('--fixture');
    if (command.status !== 0) throw command.error ?? new Error(command.stderr);
    const report = JSON.parse(read(exportDir, 'report.json'));
    const rows = read(exportDir, 'decisions.jsonl').trim().split('\n').map(JSON.parse);
    expect(rows).toHaveLength(140);
    expect(report.horizons).toHaveLength(10);
    const first = rows.find((row) => row.decisionAt === start && row.horizonSeconds === 60);
    expect(first).toMatchObject({
      baselineAnchorPrice: 1010,
      anchorPrice: 1010,
      realized: 0.25,
      endpoint: 1010.25,
      priorRange: { low: 1009.5, high: 1010 },
      priceBreak: { reason: null, firstAt: start + minute, direction: 1 },
    });
    expect(rows.at(-1).priceBreak).toEqual({ reason: 'path_vintage_outside_panel' });
    expect(rows.some((row) => row.paired)).toBe(true);
    const paired = rows.filter((row) => row.paired);
    expect(report.overall.paired.count).toBe(paired.length);
    const error =
      paired.reduce((sum, row) => sum + Math.abs(row.chart - row.realized), 0) / paired.length;
    expect(report.overall.paired.chart.meanAbsoluteErrorUsd).toBeCloseTo(error, 10);
    expect(rows.find((row) => row.horizonSeconds === 15).endpoint).toBeNull();
    const saved = read(exportDir, 'report.json');
    expect(run('--fixture').status).not.toBe(0);
    expect(read(exportDir, 'report.json')).toBe(saved);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
  }
}, 20_000);

it('censors disputed minute closes and distinguishes a covered confirmation from a late one', () => {
  const row = {
    decisionAt: start,
    anchorAt: start - minute,
    horizonSeconds: 120,
    priorRange: { low: 95, high: 105 },
  };
  const price = (eventAt, value, availableAt = eventAt) => ({
    kind: 'candle',
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    currency: 'USD',
    provenance: 'synthetic-fixture',
    eventAt,
    receivedAt: eventAt,
    availableAt,
    endAt: eventAt,
    startAt: eventAt - minute,
    close: value,
  });
  const readMinutes = (observations) =>
    minuteCloses({
      decisionAt: start + 20 * minute,
      provenance: 'synthetic-fixture',
      observations,
    });
  const valid = [price(start, 100), price(start + minute, 106), price(start + 2 * minute, 101)];
  expect(labelRangeBreak(row, readMinutes(valid))).toEqual({
    reason: null,
    direction: 1,
    firstAt: start + minute,
  });
  expect(labelRangeBreak(row, readMinutes([...valid, price(start + 2 * minute, 99)]))).toEqual({
    reason: 'future_window_incomplete',
  });
  expect(labelRangeBreak(row, readMinutes([price(start, 106), ...valid.slice(1)]))).toEqual({
    reason: 'crossing_already_occurred_at_issue',
  });
  expect(
    labelRangeBreak(
      row,
      readMinutes([valid[0], valid[1], price(start + 2 * minute, 101, start + 25 * minute)]),
    ),
  ).toEqual({ reason: 'future_window_incomplete' });

  const follow = createFormationFollowUp();
  const pattern = {
    id: 'turn',
    category: 'reversal',
    type: 'double-bottom',
    state: 'developing',
    bias: 'bullish',
  };
  const call = {
    status: 'issued',
    outlook: 'bullish',
    horizonSeconds: 60,
    primaryPattern: pattern,
  };
  const late = { ...pattern, id: 'late' };
  follow.observe({
    decisionAt: start,
    forecasts: [call, { ...call, horizonSeconds: 15, primaryPattern: late }],
    timeframes: [],
  });
  follow.observe({
    decisionAt: start + 60_000,
    forecasts: [],
    timeframes: [
      {
        formations: [
          { ...pattern, state: 'confirmed' },
          { ...late, state: 'confirmed' },
        ],
      },
    ],
  });
  expect(follow.finish(start + 60_000)).toEqual([
    expect.objectContaining({ id: 'turn', outcome: 'confirmed', leadSeconds: 60 }),
    expect.objectContaining({ id: 'late', outcome: 'outside_issued_horizons', leadSeconds: null }),
  ]);
});
