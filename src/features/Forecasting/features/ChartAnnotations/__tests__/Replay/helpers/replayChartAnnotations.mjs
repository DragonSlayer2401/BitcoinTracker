import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { indexSeconds } from '../../../../../../../../scripts/research/chartMovementMetrics.mjs';
import { getBenchmarkChartData } from '@/features/MarketData/utils/benchmarkChart.utils';
import {
  getChartIndicators,
  aggregateChartCandles,
} from '@/features/MarketData/features/PriceChart/utils/chartIndicators.utils';
import { getVisibleChartOverlays } from '@/features/MarketData/features/PriceChart/utils/chartOverlaySelection.utils';
import { getPriceChartOption } from '@/features/MarketData/features/PriceChart/utils/priceChart.utils';
import {
  readMarketManifest,
  visitMarketSnapshots,
} from '../../../../../../../../scripts/research/frozenMarketPanel.mjs';
import { createChartForecastTracker } from '../../../../TechnicalForecast/utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../../../TechnicalForecast/utils/technicalStructure.utils.js';
import { createPricePathForecast } from '../../../../TechnicalForecast/utils/pricePaths.utils.js';
import { createMarketChartAnnotations } from '../../../utils/marketChartAnnotations.utils.js';
import {
  diffMarketChartAnnotations,
  matchesAnnotationSeries,
} from '../../../utils/chartAnnotationContract.utils.js';

const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const distribution = (values) => {
  values.sort((a, b) => a - b);
  const percentile = (fraction) => values[Math.ceil(values.length * fraction) - 1] ?? null;
  return { median: percentile(0.5), p95: percentile(0.95), maximum: values.at(-1) ?? null };
};

const indexZoneEvents = (structure) => {
  const events = new Map();
  for (const frame of structure?.timeframes ?? []) {
    const rows = new Map(frame.levels.zoneEvents.map((event) => [event.id, event]));
    for (const zone of [...frame.levels.retiredZones, ...frame.levels.zones]) {
      for (const event of [...zone.breakoutHistory, ...zone.retestHistory])
        rows.set(event.id, event);
    }
    events.set(frame.intervalSeconds, rows);
  }
  return events;
};

// Verify the series, vintage, geometry and entity identity of every output. The
// SHA-256 covers the full JSON, including original coordinates, labels, explanations and links.
const replay = async (directory, timing) => {
  const manifest = await readMarketManifest(directory);
  const { provenance, direction } = manifest.configuration;
  assert.equal(provenance, 'original-recording');
  assert.equal(direction.sourceId, 'cf-brti');
  const chart = createChartForecastTracker({ captureAnnotations: true });
  const tracker = createTechnicalStructureTracker();
  const identities = new Map();
  const hash = createHash('sha256');
  const buildTimes = [],
    sizes = [];
  const report = {
    datasetId: manifest.datasetId,
    cutoffs: 0,
    empty: 0,
    annotations: 0,
    families: {},
    kinds: {},
    coordinates: {},
    newRows: 0,
    revisions: 0,
    unchanged: 0,
    removed: 0,
    reappearances: 0,
    publishedZoneEvents: 0,
    checkedForecastPaths: 0,
    largestSnapshot: null,
  };
  let previous = null;
  const detectorMs = [],
    selectionMs = [],
    optionMs = [],
    totalMs = [];
  const started = performance.now();
  await visitMarketSnapshots(directory, manifest, (snapshot) => {
    const tick = performance.now();
    const issue = chart.observe({ snapshot, sourceId: direction.sourceId });
    const observedPrices = chart.getObservedPrices();
    const structure = tracker.observe(observedPrices);
    const pricePaths = createPricePathForecast(issue, structure);
    const chartEvidence = chart.getAnnotationEvidence();
    const before = performance.now();
    const bundle = createMarketChartAnnotations({
      issue,
      structure,
      pricePaths,
      chartEvidence,
    });
    buildTimes.push(performance.now() - before);
    if (timing) {
      detectorMs.push(before - tick);
      const endTime = snapshot.decisionAt,
        startTime = endTime - 3_600_000;
      const settings = { startTime, endTime, candleMinutes: 1, showRsi: true, showMacd: true };
      const selecting = performance.now();
      const engineAnnotations = getVisibleChartOverlays({
        ...settings,
        marketRows: bundle.annotations,
        preferences: undefined,
        selectedId: null,
      });
      const preparing = performance.now();
      selectionMs.push(preparing - selecting);
      const samples = [...indexSeconds(snapshot)].map(([time, price]) => ({ time, price }));
      const data = getBenchmarkChartData({ available: true, samples }, endTime);
      const candles = aggregateChartCandles(data.candles, 1, endTime);
      getPriceChartOption({
        ...settings,
        engineAnnotations,
        source: 'brti',
        view: 'candles',
        readings: data.readings.filter((point) => point.time >= startTime),
        candles: candles.filter((bar) => bar.time >= startTime),
        indicators: getChartIndicators(candles),
        currentReading: data.current,
        currentPriceStatus: data.status,
        target: null,
        deadline: null,
        zoomRange: null,
        settlement: null,
      });
      optionMs.push(performance.now() - preparing);
      totalMs.push(performance.now() - tick);
    }
    assert.equal(bundle.asOf, snapshot.decisionAt);
    assert.equal(bundle.scope, 'market');
    assert.equal(bundle.status, 'available');
    assert.equal(bundle.provenance, provenance);
    assert.ok(matchesAnnotationSeries(bundle.series, issue.series));
    if (bundle.structureAt !== null) assert.ok(bundle.structureAt <= bundle.asOf);
    const serialized = JSON.stringify(bundle);
    hash.update(serialized).update('\n');
    const bytes = Buffer.byteLength(serialized);
    sizes.push(bytes);
    if (bytes > (report.largestSnapshot?.bytes ?? 0)) {
      const bytesByKind = {};
      for (const row of bundle.annotations) {
        bytesByKind[row.kind] =
          (bytesByKind[row.kind] ?? 0) + Buffer.byteLength(JSON.stringify(row));
      }
      report.largestSnapshot = {
        at: bundle.asOf,
        bytes,
        rows: bundle.annotations.length,
        largestKinds: Object.entries(bytesByKind)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3),
      };
    }
    report.cutoffs++;
    if (!bundle.annotations.length) report.empty++;
    const ids = new Set();
    const prior = new Set(previous?.annotations.map((row) => row.id));
    const delta = diffMarketChartAnnotations(previous, bundle);
    const changed = new Set(delta.upsert.map((row) => row.id));
    const zoneEvents = indexZoneEvents(structure);
    for (const row of bundle.annotations) {
      assert.ok(!ids.has(row.id));
      ids.add(row.id);
      const entity = JSON.stringify([
        row.family,
        row.intervalSeconds,
        row.entityId,
        row.kind,
        row.part ?? null,
      ]);
      if (identities.has(entity)) {
        assert.equal(row.id, identities.get(entity));
        if (!prior.has(row.id)) report.reappearances++;
      } else {
        identities.set(entity, row.id);
      }
      if (!prior.has(row.id)) {
        assert.ok(changed.has(row.id));
        report.newRows++;
      } else if (changed.has(row.id)) report.revisions++;
      else report.unchanged++;
      assert.ok(matchesAnnotationSeries(row.series, issue.series));
      assert.equal(row.provenance, provenance);
      assert.ok(
        Number.isSafeInteger(row.detectedAt) &&
          row.detectedAt <= row.availableAt &&
          row.availableAt <= bundle.asOf,
      );
      assert.ok(row.label && row.explanation);
      increment(report.families, row.family);
      increment(report.kinds, row.kind);
      for (const coordinate of row.geometry.points) {
        assert.ok(Number.isSafeInteger(coordinate.time));
        if (row.basis === 'observed') assert.ok(coordinate.time <= row.availableAt);
        if (row.geometry.type === 'band')
          assert.ok(
            Number.isFinite(coordinate.lower) &&
              Number.isFinite(coordinate.upper) &&
              coordinate.lower <= coordinate.upper,
          );
        else if (row.geometry.type !== 'time-marker')
          assert.ok(Number.isFinite(coordinate.price ?? coordinate.value));
        increment(report.coordinates, row.basis);
      }
      if (row.family === 'structure' && row.links?.zoneId && row.kind === 'event-marker') {
        const event = zoneEvents.get(row.intervalSeconds).get(row.entityId);
        assert.equal(row.links.zoneId, event.zoneId);
        assert.ok(event.observedAt <= row.availableAt);
        assert.deepEqual(row.geometry.points, [{ time: event.barEndAt, price: event.close }]);
        report.publishedZoneEvents++;
      }
      if (row.kind === 'forecast-path') {
        const path = pricePaths.paths.find((path) => path.id === row.links.pathId);
        assert.equal(row.links.pathIssueId, pricePaths.id);
        assert.deepEqual(
          row.geometry.points,
          path.points.map((knot) => ({
            time: pricePaths.decisionAt + knot.elapsedMs,
            price: knot.price,
          })),
        );
        report.checkedForecastPaths++;
      }
    }
    for (const id of delta.removed) assert.ok(prior.has(id) && !ids.has(id));
    report.removed += delta.removed.length;
    report.annotations += ids.size;
    previous = bundle;
  });
  return {
    ...report,
    uniqueIds: identities.size,
    sha256: hash.digest('hex'),
    bytes: distribution(sizes),
    annotationBuildMs: distribution(buildTimes),
    ...(timing && {
      pipelineMs: {
        detector: distribution(detectorMs),
        selection: distribution(selectionMs),
        historicalPricesAndOption: distribution(optionMs),
        tick: distribution(totalMs),
        ticksOverOneSecond: totalMs.filter((ms) => ms > 1000).length,
      },
    }),
    elapsedSeconds: (performance.now() - started) / 1000,
  };
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { timing: { type: 'boolean' } },
});
if (!positionals.length) throw new Error('Supply a frozen original BRTI panel directory.');
for (const directory of positionals)
  console.log(JSON.stringify(await replay(directory, values.timing)));
