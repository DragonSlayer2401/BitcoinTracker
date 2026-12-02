/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';

const minute = 60_000;
const buildGrid = (directory, startAt, durationMinutes) => {
  const events = Array.from({ length: durationMinutes + 18 }, (_, i) => {
    const eventAt = startAt + (i - 3) * minute;
    return {
      kind: 'reference',
      sourceId: 'cf-brti',
      instrument: 'BRTI',
      currency: 'USD',
      recordingId: 'test-index',
      id: 'p-' + eventAt,
      provenance: 'synthetic-fixture',
      eventAt,
      receivedAt: eventAt,
      price: 1000 + i,
    };
  });
  buildMarketBenchmarkReport({
    directory,
    startAt,
    endAt: startAt + (durationMinutes - 1) * minute,
    asOf: startAt + (durationMinutes + 30) * minute,
    synthetic: true,
    sources: { events, sources: [], inventory: [], issues: [] },
    settlement: { rows: [] },
    implementation: { gitCommit: 'fixture' },
  });
};
const run = (...args) =>
  execFileSync(process.execPath, ['--import', 'tsx', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const audit = (directory, digest) =>
  JSON.parse(
    run(
      '--input-type=module',
      '-e',
      `import { readPhase8DirectionalEvidence } from './scripts/research/phase8DirectionalEvidence.mjs';
   const [directory, expectedReportSha256] = process.argv.slice(1);
   console.log(JSON.stringify(await readPhase8DirectionalEvidence({ directory, expectedReportSha256 })))`,
      directory,
      digest,
    ),
  );

it('replays the guarded grid and verifies the published scores without reopening an external label or training on old tests', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'phase-eight-direction-'));
  try {
    const development = path.join(root, 'dev'),
      holdout = path.join(root, 'holdout');
    const phase5 = path.join(root, 'phase5'),
      review = path.join(root, 'review');
    const startAt = Date.UTC(2026, 0, 1);
    buildGrid(development, startAt, 60);
    buildGrid(holdout, startAt + 86400000, 2);
    run(
      'scripts/research/directional-learning.mjs',
      development,
      '--holdout',
      holdout,
      '--output',
      phase5,
    );
    mkdirSync(review);
    for (const name of ['report.json', 'development-features.jsonl', 'development-labels.jsonl'])
      copyFileSync(path.join(phase5, name), path.join(review, name));
    const digest = createHash('sha256')
      .update(readFileSync(path.join(review, 'report.json')))
      .digest('hex');
    const report = audit(review, digest);
    expect(report).toMatchObject({
      provenance: 'synthetic-fixture',
      newOutcomeRowsOpened: 0,
      newFits: 0,
      newlyScoredDecisions: 0,
    });
    expect(report.cohorts).toHaveLength(10);
    const primary = report.cohorts.find(({ horizonSeconds }) => horizonSeconds === 180);
    expect(primary).toMatchObject({
      artifactId: null,
      historicalSplit: {
        development: { rows: 0 },
        calibration: { rows: 0 },
        test: { rows: 15 },
        purged: 45,
      },
      inputCoverageBeforeHistoricalTest: {
        scheduled: { rows: 45 },
        frozenBaselines: { zeroChange: 45, momentum: 45, both: 45 },
        variantInputOpportunities: { pressureOnly: 0 },
      },
      previouslyScoredHoldout: {
        baselinePair: { rows: 2, zeroChange: { displacementMaeUsd: 3 } },
        paired: { rows: 0 },
        candidate: { scored: 0, displacementMaeUsd: null },
      },
    });
    expect(
      primary.validationAttempts.map(({ role, scheduledValidationRows, validationRows }) => [
        role,
        scheduledValidationRows,
        validationRows,
      ]),
    ).toEqual([
      ['development', 15, 0],
      ['calibration', 15, 0],
    ]);
    expect(Object.keys(primary.archivedVariants)).toHaveLength(12);
    for (const baseline of ['zeroChange', 'momentum'])
      expect(primary.primaryValidationComparisons[baseline]).toMatchObject({
        reason: 'no-retained-validation-rows',
        scheduledUnitsSupplied: 30,
        pairedUnits: 0,
        allPairedGain: null,
        primary: { interval: null },
        sensitivity: { interval: null },
        passesLossGates: null,
      });
    for (const variant of Object.values(primary.archivedVariants))
      expect(variant).toMatchObject({
        fitDataId: null,
        historicalTestScheduled: 15,
        historicalTestIssued: 0,
        historicalTestPaired: 0,
        reason: 'insufficient-separated-development-rows-or-dates',
      });
    expect(() => audit(review, 'f'.repeat(64))).toThrow(/report digest mismatch/);
    appendFileSync(path.join(review, 'development-labels.jsonl'), '\n');
    expect(() => audit(review, digest)).toThrow(/label digest mismatch/);
    appendFileSync(path.join(review, 'development-features.jsonl'), '\n');
    expect(() => audit(review, digest)).toThrow(/feature digest mismatch/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
