import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createTechnicalConfirmationTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/confirmation.utils.js';
import {
  absorptionEvaluationPolicy,
  evaluateAbsorptionResponses,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/absorptionEvaluation.utils.js';
import { verifyMarketPanel } from './verify-market-panel.mjs';

const { positionals } = parseArgs({ allowPositionals: true });
if (positionals.length !== 1) throw new Error('Pass one frozen Phase 1 export directory.');
const directory = positionals[0];
const decisions = [];
const indicatorCoverage = {};
const pressureCoverage = {};
const divergenceUpdates = {};
const observedDivergences = new Set();
const histogramExhaustion = {};
const hypothesisCounts = {};
const formationIds = new Set();
let decisionsWithHypotheses = 0;
const increment = (counts, name) => {
  counts[name] = (counts[name] ?? 0) + 1;
};
const panel = await verifyMarketPanel(
  directory,
  () => createTechnicalConfirmationTracker().observe,
  (issued, { snapshotId, indexSource }) => {
    decisionsWithHypotheses += Number(issued.hypotheses.length > 0);
    for (const hypothesis of issued.hypotheses) {
      increment((hypothesisCounts[hypothesis.kind] ??= {}), hypothesis.status);
      if (hypothesis.kind === 'formation') formationIds.add(hypothesis.id);
    }
    for (const frame of issued.indicators) {
      const counts = (indicatorCoverage[frame.intervalSeconds] ??= {});
      for (const [name, feature] of Object.entries(frame.features)) {
        increment((counts[name] ??= {}), feature.value === null ? feature.reason : 'observed');
      }
      const momentum = (histogramExhaustion[frame.intervalSeconds] ??= {});
      increment(momentum, frame.momentum.histogramExhaustion ?? 'unavailable');
      for (const event of frame.divergences) {
        increment(divergenceUpdates, event.type + '-' + event.direction);
        observedDivergences.add(
          JSON.stringify([frame.intervalSeconds, event.previousPivotId, event.pivotId]),
        );
      }
    }
    const windows = {};
    for (const venueId of absorptionEvaluationPolicy.venueIds) {
      const venue = issued.pressure.venues[venueId];
      windows[venueId] = venue.windows[absorptionEvaluationPolicy.observationSeconds];
      const venueCounts = (pressureCoverage[venueId] ??= {});
      for (const [seconds, window] of Object.entries(venue.windows)) {
        const counts = (venueCounts[seconds] ??= {});
        for (const name of [
          'flow',
          'response',
          'absorption',
          'largeTrades',
          'depth',
          'openInterest',
          'liquidations',
        ]) {
          const metric = window[name];
          increment((counts[name] ??= {}), metric.available ? metric.quality : metric.reason);
        }
      }
    }
    decisions.push({ decisionAt: issued.decisionAt, snapshotId, indexSource, windows });
  },
  { allMarketSources: true },
);

// Read endpoint labels only after archive, isolated-prefix and extended-history decisions match.
const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
const { datasetId, ...identity } = manifest;
assert.equal(createHash('sha256').update(JSON.stringify(identity)).digest('hex'), panel.datasetId);
assert.equal(datasetId, panel.datasetId);
const { asOf, direction, provenance } = manifest.configuration;
assert.equal(direction.sourceId, absorptionEvaluationPolicy.targetSourceId);
assert.equal(direction.instrument, 'BRTI');
assert.equal(direction.currency, 'USD');
assert.equal(direction.labelWaitMs, absorptionEvaluationPolicy.labelWaitMs);
assert.ok(direction.horizons.includes(absorptionEvaluationPolicy.horizonSeconds));
const bytes = await readFile(path.join(directory, 'movement-labels.jsonl'));
const expected = manifest.files['movement-labels.jsonl'];
assert.equal(bytes.length, expected.bytes);
assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
const labels = bytes
  .toString('utf8')
  .trimEnd()
  .split('\n')
  .map((line) => JSON.parse(line));
const absorption = evaluateAbsorptionResponses({ decisions, labels, asOf, provenance });
console.log(
  JSON.stringify(
    {
      ...panel,
      decisionsWithHypotheses,
      distinctFormationIds: formationIds.size,
      hypothesisCounts,
      indicatorCoverage,
      divergenceUpdates,
      distinctDivergencePivotPairs: observedDivergences.size,
      histogramExhaustion,
      pressureCoverage,
      absorption,
    },
    null,
    2,
  ),
);
