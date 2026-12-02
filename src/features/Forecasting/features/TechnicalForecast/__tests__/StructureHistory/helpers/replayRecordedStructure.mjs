import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  readMarketManifest,
  visitMarketSnapshots,
} from '../../../../../../../../scripts/research/frozenMarketPanel.mjs';
import { createChartForecastTracker } from '../../../utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../../utils/technicalStructure.utils.js';

const directory = process.argv[2];
const manifest = await readMarketManifest(directory);
assert.equal(manifest.configuration.provenance, 'original-recording');
const sourceId = manifest.configuration.direction.sourceId;
const prices = createChartForecastTracker();
const continuous = createTechnicalStructureTracker();
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
let resumed;
let comparedCutoffs = 0;
let observedRanges = 0;
let zoneSnapshots = 0;
let formationSnapshots = 0;
let checkpointBytes = 0;
const elapsed = [];
await visitMarketSnapshots(directory, manifest, (snapshot) => {
  prices.observe({ sourceId, snapshot });
  const admitted = prices.getObservedPrices();
  const start = performance.now();
  const evidence = continuous.observe(admitted);
  elapsed.push(performance.now() - start);
  if (!evidence) return;
  for (const frame of evidence.timeframes) {
    observedRanges += Number(Boolean(frame.levels.observedRange));
    zoneSnapshots += frame.levels.zones.length;
    formationSnapshots += frame.formations.length;
  }
  if (resumed) {
    const recovered = resumed.observe(admitted);
    assert.equal(
      digest(recovered),
      digest(evidence),
      'Restored structure diverged at ' + snapshot.decisionAt,
    );
    comparedCutoffs++;
  }
  const saved = JSON.stringify(continuous.checkpoint(sourceId, evidence.provenance));
  checkpointBytes = Math.max(checkpointBytes, Buffer.byteLength(saved));
  resumed = createTechnicalStructureTracker([JSON.parse(saved)]);
  assert.equal(digest(resumed.observe(admitted)), digest(evidence), 'Same-cutoff restore diverged');
});
assert(comparedCutoffs && observedRanges);
elapsed.sort((left, right) => left - right);
console.log(
  JSON.stringify({
    datasetId: manifest.datasetId,
    cutoffs: elapsed.length,
    comparedCutoffs,
    observedRanges,
    zoneSnapshots,
    formationSnapshots,
    checkpointBytes,
    medianStructureMs: elapsed[Math.floor(elapsed.length / 2)],
    maxStructureMs: elapsed.at(-1),
  }),
);
