// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chartForecastHorizons,
  createChartForecastTracker,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import {
  chartForecastVersion,
  chartModelVersions,
  extractChartModelRow,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';
import { prepareChartPriceInput } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils.js';
import {
  directionalBenchmarkPolicy,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import { readMarketManifest, readPanelFile, visitMarketSnapshots } from './frozenMarketPanel.mjs';

export const chartDatasetSchema = Object.freeze({
  version: 'chart-price-dataset-v1',
  forecastVersion: chartForecastVersion,
  featureVersion: chartModelVersions.featureVersion,
  labelVersion: chartModelVersions.labelVersion,
});
const { labelWaitMs, gridMs } = directionalBenchmarkPolicy;
const rowKey = (decisionAt, horizon) => decisionAt + '/' + horizon;
/** @typedef {import('../../src/features/ForecastResearch/features/DirectionalLearning/utils/chartForecastTraining.utils.js').ChartTrainingCohort} ChartTrainingCohort */
/** @typedef {import('../../src/features/ForecastResearch/features/DirectionalLearning/utils/chartForecastTraining.utils.js').ChartTrainingRow} ChartTrainingRow */
/** @typedef {import('../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils.js').ChartPriceAnchor} ChartPriceAnchor */
/** @typedef {{snapshotId:string, chartStatus:string, anchor:ChartPriceAnchor|null,
 * endpoint:ChartPriceAnchor|null, row:ChartTrainingRow}} ChartExample */

// The manifest binds endpoint identity and price to an exact original index second.
// Recompute the return against the independent chart anchor, never a baseline projection.
export const getIndexEndpoints = async ({ directory, manifest }, decisions) => {
  const text = await readPanelFile(directory, manifest, 'movement-labels.jsonl');
  const endpoints = new Map();
  for (const line of text.trimEnd().split('\n')) {
    const label = JSON.parse(line);
    const { decisionAt, horizonSeconds, dueAt, revisionCutoff, endpoint } = label;
    const rawPrice = endpoint?.price;
    const price =
      typeof rawPrice === 'number' ||
      (typeof rawPrice === 'string' && rawPrice.length <= 202 && /^\d+(\.\d+)?$/.test(rawPrice))
        ? Number(rawPrice)
        : null;
    const key = rowKey(decisionAt, horizonSeconds);
    assert.ok(
      !endpoints.has(key) && decisions.has(decisionAt),
      'Duplicate or unscheduled index label',
    );
    assert.equal(label.snapshotId, decisions.get(decisionAt), 'Label belongs to another snapshot');
    assert.ok(chartForecastHorizons.includes(horizonSeconds));
    assert.equal(dueAt, decisionAt + horizonSeconds * 1000);
    assert.equal(revisionCutoff, dueAt + labelWaitMs);
    if (endpoint === null) {
      assert.equal(
        label.reason,
        revisionCutoff > manifest.configuration.asOf
          ? 'label-vintage-open'
          : 'exact-endpoint-unavailable',
      );
    } else {
      assert.ok(label.reason === null && revisionCutoff <= manifest.configuration.asOf);
      assert.ok(
        endpoint.provenance === manifest.configuration.provenance &&
          typeof endpoint.id === 'string' &&
          endpoint.id &&
          typeof endpoint.recordingId === 'string' &&
          endpoint.recordingId &&
          endpoint.eventAt === dueAt &&
          Number.isSafeInteger(endpoint.receivedAt) &&
          Number.isSafeInteger(endpoint.availableAt) &&
          dueAt <= endpoint.receivedAt &&
          endpoint.receivedAt <= endpoint.availableAt &&
          endpoint.availableAt <= revisionCutoff &&
          Number.isFinite(price) &&
          price > 0 &&
          (endpoint.sourceId === undefined || endpoint.sourceId === 'cf-brti') &&
          (endpoint.instrument === undefined || endpoint.instrument === 'BRTI') &&
          (endpoint.currency === undefined || endpoint.currency === 'USD') &&
          (endpoint.kind === undefined || endpoint.kind === 'reference') &&
          !endpoint.repeatOfPreviousValue,
        'Invalid index endpoint or receipt clock',
      );
    }
    endpoints.set(
      key,
      endpoint && {
        price,
        eventAt: endpoint.eventAt,
        availableAt: endpoint.availableAt,
      },
    );
  }
  assert.equal(
    endpoints.size,
    decisions.size * chartForecastHorizons.length,
    'Incomplete index label grid',
  );
  return endpoints;
};

/** Generate chronological examples from market snapshots, then attach the exact
 * same-source terminal price observable at the label's fixed revision cutoff.
 * @param {string[]} directories @param {string} sourceId @param {number} asOf
 * @returns {Promise<ChartTrainingCohort & {datasetId:string,panelIds:string[],examples:ChartExample[]}>} */
export const readChartTrainingPanel = async (directories, sourceId, asOf) => {
  assert.ok(
    sourceId === 'cf-brti' || sourceId === 'coinbase-btc-usd',
    'Unsupported chart training source',
  );
  assert.ok(directories.length && Number.isSafeInteger(asOf) && asOf > 0);
  const panels = await Promise.all(
    directories.map(async (directory) => ({
      directory,
      manifest: await readMarketManifest(directory),
      decisions: new Map(),
    })),
  );
  panels.sort((a, b) => a.manifest.configuration.startAt - b.manifest.configuration.startAt);
  const { provenance, lookbackMs } = panels[0].manifest.configuration;
  assert.ok(['original-recording', 'synthetic-fixture'].includes(provenance));
  assert.ok(Number.isSafeInteger(lookbackMs) && lookbackMs > 0);
  const construction = sourceId === 'cf-brti' ? 'index-seconds' : 'native-minutes';
  const frozen = [];
  const spotCloses = new Map();
  let tracker;
  /** @type {number|null} */
  let previousEnd = null;
  for (const panel of panels) {
    const { configuration } = panel.manifest;
    validateMarketGrid(configuration);
    assert.deepEqual(
      configuration.direction,
      directionalBenchmarkPolicy,
      'Unknown market grid or endpoint policy',
    );
    assert.equal(configuration.provenance, provenance, 'Cannot mix training provenance');
    assert.equal(configuration.lookbackMs, lookbackMs, 'Cannot mix training lookbacks');
    assert.ok(configuration.asOf <= asOf, 'Market panel vintage is after the training cutoff');
    assert.ok(
      previousEnd === null || configuration.startAt > previousEnd,
      'Overlapping market panels',
    );
    if (previousEnd === null || configuration.startAt !== previousEnd + gridMs)
      tracker = createChartForecastTracker();
    previousEnd = configuration.endAt;
    await visitMarketSnapshots(panel.directory, panel.manifest, (snapshot, snapshotId) => {
      /** @type {import('../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils.js').ChartPriceRequest} */
      const input = { sourceId, snapshot };
      const issue = tracker.observe(input);
      panel.decisions.set(issue.decisionAt, snapshotId);
      for (const forecast of issue.forecasts) {
        frozen.push({
          snapshotId,
          decisionAt: issue.decisionAt,
          horizonSeconds: forecast.horizonSeconds,
          anchor: issue.anchor,
          status: forecast.status,
          features: extractChartModelRow(issue, forecast),
        });
      }
      if (sourceId === 'coinbase-btc-usd') {
        const { snapshot: vetted } = prepareChartPriceInput(input);
        const targetAt = snapshot.decisionAt - labelWaitMs;
        const bar = vetted?.bars[60].find((item) => item.endAt === targetAt);
        if (bar)
          spotCloses.set(targetAt, {
            price: bar.close,
            eventAt: bar.endAt,
            availableAt: bar.availableAt,
          });
      }
    });
  }

  const endpoints = new Map();
  if (sourceId === 'cf-brti') {
    for (const panel of panels) {
      const prices = await getIndexEndpoints(panel, panel.decisions);
      for (const [key, price] of prices) endpoints.set(key, price);
    }
  }
  const panelIds = panels.map(({ manifest }) => manifest.datasetId);
  const identity = createHash('sha256').update(
    JSON.stringify([chartDatasetSchema, sourceId, lookbackMs, provenance, panelIds]) + '\n',
  );
  const examples = frozen.map(
    ({ features, snapshotId, decisionAt, horizonSeconds, status, anchor }) => {
      const targetAt = decisionAt + horizonSeconds * 1000;
      const labelAvailableAt = targetAt + labelWaitMs;
      const endpoint =
        sourceId === 'cf-brti'
          ? endpoints.get(rowKey(decisionAt, horizonSeconds))
          : spotCloses.get(targetAt);
      const realizedReturn =
        endpoint && anchor && labelAvailableAt <= asOf
          ? (endpoint.price - anchor.price) / anchor.price
          : null;
      /** @type {ChartTrainingRow} */
      const row = {
        sourceId,
        construction,
        provenance,
        lookbackMs,
        decisionAt,
        horizonSeconds,
        ...features,
        targetAt,
        labelAvailableAt,
        realizedReturn: Number.isFinite(realizedReturn) ? realizedReturn : null,
      };
      identity.update(
        JSON.stringify([snapshotId, status, anchor?.price ?? null, endpoint?.price ?? null, row]) +
          '\n',
      );
      return { snapshotId, chartStatus: status, anchor, endpoint: endpoint ?? null, row };
    },
  );
  return {
    datasetId: identity.digest('hex'),
    sourceId,
    construction,
    provenance,
    lookbackMs,
    panelIds,
    examples,
  };
};
