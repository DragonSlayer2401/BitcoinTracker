/** @jest-environment node */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';

const minute = 60_000;
const decisionAt = Date.UTC(2026, 10, 1, 12);
const reference = (offsetMs, price, delayMs = 0) => ({
  kind: 'reference',
  sourceId: 'cf-brti',
  recordingId: 'fixture-feed',
  instrument: 'BRTI',
  currency: 'USD',
  eventAt: decisionAt + offsetMs,
  receivedAt: decisionAt + offsetMs + delayMs,
  availableAt: decisionAt + offsetMs + delayMs,
  id: `price-${offsetMs}-${delayMs}`,
  provenance: 'synthetic-fixture',
  price,
});

const report = (events, options) =>
  buildMarketBenchmarkReport({
    sources: { events, inventory: [], sources: [], issues: [] },
    settlement: { rows: [], byCheckpoint: [] },
    synthetic: true,
    startAt: decisionAt,
    endAt: decisionAt,
    asOf: decisionAt + 30 * minute,
    implementation: { gitCommit: 'fixture' },
    ...options,
  });

it('freezes a BRTI grid without contracts and pairs forecasts only with exact, mature same-market prices', () => {
  const history = [reference(-3 * minute - 1000, 100), reference(-1000, 101, 200)];
  const before = report(history);
  const after = report([
    ...history,
    reference(15_000, 102, 300),
    reference(30_000, 103, 10 * minute + 1),
  ]);
  expect(after.manifest.files['market-snapshots.jsonl']).toEqual(
    before.manifest.files['market-snapshots.jsonl'],
  );
  expect(after.manifest.files['movement-calls.jsonl']).toEqual(
    before.manifest.files['movement-calls.jsonl'],
  );
  expect(after.manifest.files['movement-labels.jsonl']).not.toEqual(
    before.manifest.files['movement-labels.jsonl'],
  );
  expect(after.quality.movement[0]).toMatchObject({
    horizonSeconds: 15,
    scheduled: 1,
    anchors: 1,
    warm: 1,
    endpoints: 1,
    paired: {
      rows: 1,
      zeroChange: { displacementMaeUsd: 1, directionAccuracy: 0 },
      momentum: { directionAccuracy: 1 },
    },
  });
  expect(after.quality.movement[0].momentum.displacementMaeUsd).toBeCloseTo(
    1 - 101 * Math.expm1(Math.log(101 / 100) / 12),
    10,
  );
  expect(after.quality.movement[1]).toMatchObject({
    endpoints: 0,
    warm: 1,
    paired: { rows: 0 },
    momentum: { displacementMaeUsd: null },
  });
  expect(
    report([...history, reference(15_000, 101)], { asOf: decisionAt + 15_001 }).quality.movement[0],
  ).toMatchObject({
    endpoints: 0,
    reasons: { 'label-vintage-open': 1 },
  });
});

it('retains missing warmup and anchors in the denominator and writes identical verified bytes', () => {
  const events = [reference(-1000, 100), reference(15_000, 100)];
  const root = mkdtempSync(path.join(tmpdir(), 'market-benchmark-test-'));
  const directory = path.join(root, 'dataset');
  try {
    const saved = report(events, { directory, endAt: decisionAt + minute });
    expect(saved.manifest).toEqual(
      report([...events].reverse(), { endAt: decisionAt + minute }).manifest,
    );
    expect(saved.quality.movement[0]).toMatchObject({
      scheduled: 2,
      anchors: 1,
      warm: 0,
      zeroChange: { issued: 1, scored: 1, displacementMaeUsd: 0 },
      actualDirections: { unchanged: 1 },
      momentum: { issued: 0 },
      paired: { rows: 0 },
    });
    for (const [name, entry] of Object.entries(saved.manifest.files)) {
      const bytes = readFileSync(path.join(directory, name));
      expect(entry).toEqual({
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    expect(() => report(events, { directory })).toThrow();
    expect(() => report(events, { startAt: decisionAt + 1 })).toThrow(/UTC minute/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
