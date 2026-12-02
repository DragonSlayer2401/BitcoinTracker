/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';

const minute = 60_000;
const start = Date.UTC(2026, 0, 1);
const buildPanel = (directory, startAt, priceChange = 1) => {
  const events = Array.from({ length: 19 * 60 + 1 }, (_, second) => {
    const eventAt = startAt + (second - 180) * 1000;
    return {
      kind: 'reference',
      sourceId: 'cf-brti',
      recordingId: 'test-index',
      instrument: 'BRTI',
      currency: 'USD',
      eventAt,
      receivedAt: eventAt,
      id: 'price-' + eventAt,
      provenance: 'synthetic-fixture',
      price: 1000 + (second <= 240 ? second : 240 + ((second - 240) * priceChange) / 10),
    };
  });
  buildMarketBenchmarkReport({
    directory,
    startAt,
    endAt: startAt + minute,
    asOf: startAt + 30 * minute,
    synthetic: true,
    sources: { events, sources: [], inventory: [], issues: [] },
    settlement: { rows: [] },
    implementation: { gitCommit: 'fixture' },
  });
};

const run = (...args) =>
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/research/directional-learning.mjs', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
const json = (directory, name) => JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
const lines = (directory, name) =>
  readFileSync(path.join(directory, name), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

it('freezes development before a later panel, preserves censored paths and prevents reuse of an output directory', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'directional-panels-'));
  const development = path.join(root, 'development');
  const holdout = path.join(root, 'later');
  const other = path.join(root, 'later-revised');
  const firstOutput = path.join(root, 'fit');
  const secondOutput = path.join(root, 'second-fit');
  try {
    buildPanel(development, start);
    buildPanel(holdout, start + 86400000);
    buildPanel(other, start + 86400000, -1);
    run(development, '--holdout', holdout, '--output', firstOutput);
    run(development, '--holdout', other, '--output', secondOutput);
    const first = json(firstOutput, 'report.json');
    const second = json(secondOutput, 'report.json');
    expect(first.datasetId).toBe(second.datasetId);
    expect(first.cohorts.map(({ training }) => training)).toEqual(
      second.cohorts.map(({ training }) => training),
    );
    expect(first.cohorts).toHaveLength(10);
    expect(first.cohorts[0].holdoutComparisons.variants.chartOnly).toEqual({
      reason: 'insufficient-separated-development-rows-or-dates',
      evaluation: null,
    });
    expect(first.cohorts[0].holdout.scheduled.rows).toBe(2);
    const holdoutFeatures = lines(firstOutput, 'holdout-features.jsonl');
    const holdoutLabels = lines(firstOutput, 'holdout-labels.jsonl');
    const timeframeCases = holdoutFeatures.flatMap(({ features }, index) =>
      features.eventOpportunities
        .filter(({ type }) => type === 'continuation' || type === 'reversal')
        .map((opportunity) => ({
          opportunity,
          horizonSeconds: features.horizonSeconds,
          label: holdoutLabels[index].events.find(
            (event) =>
              event.type === opportunity.type &&
              event.id === opportunity.id &&
              event.intervalSeconds === opportunity.intervalSeconds &&
              event.side === opportunity.side,
          ),
        })),
    );
    expect(timeframeCases.length).toBeGreaterThan(0);
    for (const { opportunity, horizonSeconds, label } of timeframeCases) {
      expect(label).toMatchObject({ status: 'censored', occurred: null });
      const evidence = first.cohorts.find((cohort) => cohort.horizonSeconds === horizonSeconds)
        .holdoutComparisons.events.byType[opportunity.type];
      expect(evidence.unobserved).toBe(
        timeframeCases.filter(
          (item) =>
            item.horizonSeconds === horizonSeconds && item.opportunity.type === opportunity.type,
        ).length,
      );
      expect(evidence.scored).toBe(0);
    }
    for (const [name, entry] of Object.entries(first.files)) {
      expect(entry.rows).toBe(20);
      expect(
        createHash('sha256')
          .update(readFileSync(path.join(firstOutput, name)))
          .digest('hex'),
      ).toBe(entry.sha256);
    }
    expect(
      first.cohorts.every(
        (cohort) => cohort.scheduled === 2 && cohort.labeled === 2 && cohort.artifact === null,
      ),
    ).toBe(true);
    expect(first.holdoutDatasetId).not.toBe(second.holdoutDatasetId);
    expect(first.files['holdout-labels.jsonl'].sha256).not.toBe(
      second.files['holdout-labels.jsonl'].sha256,
    );
    expect(first.files['holdout-forecasts.jsonl']).toEqual(second.files['holdout-forecasts.jsonl']);
    expect(first.files['holdout-comparisons.jsonl']).toEqual(
      second.files['holdout-comparisons.jsonl'],
    );
    const [comparison] = lines(firstOutput, 'holdout-comparisons.jsonl');
    expect(comparison).toMatchObject({
      decisionAt: start + 86400000,
      horizonSeconds: 15,
      zeroDisplacement: 0,
      variants: { chartOnly: null, combined: null },
      boosting: null,
    });
    expect(
      lines(firstOutput, 'holdout-labels.jsonl').every(
        (label) => label.path.reason === 'unverified_path_vintage',
      ),
    ).toBe(true);
    expect(
      lines(firstOutput, 'holdout-forecasts.jsonl').every(
        (forecast) => forecast.probabilities === null,
      ),
    ).toBe(true);
    expect(() => run(development, '--holdout', development)).toThrow(/chronological/);
    expect(() => run(development, '--output', firstOutput)).toThrow(/EEXIST/);
    appendFileSync(path.join(holdout, 'movement-labels.jsonl'), '\n');
    const retry = path.join(root, 'retry');
    expect(() => run(development, '--holdout', holdout, '--output', retry)).toThrow(
      /size mismatch/,
    );
    expect(existsSync(retry)).toBe(false);
    run(development, '--holdout', other, '--output', retry);
    expect(json(retry, 'report.json')).toEqual(second);
    expect(json(firstOutput, 'report.json')).toEqual(first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
