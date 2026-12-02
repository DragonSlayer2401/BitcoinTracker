import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { auditHistoricalDirectionalCohort } from '../../src/features/ForecastResearch/features/Backtesting/utils/historicalDirection.utils.js';
import { directionalSplitPolicy } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalFolds.utils.js';
import { directionalBenchmarkPolicy } from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import {
  directionalFeatureVersion,
  directionalLabelVersion,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { sha256 } from './frozenMarketPanel.mjs';

const { horizons, gridMs, labelWaitMs } = directionalBenchmarkPolicy;

// Report hashes come from the caller's frozen protocol. The only raw inputs
// decoded by this historical diagnostic are the as-issued development features.
// The report supplies the already published metrics, including legacy holdouts.
export const readPhase8DirectionalEvidence = async ({ directory, expectedReportSha256 }) => {
  assert.match(
    expectedReportSha256,
    /^[a-f0-9]{64}$/,
    'A pinned Phase 5 report SHA-256 is required',
  );
  const bytes = await readFile(path.join(directory, 'report.json'));
  assert.equal(sha256(bytes), expectedReportSha256, 'Phase 5 report digest mismatch');
  const report = JSON.parse(bytes.toString('utf8'));
  assert.equal(report.schemaVersion, 'directional-learning-report-v1');
  assert.equal(report.featureVersion, directionalFeatureVersion);
  assert.equal(report.labelVersion, directionalLabelVersion);
  assert.deepEqual(
    report.cohorts.map(({ horizonSeconds }) => horizonSeconds),
    horizons,
  );
  assert.equal(
    report.panels.length,
    1,
    'Historical coverage requires a single frozen development grid',
  );

  const name = 'development-features.jsonl';
  const featureBytes = await readFile(path.join(directory, name));
  assert.equal(
    sha256(featureBytes),
    report.files[name].sha256,
    'Development feature digest mismatch',
  );
  const lines = featureBytes.toString('utf8').trimEnd().split('\n');
  assert.equal(lines.length, report.files[name].rows, 'Development feature row count mismatch');
  assert.equal(lines.length % horizons.length, 0, 'Incomplete directional horizon grid');
  const cohorts = horizons.map(() => []);
  /** @type {number | null} */
  let decisionAt = null;
  /** @type {string | null} */
  let snapshotId = null;
  for (const [index, line] of lines.entries()) {
    const { features, momentumDisplacement, zeroDisplacement } = JSON.parse(line);
    const offset = index % horizons.length;
    if (!offset) {
      if (decisionAt !== null)
        assert.equal(features.decisionAt, decisionAt + gridMs, 'Nonconsecutive development grid');
      decisionAt = features.decisionAt;
      snapshotId = features.snapshotId;
      assert.ok(
        Number.isSafeInteger(decisionAt) && decisionAt > 0 && decisionAt % gridMs === 0,
        'Invalid grid minute',
      );
    }
    assert.equal(
      features.horizonSeconds,
      horizons[offset],
      'Incomplete or reordered directional horizon grid',
    );
    assert.equal(features.decisionAt, decisionAt);
    assert.equal(features.snapshotId, snapshotId);
    assert.equal(features.featureVersion, report.featureVersion);
    assert.equal(features.provenance, report.provenance);
    for (const key of ['sourceId', 'instrument', 'currency'])
      assert.equal(features[key], directionalBenchmarkPolicy[key]);
    assert.ok(
      zeroDisplacement === null || zeroDisplacement === 0,
      'Invalid frozen zero-change forecast',
    );
    assert.ok(
      momentumDisplacement === null || Number.isFinite(momentumDisplacement),
      'Invalid frozen momentum',
    );
    cohorts[offset].push({
      ...features,
      zeroDisplacement,
      momentumDisplacement,
      // brti-directional-labels-v1 has this fixed publication/revision deadline.
      labelAvailableAt: features.decisionAt + features.horizonSeconds * 1000 + labelWaitMs,
    });
  }
  // The verified Phase 5 report binds its label file. Hash its bytes solely for
  // input integrity; do not decode historical test or purged outcomes.
  const labelDigest = createHash('sha256');
  for await (const chunk of createReadStream(path.join(directory, 'development-labels.jsonl')))
    labelDigest.update(chunk);
  assert.equal(
    labelDigest.digest('hex'),
    report.files['development-labels.jsonl'].sha256,
    'Development label digest mismatch',
  );
  assert.equal(report.files['development-labels.jsonl'].rows, lines.length);
  const results = cohorts.map((rows, index) => {
    const archived = report.cohorts[index];
    assert.equal(rows.length, archived.scheduled);
    assert.deepEqual(
      archived.training.policy,
      directionalSplitPolicy,
      'Phase 5 split policy mismatch',
    );
    const result = auditHistoricalDirectionalCohort(rows, archived);
    assert.deepEqual(
      result.historicalSplit,
      archived.training.split,
      'Replayed Phase 5 split differs from archive',
    );
    return result;
  });
  return {
    schemaVersion: 'phase8-historical-direction-v1',
    reportSha256: expectedReportSha256,
    datasetId: report.datasetId,
    provenance: report.provenance,
    featureVersion: report.featureVersion,
    labelVersion: report.labelVersion,
    modelVersion: report.modelVersion,
    calibrationVersion: report.calibrationVersion,
    implementation: report.implementation,
    marketPanelId: report.panels[0],
    previousHoldoutPanelId: report.holdoutDatasetId,
    newOutcomeRowsOpened: 0,
    newFits: 0,
    newlyScoredDecisions: 0,
    cohorts: results,
  };
};
