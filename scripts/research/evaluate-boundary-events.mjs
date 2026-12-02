import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { createDistinctBoundaryEvaluation } from '../../src/features/ForecastResearch/features/EventDatasets/utils/distinctBoundaryEvaluation.utils.js';
import { readMarketManifest, visitMarketSnapshots } from './frozenMarketPanel.mjs';
import { createChartForecastTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils.js';
import { createPricePathForecast } from '../../src/features/Forecasting/features/TechnicalForecast/utils/pricePaths.utils.js';
import {
  evaluatePricePathEvents,
  scoreObservedBoundaryEvents,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/pricePathEvents.utils.js';

// Fixed before examining Phase C outcomes: three-minute paths, four-minute issue stride
// from panel start, original panel label vintage, all selected boundaries, exact pairs.
// This describes one recording day. Distinct calls can reference the same physical zone.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { distinct: { type: 'boolean' } },
});
assert.equal(positionals.length, 1, 'Supply one frozen price panel');
const distinctEvaluation = values.distinct ? createDistinctBoundaryEvaluation() : null;
const directory = positionals[0],
  minute = 60_000,
  horizonMs = 3 * minute,
  strideMs = 4 * minute;
const manifest = await readMarketManifest(directory);
const { gridMs, labelWaitMs, sourceId } = manifest.configuration.direction;
assert.equal(manifest.configuration.provenance, 'original-recording');
assert.equal(gridMs, minute);
assert(Number.isSafeInteger(labelWaitMs) && labelWaitMs >= 0 && labelWaitMs % gridMs === 0);
const prices = createChartForecastTracker(),
  structures = createTechnicalStructureTracker();
const pending = new Map(),
  distinct = new Set();
const metric = () => ({
  pairs: 0,
  observedPositive: 0,
  primaryCorrect: 0,
  flatCorrect: 0,
  primaryHits: 0,
  flatHits: 0,
});
const report = {
  panelId: manifest.datasetId,
  horizonMs,
  strideMs,
  labelWaitMs,
  snapshots: 0,
  opportunities: 0,
  pathIssues: 0,
  primaryIssues: 0,
  boundaryCalls: 0,
  distinctBoundaryIds: 0,
  censored: 0,
  scored: 0,
  primaryAbstentions: {},
  ambiguousRecovery: 0,
  unresolvedClosingGrid: 0,
  touch: metric(),
  touchFromOutside: metric(),
  closingBreak: metric(),
  censorReasons: {},
};
const increment = (counts, key, n = 1) => {
  counts[key] = (counts[key] ?? 0) + n;
};
const score = (entry, truth, forecast, flat) => {
  entry.pairs++;
  entry.observedPositive += Number(truth);
  entry.primaryCorrect += Number(forecast === truth);
  entry.flatCorrect += Number(flat === truth);
  entry.primaryHits += Number(forecast && truth);
  entry.flatHits += Number(flat && truth);
};
await visitMarketSnapshots(directory, manifest, (snapshot) => {
  report.snapshots++;
  const issue = prices.observe({ sourceId, snapshot });
  const observedPrices = prices.getObservedPrices();
  const structure = structures.observe(observedPrices);
  const waiting = pending.get(snapshot.decisionAt);
  if (waiting) {
    const { forecast, primary, flat } = waiting;
    for (const boundary of forecast.boundaries) {
      const realized = scoreObservedBoundaryEvents(forecast, boundary, snapshot, { horizonMs });
      if (realized.status !== 'scored') {
        distinctEvaluation?.resolve(forecast, boundary, realized, null, null);
        report.censored++;
        increment(report.censorReasons, realized.reason);
        continue;
      }
      const { events } = realized;
      const prediction = primary.boundaries
        .find((entry) => entry.boundaryId === boundary.id)
        ?.paths.find((p) => p.pathId === forecast.primaryPathId);
      const baseline = flat.boundaries.find((entry) => entry.boundaryId === boundary.id)?.paths[0];
      assert(prediction && baseline);
      distinctEvaluation?.resolve(forecast, boundary, realized, prediction, baseline);
      report.scored++;
      report.ambiguousRecovery += Number(events.excursion.recovery === 'ambiguous_intrabar_order');
      score(
        report.touch,
        events.touch,
        prediction.firstTouchMs !== null,
        baseline.firstTouchMs !== null,
      );
      if (forecast.anchor.price < boundary.lower || forecast.anchor.price > boundary.upper)
        score(
          report.touchFromOutside,
          events.touch,
          prediction.firstTouchMs !== null,
          baseline.firstTouchMs !== null,
        );
      if (events.closingBreak === null) report.unresolvedClosingGrid++;
      else
        score(
          report.closingBreak,
          events.closingBreak,
          prediction.closingBreakMs !== null,
          baseline.closingBreakMs !== null,
        );
    }
    pending.delete(snapshot.decisionAt);
  }
  if ((snapshot.decisionAt - manifest.configuration.startAt) % strideMs !== 0) return;
  report.opportunities++;
  const forecast = createPricePathForecast(issue, structure);
  if (forecast.status === 'available') report.pathIssues++;
  if (!forecast.primaryPathId || forecast.status !== 'available') {
    increment(report.primaryAbstentions, forecast.reason ?? 'no_primary_scenario');
    return;
  }
  const primary = evaluatePricePathEvents(forecast, { horizonMs });
  if (primary.status !== 'available') {
    increment(report.primaryAbstentions, primary.reason);
    return;
  }
  report.primaryIssues++;
  report.boundaryCalls += forecast.boundaries.length;
  for (const boundary of forecast.boundaries) {
    distinct.add(boundary.id);
    distinctEvaluation?.register(forecast, boundary);
  }
  const anchor = forecast.anchor.price;
  const flat = evaluatePricePathEvents(
    {
      ...forecast,
      paths: [
        {
          id: 'flat',
          points: [
            { elapsedMs: 0, price: anchor },
            { elapsedMs: horizonMs, price: anchor },
          ],
        },
      ],
    },
    { horizonMs },
  );
  pending.set(snapshot.decisionAt + horizonMs + labelWaitMs, { forecast, primary, flat });
});
for (const { forecast } of pending.values()) {
  for (const boundary of forecast.boundaries)
    distinctEvaluation?.resolve(
      forecast,
      boundary,
      { status: 'censored', reason: 'panel_ended_before_label_vintage' },
      null,
      null,
    );
  report.censored += forecast.boundaries.length;
  increment(report.censorReasons, 'panel_ended_before_label_vintage', forecast.boundaries.length);
}
assert.equal(report.boundaryCalls, report.scored + report.censored);
report.distinctBoundaryIds = distinct.size;
const distinctReport = distinctEvaluation?.finish();
if (distinctReport) assert.equal(distinctReport.pending, 0, 'Unresolved first opportunity');
console.log(
  JSON.stringify(
    distinctReport ? { ...report, firstPerBoundary: distinctReport } : report,
    null,
    2,
  ),
);
