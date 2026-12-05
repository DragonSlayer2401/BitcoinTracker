/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createChartForecastTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import { extractChartModelRow } from '@/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';
import {
  computeChartModelId,
  loadChartModelArtifact,
} from '@/features/Forecasting/features/TechnicalForecast/utils/chartModel.utils.js';
import { fitChartForecastArtifact } from '../../utils/chartForecastTraining.utils.js';
import {
  chartAtCutoff,
  day,
  horizonSeconds,
  provenance,
  sourceId,
  start,
} from './helpers/priceHistory';

const days = 160;
const reviewAt = start + days * day;
const moveByCycle = [4, 4.5, 5, 4, 4.5, 5, -0.75, 0];
const getHorizon = (issue) =>
  issue.forecasts.find((item) => item.horizonSeconds === horizonSeconds);

const labeledRow = (decisionAt, trend, terminalMove) => {
  const { input, terminal } = chartAtCutoff(decisionAt, { trend, terminalMove });
  const issue = createChartForecastTracker().observe(input);
  const features = extractChartModelRow(issue, getHorizon(issue));
  return {
    ...features,
    targetAt: terminal.eventAt,
    labelAvailableAt: terminal.receivedAt,
    realizedReturn: terminal.close / issue.anchor.price - 1,
  };
};
const buildCohort = (moves) =>
  Array.from({ length: days }, (_, index) => {
    const trend = index % 2 === 0 ? 1 : -1;
    return labeledRow(
      start + index * day,
      trend,
      moves[Math.floor(index / 2) % moves.length] * trend,
    );
  });

const fit = (rows, options = {}) =>
  fitChartForecastArtifact({
    rows,
    asOf: reviewAt,
    sourceId,
    construction: 'native-minutes',
    provenance,
    lookbackMs: rows[0].lookbackMs,
    datasetId: 'a'.repeat(64),
    ...options,
  });
const issueWith = (input, model) =>
  getHorizon(createChartForecastTracker({ model }).observe(input));
const roundTrip = (value) => JSON.parse(JSON.stringify(value));
const reseal = async (value) => ({ ...value, modelId: await computeChartModelId(value) });

describe('Fit, publish and use a technical-only price model', () => {
  let rows;
  let artifact;
  let model;
  let next;
  beforeAll(async () => {
    rows = buildCohort(moveByCycle);
    ({ artifact } = await fit(rows));
    expect(artifact).toBeTruthy();
    model = await loadChartModelArtifact(roundTrip(artifact));
    next = chartAtCutoff(reviewAt + day).input;
  });

  it('issues the fitted horizon at a later cutoff and reports held-out class probabilities', () => {
    const heuristic = issueWith(next);
    const issued = issueWith(next, model);
    expect(heuristic).toMatchObject({ mode: 'heuristic', directionalProbability: null });
    expect(issued).toMatchObject({ mode: 'trained', status: 'issued' });
    expect(issued.expectedDisplacement).not.toBeCloseTo(heuristic.expectedDisplacement, 5);
    expect(issued.expectedPrice).toBeCloseTo(
      next.snapshot.bars[60].at(-1).close + issued.expectedDisplacement,
    );
    expect(issued.range.lower).toBeLessThanOrEqual(issued.range.upper);
    const { down, neutral, up } = issued.directionalProbability;
    expect(down + neutral + up).toBeCloseTo(1, 10);
    expect(Math.min(down, neutral, up)).toBeGreaterThanOrEqual(0);
    expect(Math.max(down, neutral, up)).toBeLessThanOrEqual(1);
    expect(up).toBeGreaterThan(down);
    const bearish = issueWith(chartAtCutoff(reviewAt + day, { trend: -1 }).input, model);
    expect(bearish.mode).toBe('trained');
    expect(bearish.directionalProbability.down).toBeGreaterThan(bearish.directionalProbability.up);
    const other = createChartForecastTracker({ model })
      .observe(next)
      .forecasts.find(({ horizonSeconds: seconds }) => seconds === 180);
    expect(other).toMatchObject({ mode: 'heuristic', directionalProbability: null });
  });

  it('explains the fitted direction when similar charts historically moved against the current hypothesis', async () => {
    const { artifact: reversal } = await fit(buildCohort(moveByCycle.map((move) => -move)));
    const chart = issueWith(next);
    const trained = issueWith(next, await loadChartModelArtifact(reversal));
    expect(chart.outlook).toBe('bullish');
    expect(trained).toMatchObject({
      mode: 'trained',
      outlook: 'bearish',
      modelEvidence: {
        chartOutlook: 'bullish',
        chartEvidence: {
          supporting: chart.supportingEvidence,
          contradicting: chart.contradictoryEvidence,
        },
      },
    });
    expect(trained.supportingEvidence).toEqual([
      expect.stringMatching(/mean terminal return.*bearish/),
    ]);
    expect(trained.contradictoryEvidence).toContain('The current chart hypothesis is bullish.');
  });

  it('loads the saved model and emits the same trained issue from the offline forecast command', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fit-chart-forecast-'));
    const inputs = path.join(dir, 'prices.json');
    const file = path.join(dir, 'model.json');
    try {
      await Promise.all([
        writeFile(inputs, JSON.stringify(next), { flag: 'wx' }),
        writeFile(file, JSON.stringify(artifact), { flag: 'wx' }),
      ]);
      const stdout = execFileSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/chart-forecast.mjs', '--input', inputs, '--model', file],
        {
          encoding: 'utf8',
          env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') },
        },
      );
      const { horizonForecasts, ...issued } = JSON.parse(stdout);
      expect(issued).toEqual(createChartForecastTracker({ model }).observe(next));
      const reported = horizonForecasts.find((row) => row.horizonSeconds === horizonSeconds);
      expect(reported).toMatchObject({
        ...getHorizon(issued),
        series: issued.series,
        anchor: issued.anchor,
        decisionAt: issued.decisionAt,
      });
      expect(getHorizon(issued).modelSelection).toMatchObject({
        status: 'applied',
        modelId: artifact.modelId,
      });
    } finally {
      await Promise.all([rm(inputs, { force: true }), rm(file, { force: true })]);
      await rmdir(dir);
    }
  });

  it('keeps heuristic and insufficient-evidence forecasts available when the model is unusable', () => {
    const baseline = issueWith(next);
    expect(baseline.modelSelection).toMatchObject({
      status: 'fallback',
      reason: 'chart_model_not_supplied',
    });
    const raw = issueWith(next, roundTrip(artifact));
    expect(raw).toMatchObject({
      mode: 'heuristic',
      expectedPrice: baseline.expectedPrice,
      range: baseline.range,
      directionalProbability: null,
      modelSelection: { status: 'fallback', reason: 'chart_model_not_verified' },
    });
    const beforeFit = chartAtCutoff(start + 12 * day).input;
    const before = issueWith(beforeFit, model);
    expect(before).toMatchObject({
      mode: 'heuristic',
      expectedPrice: issueWith(beforeFit).expectedPrice,
      modelSelection: { status: 'fallback' },
      directionalProbability: null,
    });
    expect(before.modelSelection.reason).toMatch(/cutoff|availab|future|time/);
    const cold = issueWith(chartAtCutoff(reviewAt + day, { barCount: 2 }).input, model);
    expect(cold).toMatchObject({
      mode: 'heuristic',
      status: 'insufficient_evidence',
      expectedPrice: null,
      expectedDisplacement: null,
      directionalProbability: null,
      modelSelection: { status: 'unavailable' },
    });
  });

  it('checks model provenance, chart lookback and anchor age at the actual decision time', async () => {
    // Challenge a fixture chart with an envelope claiming a different provenance.
    const competing = await loadChartModelArtifact(
      await reseal({ ...artifact, provenance: 'original-recording' }),
    );
    expect(issueWith(next, competing).modelSelection).toMatchObject({
      status: 'fallback',
      reason: 'chart_model_provenance_mismatch',
    });
    const longerLookback = {
      ...next,
      snapshot: { ...next.snapshot, lookbackMs: next.snapshot.lookbackMs + 60_000 },
    };
    expect(issueWith(longerLookback, model).modelSelection).toMatchObject({
      status: 'fallback',
      reason: 'chart_model_lookback_mismatch',
    });
    const stale = chartAtCutoff(next.snapshot.decisionAt, { issueDelayMs: 6000 }).input;
    const fallback = issueWith(stale, model);
    expect(fallback).toMatchObject({
      mode: 'heuristic',
      expectedPrice: issueWith(stale).expectedPrice,
      directionalProbability: null,
      modelSelection: { status: 'fallback', reason: 'chart_model_anchor_stale' },
    });
  });

  it('rejects tampered coefficients and pressure-bearing or legacy feature schemas even if the latter have a fresh digest', async () => {
    const altered = roundTrip(artifact);
    altered.cells[0].meanReturn += 0.000001;
    await expect(loadChartModelArtifact(altered)).rejects.toThrow();
    const unknownField = await reseal({ ...roundTrip(artifact), spotFlowImbalance: 0.9 });
    await expect(loadChartModelArtifact(unknownField)).rejects.toThrow();
    const legacy = await reseal({
      ...roundTrip(artifact),
      featureVersion: 'directional-features-v1',
    });
    await expect(loadChartModelArtifact(legacy)).rejects.toThrow();
    const impossibleClocks = await reseal({
      ...roundTrip(artifact),
      trainedThrough: artifact.validatedThrough,
    });
    await expect(loadChartModelArtifact(impossibleClocks)).rejects.toThrow();
  });

  it('retains the fitted point and interval while withholding unsupported directional probabilities', async () => {
    // The first six paired dates of each fixture cycle have varied returns but no flat outcomes.
    const onlyAligned = await fit(
      rows.filter((_, index) => Math.floor(index / 2) % moveByCycle.length < 6),
    );
    const pointModel = await loadChartModelArtifact(roundTrip(onlyAligned.artifact));
    expect(issueWith(next, pointModel)).toMatchObject({
      mode: 'trained',
      status: 'issued',
      calibrationStatus: 'probabilities-unavailable',
      expectedPrice: expect.any(Number),
      range: { lower: expect.any(Number), upper: expect.any(Number) },
      directionalProbability: null,
      modelSelection: { status: 'applied' },
    });
  });

  it('purges late development outcomes and a calibration block touching the final validation embargo', async () => {
    const lateIndex = Math.floor(days / 4);
    const validationIndex = Math.floor(days * 0.8);
    const delayedRows = rows.slice();
    delayedRows[lateIndex] = {
      ...rows[lateIndex],
      labelAvailableAt: rows[days - 2].labelAvailableAt,
    };
    delayedRows[validationIndex - 1] = labeledRow(
      rows[validationIndex].decisionAt - 30 * 60_000,
      -1,
      -4,
    );
    const substituted = delayedRows.map((row, i) =>
      i === lateIndex || i === validationIndex - 1 ? { ...row, realizedReturn: -0.75 } : row,
    );
    const first = await fit(delayedRows);
    const second = await fit(substituted.toReversed());
    expect(first.artifact).toBeTruthy();
    expect(first.report.split.purged).toBe(2);
    expect(second.artifact).toEqual(first.artifact);
  });

  it('fits both chart setups three minutes apart and dates every stage through the later receipt', async () => {
    const minute = 60_000;
    const rowsByDate = Array.from({ length: 80 }, (_, index) => {
      const firstAt = start + index * day;
      const move = moveByCycle[index % moveByCycle.length];
      const rising = labeledRow(firstAt, 1, move);
      const falling = labeledRow(firstAt + 3 * minute, -1, -move);
      return [rising, { ...falling, labelAvailableAt: firstAt + 12 * minute }];
    });
    const finalReceipt = rowsByDate.at(-1)[1].labelAvailableAt;
    const publishedAt = finalReceipt + 2 * minute;
    const result = await fit(rowsByDate.flat(), {
      asOf: finalReceipt,
      publicationClock: () => publishedAt,
    });
    const horizon = result.report.horizons.find((item) => item.horizonSeconds === horizonSeconds);
    expect(horizon.supportedCells).toBe(2);
    for (const [stage, cutoff] of [
      ['development', 'trainedThrough'],
      ['calibration', 'calibratedThrough'],
      ['validation', 'validatedThrough'],
    ]) {
      const coverage = horizon.stages[stage];
      expect(coverage.rows).toBeGreaterThan(0);
      expect(coverage.cellRows).toBe(2 * coverage.rows);
      expect(coverage.excludedOverlap).toBe(coverage.rows);
      expect(coverage.excludedCellOverlap).toBe(0);
      const lastDay = rowsByDate.find(([first]) => first.decisionAt === coverage.endAt);
      expect(result.artifact[cutoff]).toBe(lastDay[1].labelAvailableAt);
    }
    expect(result.artifact).toMatchObject({
      validatedThrough: finalReceipt,
      availableAt: publishedAt,
    });
    const verified = await loadChartModelArtifact(roundTrip(result.artifact));
    const early = issueWith(chartAtCutoff(finalReceipt).input, verified);
    expect(early.modelSelection.reason).toBe('chart_model_not_yet_available');
    for (const trend of [-1, 1]) {
      const issued = issueWith(chartAtCutoff(publishedAt, { trend }).input, verified);
      expect(issued).toMatchObject({ mode: 'trained', modelSelection: { status: 'applied' } });
    }
  });

  it('excludes every foreign feature row and every target that was unavailable at the fit cutoff', async () => {
    const contaminated = await fit(rows.map((row) => ({ ...row, depthImbalance: 0 })));
    expect(contaminated.artifact).toBeNull();
    const forbidden = contaminated.report.horizons.find(
      (item) => item.horizonSeconds === horizonSeconds,
    );
    expect(forbidden.omitted.incompatible_or_unavailable_chart_features).toBe(rows.length);
    const immature = await fit(rows.map((row) => ({ ...row, labelAvailableAt: reviewAt + day })));
    expect(immature.artifact).toBeNull();
    const future = immature.report.horizons.find((item) => item.horizonSeconds === horizonSeconds);
    expect(future.omitted.label_unavailable_at_fit).toBe(rows.length);
  });

  it('keeps contract, pressure and model-selection inputs outside both trained scores and learned uncertainty', () => {
    const expected = createChartForecastTracker({ model }).observe(next);
    expect(getHorizon(expected).mode).toBe('trained');
    for (const side of [-1, 1]) {
      const foreign = {
        kalshiMarket: { ticker: 'FOREIGN', target: side > 0 ? 1 : 1_000_000 },
        kalshiQuote: { yesBid: side > 0 ? 0.99 : 0.01 },
        pressure: { applied: side > 0, signedRate: side * 100000 },
        derivatives: { liquidationImbalance: side },
        depthImbalance: side,
        models: { active: { id: 'unrelated-' + side } },
      };
      const input = { ...next, ...foreign, snapshot: { ...next.snapshot, ...foreign } };
      expect(JSON.stringify(createChartForecastTracker({ model }).observe(input))).toBe(
        JSON.stringify(expected),
      );
    }
  });
});
