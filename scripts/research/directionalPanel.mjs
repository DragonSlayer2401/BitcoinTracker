// @ts-check
import assert from 'node:assert/strict';
import { existsSync, lstatSync } from 'node:fs';
import { createMarketReplay } from '../../src/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import {
  directionalBenchmarkPolicy,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import {
  freezeDirectionalDecision,
  labelDirectionalDecision,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalLabels.utils.js';
import { createDirectionalFeatureTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { readSnapshotArchive } from '../../src/services/research/marketFoundation/snapshotArchive.service.js';
import { createMarketInventory } from '../../src/services/research/marketFoundation/marketInventory.service.js';
import { readPanelFile, visitMarketSnapshots } from './frozenMarketPanel.mjs';

const { horizons } = directionalBenchmarkPolicy;

const stampArchive = (filename) => {
  const stat = lstatSync(filename, { bigint: true });
  if (
    !stat.isFile() ||
    ['-wal', '-shm', '-journal'].some((suffix) => existsSync(filename + suffix))
  )
    throw new Error('Path labels require a stable offline SQLite file without journal sidecars.');
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs].join('/');
};

// Snapshot exports retain selected prices. A discarded conflicting receipt can invalidate a
// slot at label maturity, so only the original, digest-matched source can certify a path.
const readLabelReplay = async (filename, directory, manifest) => {
  if (!filename) return {};
  const { sources } = JSON.parse(await readPanelFile(directory, manifest, 'quality.json'));
  const [source] = sources;
  const { startAt, endAt, asOf, provenance } = manifest.configuration;
  if (
    sources.length !== 1 ||
    source.sourceId !== 'sqlite-selected' ||
    source.status !== 'verified' ||
    source.provenance !== provenance ||
    source.sourceKind !== 'sqlite-input-snapshots'
  )
    throw new Error(
      'Path replay requires the sole verified SQLite source identified in the panel.',
    );
  const stamp = stampArchive(filename);
  const replayThroughAt = Math.min(
    asOf,
    endAt + Math.max(...horizons) * 1000 + directionalBenchmarkPolicy.labelWaitMs,
  );
  const archive = readSnapshotArchive({
    database: null,
    databasePath: filename,
    origin: source.sourceId,
    inventory: createMarketInventory(),
    asOf,
    maxSequence: source.maxSequence,
    marketStartAt: startAt,
    marketEndAt: replayThroughAt,
    synthetic: provenance === 'synthetic-fixture',
  });
  assert.equal(stampArchive(filename), stamp, 'Label archive changed during the read');
  assert.deepEqual(archive.source, source, 'Label source differs from the pinned panel vintage');
  return {
    replay: createMarketReplay({ observations: archive.events, provenance }),
    replayThroughAt,
  };
};

const key = (row) => row.decisionAt + '/' + row.horizonSeconds;
const readScheduledRows = async (directory, manifest, name) => {
  const bytes = await readPanelFile(directory, manifest, name);
  const records = new Map();
  for (const line of bytes.trimEnd().split('\n')) {
    const row = JSON.parse(line);
    if (records.has(key(row))) throw new Error('Duplicate scheduled row in ' + name);
    records.set(key(row), row);
  }
  return records;
};

/** Project the whole market grid first. Open the label files after all issue-time inputs are frozen. */
export const visitDirectionalExamples = async (
  { directory, manifest, labelDatabase },
  onExample,
) => {
  const config = manifest.configuration;
  validateMarketGrid(config);
  assert.deepEqual(
    config.direction,
    directionalBenchmarkPolicy,
    'Unknown movement baseline policy',
  );
  const tracker = createDirectionalFeatureTracker();
  const decisions = [];
  const projections = [];
  await visitMarketSnapshots(directory, manifest, (snapshot, snapshotId) => {
    const { confirmation, forHorizon } = tracker.observe(snapshot, snapshotId);
    const decision = freezeDirectionalDecision({ snapshot, confirmation, snapshotId });
    decisions.push(decision);
    for (const horizon of horizons) projections.push(forHorizon(horizon));
  });
  const calls = await readScheduledRows(directory, manifest, 'movement-calls.jsonl');
  const labels = await readScheduledRows(directory, manifest, 'movement-labels.jsonl');
  assert.equal(calls.size, projections.length);
  assert.equal(labels.size, projections.length);
  const pathSource = await readLabelReplay(labelDatabase, directory, manifest);
  for (const [index, decision] of decisions.entries()) {
    const futureDecisions = decisions.slice(
      index + 1,
      index + 1 + Math.ceil(Math.max(...horizons) / 60),
    );
    for (const [offset, horizonSeconds] of horizons.entries()) {
      const features = projections[index * horizons.length + offset];
      const call = calls.get(key(features));
      const archivedEndpoint = labels.get(key(features));
      assert.equal(
        call?.snapshotId,
        decision.snapshotId,
        'Momentum baseline belongs to another decision',
      );
      assert.equal(
        archivedEndpoint?.snapshotId,
        decision.snapshotId,
        'Endpoint belongs to another decision',
      );
      for (const field of [
        'id',
        'recordingId',
        'eventAt',
        'receivedAt',
        'availableAt',
        'provenance',
      ])
        assert.equal(
          call.anchor?.[field] ?? null,
          decision.anchor?.[field] ?? null,
          'Baseline anchor mismatch: ' + field,
        );
      assert.equal(
        call.anchor?.price == null ? null : Number(call.anchor.price),
        decision.anchor?.price == null ? null : Number(decision.anchor.price),
      );
      const label = labelDirectionalDecision({
        decision,
        horizonSeconds,
        asOf: config.asOf,
        archivedEndpoint,
        futureDecisions,
        ...pathSource,
      });
      await onExample({
        features,
        label,
        zeroDisplacement: call.predictions.zeroChange?.displacement ?? null,
        momentumDisplacement: call.predictions.momentum?.displacement ?? null,
      });
    }
  }
};
