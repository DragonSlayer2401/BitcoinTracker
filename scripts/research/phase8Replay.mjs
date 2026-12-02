// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createPresentationDirection } from '../../src/features/Forecasting/features/LiveEstimates/utils/presentationDirection.utils.js';
import { readMarketManifest, visitMarketSnapshots } from './frozenMarketPanel.mjs';

export const replayPanels = Object.freeze({
  'v2-phase6-sep17-foundation': '2e6f2037dc9239855bc4822fd317fb95de3adb589ab9e79e1c792e99afc994d4',
  'v2-phase1-empty': '24a2372697e6b217da0a0700b7357a16dc8343549cf2bcec898cc456c479db76',
});

const runPass = async (directory, manifest) => {
  const tracker = createPresentationDirection();
  const digest = createHash('sha256');
  const durations = [];
  const statuses = {};
  let versions;
  await visitMarketSnapshots(directory, manifest, (snapshot) => {
    const start = performance.now();
    const projection = tracker.observe(snapshot);
    durations.push(performance.now() - start);
    versions = projection.versions;
    for (const { status } of projection.horizons) statuses[status] = (statuses[status] ?? 0) + 1;
    digest.update(JSON.stringify([snapshot.decisionAt, projection])).update('\n');
  });
  return { versions, statuses, durations, digest: digest.digest('hex') };
};

// First pass warms this process. A new tracker then rebuilds the complete ordered prefix.
// The timed region runs the ten-horizon production projection, including feature generation.
export const benchmarkPhase8Replay = async (root) => {
  const panels = [];
  for (const [name, datasetId] of Object.entries(replayPanels)) {
    const directory = path.join(root, name);
    const manifest = await readMarketManifest(directory);
    assert.equal(manifest.datasetId, datasetId, 'Unrecognized operational replay panel');
    const first = await runPass(directory, manifest);
    const repeat = await runPass(directory, manifest);
    assert.equal(repeat.digest, first.digest, 'Directional projection changed on replay');
    const sorted = repeat.durations.sort((a, b) => a - b);
    const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
    panels.push({
      name,
      datasetId,
      versions: repeat.versions,
      snapshots: sorted.length,
      statuses: repeat.statuses,
      projectionSha256: repeat.digest,
      milliseconds: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) },
    });
  }
  return {
    schemaVersion: 'phase8-projection-benchmark-v1',
    measured: 'in-process-market-snapshot-to-ten-directional-horizon-projections',
    host: { platform: process.platform, architecture: process.arch, cpu: cpus()[0]?.model ?? null },
    passesPerPanel: 2,
    timedPass: 2,
    percentileMethod: 'nearest-rank',
    excludes: [
      'capture',
      'snapshot-construction',
      'live-transport',
      'settlement',
      'storage',
      'fitted-model-inference',
    ],
    panels,
  };
};
