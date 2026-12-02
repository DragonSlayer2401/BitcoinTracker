import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createChartForecastTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils.js';
import { createPricePathForecast } from '../../src/features/Forecasting/features/TechnicalForecast/utils/pricePaths.utils.js';
import {
  directionalBenchmarkPolicy,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import { indexSeconds } from './chartMovementMetrics.mjs';
import { getIndexEndpoints } from './chartTrainingPanel.mjs';
import { readMarketManifest, readPanelFile, visitMarketSnapshots } from './frozenMarketPanel.mjs';

const horizons = [30, 60, 180, 300, 600, 900];
const keyOf = (at, seconds) => at + '/' + seconds;
const readBaselines = async (directory, manifest) => {
  const calls = new Map();
  const file = await readPanelFile(directory, manifest, 'movement-calls.jsonl');
  for (const line of file.trimEnd().split('\n')) {
    const call = JSON.parse(line);
    const key = keyOf(call.decisionAt, call.horizonSeconds);
    assert(!calls.has(key), 'Duplicate baseline observation');
    calls.set(key, call);
  }
  return calls;
};

const summarize = (rows) => {
  const excluded = {};
  const errors = { path: 0, zeroChange: 0, momentum: 0 };
  let issued = 0;
  let paired = 0;
  for (const row of rows) {
    if (Number.isFinite(row.expected)) issued++;
    if (row.reason) {
      excluded[row.reason] = (excluded[row.reason] ?? 0) + 1;
      continue;
    }
    errors.path += Math.abs(row.expected - row.realized);
    errors.zeroChange += Math.abs(row.anchorPrice - row.realized);
    errors.momentum += Math.abs(row.anchorPrice + row.momentum - row.realized);
    paired++;
  }
  const maeUsd = Object.fromEntries(
    Object.entries(errors).map(([method, sum]) => [method, paired ? sum / paired : null]),
  );
  return { opportunities: rows.length, issued, paired, excluded, maeUsd };
};

const evaluate = async (directory) => {
  const manifest = await readMarketManifest(directory);
  const { configuration } = manifest;
  validateMarketGrid(configuration);
  assert.deepEqual(configuration.direction, directionalBenchmarkPolicy);
  assert.equal(configuration.provenance, 'original-recording');
  const prices = createChartForecastTracker();
  const structure = createTechnicalStructureTracker();
  const decisions = new Map();
  const rows = [];
  const tenMinuteLabels = new Map();
  const digest = createHash('sha256');
  await visitMarketSnapshots(directory, manifest, (snapshot, snapshotId) => {
    const issue = prices.observe({ snapshot, sourceId: configuration.direction.sourceId });
    const evidence = structure.observe(prices.getObservedPrices());
    const forecast = createPricePathForecast(issue, evidence);
    digest.update(JSON.stringify(forecast)).update('\n');
    decisions.set(issue.decisionAt, snapshotId);
    for (const seconds of horizons) {
      const horizon = forecast.horizons.find((item) => item.elapsedMs === seconds * 1000);
      rows.push({
        decisionAt: issue.decisionAt,
        snapshotId,
        seconds,
        anchor: issue.anchor,
        expected: horizon?.expectedPrice ?? null,
        forecastReason: horizon?.reason ?? forecast.reason,
      });
    }
    // The archived ten-horizon benchmark has no ten-minute label. Admit its exact
    // second only from the snapshot at the same registered ten-minute revision delay.
    const endpointAt = snapshot.decisionAt - directionalBenchmarkPolicy.labelWaitMs;
    const decisionAt = endpointAt - 600_000;
    if (decisions.has(decisionAt))
      tenMinuteLabels.set(decisionAt, indexSeconds(snapshot).get(endpointAt) ?? null);
  });
  const endpoints = await getIndexEndpoints({ directory, manifest }, decisions);
  const calls = await readBaselines(directory, manifest);
  for (const row of rows) {
    const tenMinute = row.seconds === 600;
    const key = keyOf(row.decisionAt, row.seconds);
    const baseline = calls.get(tenMinute ? keyOf(row.decisionAt, 300) : key);
    assert.equal(baseline?.snapshotId, row.snapshotId);
    row.anchorPrice = row.anchor?.price ?? null;
    row.realized = tenMinute
      ? (tenMinuteLabels.get(row.decisionAt) ?? null)
      : (endpoints.get(key)?.price ?? null);
    // Extend the original three-minute log-momentum comparator to the extra horizon.
    const start = baseline.momentumStart;
    if (tenMinute && start) {
      assert(
        start.eventAt ===
          baseline.anchor.eventAt - directionalBenchmarkPolicy.momentumSeconds * 1000 &&
          start.eventAt <= start.receivedAt &&
          start.receivedAt <= start.availableAt &&
          start.availableAt <= row.decisionAt,
      );
    }
    row.momentum = tenMinute
      ? start &&
        row.anchorPrice *
          Math.expm1(
            Math.log(row.anchorPrice / Number(start.price)) *
              (600 / directionalBenchmarkPolicy.momentumSeconds),
          )
      : baseline.predictions.momentum?.displacement;
    if (!Number.isFinite(row.expected)) row.reason = row.forecastReason ?? 'no_directional_point';
    else if (row.realized === null) row.reason = 'exact_endpoint_unavailable';
    else if (
      row.anchor.eventAt !== baseline.anchor?.eventAt ||
      row.anchorPrice !== Number(baseline.anchor.price)
    )
      row.reason = 'different_baseline_anchor';
    else if (!Number.isFinite(row.momentum)) row.reason = 'missing_momentum_baseline';
  }
  return {
    version: 'price-path-replay-v1',
    datasetId: manifest.datasetId,
    issueSha256: digest.digest('hex'),
    units: 'USD per BTC',
    cutoffs: decisions.size,
    overall: summarize(rows),
    horizons: horizons.map((seconds) => ({
      seconds,
      ...summarize(rows.filter((row) => row.seconds === seconds)),
    })),
  };
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { help: { type: 'boolean' } },
});
if (values.help)
  console.log(
    'pnpm research:evaluate-paths PANEL [PANEL ...]\nPrint common-anchor price errors from frozen BRTI panels, one JSON report per panel.',
  );
else {
  if (!positionals.length) throw new Error('Supply a frozen original BRTI panel directory.');
  for (const directory of positionals) console.log(JSON.stringify(await evaluate(directory)));
}
