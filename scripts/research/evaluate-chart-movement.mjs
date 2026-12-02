import assert from 'node:assert/strict';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  createChartForecastTracker,
  chartForecastHorizons,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import { chartForecastVersion } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';
import {
  directionalBenchmarkPolicy,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import { readMarketManifest, readPanelFile, visitMarketSnapshots } from './frozenMarketPanel.mjs';
import { getIndexEndpoints } from './chartTrainingPanel.mjs';
import { createChartTrainingArchive } from './chartTrainingArchive.mjs';
import {
  breakoutVintage,
  indexSeconds,
  priorPriceRange,
  labelRangeBreak,
  summarizeChartEvaluation,
  createFormationFollowUp,
} from './chartMovementMetrics.mjs';
import { getResearchImplementation } from './researchImplementation.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { output: { type: 'string' }, fixture: { type: 'boolean' }, help: { type: 'boolean' } },
});
const keyOf = (decisionAt, horizon) => decisionAt + '/' + horizon;

const evaluate = async (directory, output) => {
  const manifest = await readMarketManifest(directory);
  const config = manifest.configuration;
  validateMarketGrid(config);
  assert.deepEqual(config.direction, directionalBenchmarkPolicy);
  assert.equal(config.provenance, values.fixture ? 'synthetic-fixture' : 'original-recording');
  const calls = new Map();
  for (const line of (await readPanelFile(directory, manifest, 'movement-calls.jsonl'))
    .trimEnd()
    .split('\n')) {
    const row = JSON.parse(line),
      key = keyOf(row.decisionAt, row.horizonSeconds);
    assert.ok(
      !calls.has(key) && chartForecastHorizons.includes(row.horizonSeconds),
      'Duplicate or unknown benchmark',
    );
    calls.set(key, row);
  }
  const tracker = createChartForecastTracker(),
    spotTracker = createChartForecastTracker();
  const formations = createFormationFollowUp();
  const decisions = new Map(),
    rows = [],
    awaitingVintage = new Map();
  await visitMarketSnapshots(directory, manifest, (snapshot, snapshotId) => {
    const issue = tracker.observe({ snapshot, sourceId: 'cf-brti' });
    formations.observe(issue);
    const spotIssue = spotTracker.observe({ snapshot, sourceId: 'coinbase-btc-usd' });
    const { decisionAt, anchor } = issue;
    assert.equal(decisionAt, snapshot.decisionAt);
    decisions.set(decisionAt, snapshotId);
    const seconds = indexSeconds(snapshot);
    for (const row of awaitingVintage.get(decisionAt) ?? [])
      row.priceBreak = labelRangeBreak(row, seconds);
    awaitingVintage.delete(decisionAt);
    const priorRange = priorPriceRange(seconds, anchor);
    for (const [index, forecast] of issue.forecasts.entries()) {
      const { horizonSeconds, expectedPrice } = forecast;
      const call = calls.get(keyOf(decisionAt, horizonSeconds));
      assert.equal(call?.snapshotId, snapshotId, 'Benchmark does not belong to decision snapshot');
      if (call.anchor) {
        assert.ok(
          call.anchor.eventAt <= call.anchor.receivedAt &&
            call.anchor.receivedAt <= call.anchor.availableAt &&
            call.anchor.availableAt <= decisionAt &&
            call.anchor.provenance === config.provenance,
        );
      }
      if (call.momentumStart) {
        assert.ok(
          call.momentumStart.eventAt ===
            call.anchor.eventAt - directionalBenchmarkPolicy.momentumSeconds * 1000 &&
            call.momentumStart.eventAt <= call.momentumStart.receivedAt &&
            call.momentumStart.receivedAt <= call.momentumStart.availableAt &&
            call.momentumStart.availableAt <= decisionAt &&
            call.momentumStart.provenance === config.provenance,
        );
      }
      const sameAnchor =
        !!anchor &&
        call.anchor?.eventAt === anchor.eventAt &&
        Number(call.anchor.price) === anchor.price;
      const row = {
        snapshotId,
        decisionAt,
        horizonSeconds,
        anchorAt: anchor?.eventAt ?? null,
        anchorPrice: anchor?.price ?? null,
        status: forecast.status,
        mode: forecast.mode,
        outlook: forecast.outlook,
        expectedPrice,
        chart: forecast.expectedDisplacement,
        range: forecast.range,
        pattern: forecast.primaryPattern,
        hypothesis: forecast.hypothesis,
        priorRange,
        sameAnchor,
        spotStatus: spotIssue.forecasts[index].status,
        chartLimitations: forecast.limitations,
        baselineAnchorPrice: call.anchor ? Number(call.anchor.price) : null,
        zero: call.predictions.zeroChange?.displacement ?? null,
        momentum: call.predictions.momentum?.displacement ?? null,
        priceBreak: {
          reason: priorRange ? 'path_vintage_outside_panel' : 'prior_window_unavailable',
        },
      };
      assert.ok(row.zero === null || row.zero === 0);
      rows.push(row);
      const vintage = breakoutVintage(decisionAt, horizonSeconds);
      if (!awaitingVintage.has(vintage)) awaitingVintage.set(vintage, []);
      awaitingVintage.get(vintage).push(row);
    }
  });
  assert.equal(calls.size, rows.length, 'Incomplete benchmark grid');
  const labels = await getIndexEndpoints({ directory, manifest }, decisions);
  for (const row of rows) {
    const end = labels.get(keyOf(row.decisionAt, row.horizonSeconds));
    row.endpoint = end?.price ?? null;
    row.realized = end && row.anchorPrice !== null ? end.price - row.anchorPrice : null;
    row.baselineRealized =
      end && row.baselineAnchorPrice !== null ? end.price - row.baselineAnchorPrice : null;
    row.exclusion =
      row.status !== 'issued'
        ? row.status
        : row.endpoint === null
          ? 'missing_endpoint'
          : !row.sameAnchor
            ? 'different_baseline_anchor'
            : row.zero === null || row.momentum === null
              ? 'missing_baseline'
              : null;
    row.paired = row.exclusion === null;
  }
  const followed = formations.finish(config.endAt);
  const formationOutcomes = {};
  for (const event of followed) {
    const group = (formationOutcomes[event.category] ??= {});
    group[event.outcome] = (group[event.outcome] ?? 0) + 1;
  }
  const summary = {
    version: 'chart-movement-evaluation-v1',
    forecastVersion: chartForecastVersion,
    sourceId: 'cf-brti',
    formationOutcomes,
    benchmarkVersion: directionalBenchmarkPolicy.version,
    panelId: manifest.datasetId,
    configuration: config,
    implementation: await getResearchImplementation(process.cwd()),
    method: {
      direction: 'Sign of terminal displacement, with flat as a third class.',
      point:
        'Mean absolute error, signed bias and magnitude error in USD per BTC on exact common-anchor matched rows.',
      disjointGrid:
        'One fixed grid per horizon starting at panel start, stride strictly greater than horizon. Returns still share price history and market date.',
      priceBreak:
        'First future original BRTI second strictly outside the 180s high/low observed at issuance. An issued terminal price beyond that edge counts as a prediction. Requires an intact range and future path. A prior crossing between the latest observed price and issuance is excluded.',
      pathVintage:
        'First panel minute at or after terminal second plus ten minutes. The terminal label uses the separate exact frozen revision cutoff.',
      formationTiming:
        'Unique stable pattern ID, unconfirmed structural pattern with an issued directional point aligned to its bias. Follow the subsequent state on minute snapshots. A confirmation must match the direction and occur inside an issued horizon. Observation clock resolution is one minute.',
      probabilities:
        'Heuristic issue, no class probabilities. Range coverage is empirical on matched rows.',
      aggregation:
        'Break/reversal counts are decision opportunities. The same physical move may contribute to several horizons or neighboring decisions.',
    },
    overall: summarizeChartEvaluation(rows, config.startAt),
    horizons: chartForecastHorizons.map((horizonSeconds) => ({
      horizonSeconds,
      ...summarizeChartEvaluation(
        rows.filter((row) => row.horizonSeconds === horizonSeconds),
        config.startAt,
      ),
    })),
  };
  const archive = await createChartTrainingArchive(output);
  try {
    for (const row of rows) await archive.append('decisions.jsonl', row);
    for (const event of followed) await archive.append('formations.jsonl', event);
    await archive.finish(summary);
  } catch (error) {
    await archive.abort();
    throw error;
  }
  console.log(
    JSON.stringify({
      output,
      panel: manifest.datasetId,
      scheduled: rows.length,
      paired: summary.overall.paired.count,
    }),
  );
};

if (values.help)
  console.log(
    'pnpm exec tsx --tsconfig jsconfig.json scripts/research/evaluate-chart-movement.mjs PANEL --output NEW_DIRECTORY [--fixture]',
  );
else {
  assert.ok(
    positionals.length === 1 && values.output,
    'Supply one frozen panel and a new output directory.',
  );
  await evaluate(path.resolve(positionals[0]), path.resolve(values.output));
}
