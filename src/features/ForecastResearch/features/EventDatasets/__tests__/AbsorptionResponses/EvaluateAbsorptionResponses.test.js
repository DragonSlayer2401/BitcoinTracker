/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';
import { benchmarkMarketDecision } from '../../utils/directionalBenchmarks.utils';
import { evaluateAbsorptionResponses } from '../../utils/absorptionEvaluation.utils';

const minute = 60_000;
const startAt = Date.UTC(2026, 0, 1, 12);
const provenance = 'synthetic-fixture';
const spotId = 'coinbase-btc-usd';
const futuresId = 'bybit-btcusdt';
const observations = [100, 110, 105, 105, 108, 108].map((price, index) => {
  const eventAt = startAt + index * minute;
  return {
    kind: 'reference',
    sourceId: 'cf-brti',
    recordingId: 'test-index',
    instrument: 'BRTI',
    currency: 'USD',
    eventAt,
    receivedAt: eventAt,
    id: 'index-' + index,
    provenance,
    price,
  };
});

const unavailable = { absorption: { available: false, reason: 'unverified_flow' } };

it('replays recorded selling with a stable venue price and changes only the offline score when a future index price changes', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'absorption-panel-'));
  const trades = [-32, -28, -20, -12, -4, -1].map((seconds, index) => ({
    kind: 'trade',
    sourceId: futuresId,
    recordingId: 'test-perpetual',
    receiptKind: 'per-message',
    instrument: 'BTCUSDT',
    currency: 'USDT',
    tradeId: String(index + 1),
    id: 'trade-' + index,
    eventAt: startAt + seconds * 1000,
    receivedAt: startAt + seconds * 1000 + 5,
    provenance,
    price: 101,
    size: 2,
    side: 'sell',
  }));
  const replay = (name, endpointPrice) => {
    const directory = path.join(root, name);
    buildMarketBenchmarkReport({
      directory,
      startAt,
      endAt: startAt,
      asOf: startAt + 30 * minute,
      synthetic: true,
      sources: {
        events: [observations[0], ...trades, { ...observations[1], price: endpointPrice }],
        sources: [],
        inventory: [],
        issues: [],
      },
      settlement: { rows: [] },
      implementation: { gitCommit: 'fixture' },
    });
    const output = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/research/verify-technical-confirmation.mjs', directory],
      { encoding: 'utf8' },
    );
    return JSON.parse(output);
  };
  try {
    const higher = replay('higher', 102);
    const lower = replay('lower', 98);
    expect(higher.sha256).toEqual(lower.sha256);
    expect(higher.absorption.venues[futuresId].byFlowQuality.observed.candidates).toMatchObject({
      bullish: 1,
      withDirection: 1,
      againstDirection: 0,
    });
    expect(lower.absorption.venues[futuresId].byFlowQuality.observed.candidates).toMatchObject({
      bullish: 1,
      withDirection: 0,
      againstDirection: 1,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const buildPanel = () => {
  const replay = createMarketReplay({ observations, provenance });
  const asOf = startAt + 30 * minute;
  const decisions = [];
  const labels = [];
  for (const [index, direction] of [
    'bullish',
    'bearish',
    'bullish',
    'bearish',
    null,
    'bullish',
  ].entries()) {
    const decisionAt = startAt + index * minute;
    const snapshot = replay.asOf(decisionAt);
    const snapshotId = 'frozen-' + index;
    const windows = {
      [spotId]: {
        flow: { available: true, quality: 'verified' },
        absorption: { available: true, candidate: direction !== null, direction },
      },
      [futuresId]: unavailable,
    };
    decisions.push({ decisionAt, snapshotId, indexSource: snapshot.sources['cf-brti'], windows });
    for (const row of benchmarkMarketDecision({ replay, snapshot, snapshotId, asOf })) {
      labels.push({ decisionAt, snapshotId, horizonSeconds: row.horizonSeconds, ...row.label });
    }
  }
  return { decisions, labels, asOf, provenance };
};

it('joins eligible venue absorption with later index movement, retaining adverse, flat, noncandidate and unlabeled observations', () => {
  const panel = buildPanel();
  const result = evaluateAbsorptionResponses(panel);
  expect(result.labelCoverage).toEqual({
    scheduled: 6,
    scoredEndpoints: 5,
    unavailable: { 'exact-endpoint-unavailable': 1 },
  });
  const cohort = result.venues[spotId].byFlowQuality.verified;
  expect(cohort.candidates).toEqual({
    bullish: 3,
    bearish: 2,
    unlabeled: 1,
    withDirection: 2,
    againstDirection: 1,
    unchanged: 1,
  });
  expect(cohort.meanCandidateSignedLogReturnBps).toBeCloseTo(
    ((Math.log(110 / 100) - Math.log(105 / 110) - Math.log(108 / 105)) * 10_000) / 4,
  );
  expect(cohort.otherMeasuredWindows).toEqual({
    observed: 1,
    unlabeled: 0,
    up: 0,
    down: 0,
    unchanged: 1,
  });
  expect(result.venues[futuresId]).toEqual({
    scheduled: 6,
    issuedCandidates: 0,
    scoredCandidates: 0,
    unavailable: { unverified_flow: 6 },
    byFlowQuality: {},
  });
  expect(evaluateAbsorptionResponses({ ...panel, labels: panel.labels.toReversed() })).toEqual(
    result,
  );
});

it('keeps label vintages open until maturity and rejects a foreign snapshot or late endpoint', () => {
  const panel = buildPanel();
  const label = panel.labels.find((row) => row.horizonSeconds === 60);
  const before = evaluateAbsorptionResponses({ ...panel, asOf: label.revisionCutoff - 1 });
  expect(before.labelCoverage).toEqual({
    scheduled: 6,
    scoredEndpoints: 0,
    unavailable: { label_vintage_open: 6 },
  });
  expect(before.venues[spotId].byFlowQuality.verified.meanCandidateSignedLogReturnBps).toBeNull();
  expect(() => evaluateAbsorptionResponses({ ...panel, labels: [...panel.labels, label] })).toThrow(
    /Duplicate/,
  );
  const withLabel = (replacement) => panel.labels.map((row) => (row === label ? replacement : row));
  expect(() =>
    evaluateAbsorptionResponses({
      ...panel,
      labels: withLabel({ ...label, snapshotId: 'different' }),
    }),
  ).toThrow(/frozen decision/);
  expect(() =>
    evaluateAbsorptionResponses({
      ...panel,
      labels: withLabel({
        ...label,
        endpoint: { ...label.endpoint, availableAt: label.revisionCutoff + 1 },
      }),
    }),
  ).toThrow(/chronology/);
});

it('audits both venues at every cutoff, including censored candidates, noncandidates and missing pressure', () => {
  const panel = buildPanel();
  const first = panel.decisions[0].windows[spotId];
  first.startAt = startAt - 30_500;
  first.endAt = startAt - 500;
  first.flow = { ...first.flow, signedBtc: -2.5, imbalance: -0.8 };
  first.response = { available: true, changeBps: -0.1 };
  const rows = [];
  const summary = evaluateAbsorptionResponses({ ...panel, onObservation: (row) => rows.push(row) });
  expect(summary).toEqual(evaluateAbsorptionResponses(panel));
  expect(rows).toHaveLength(panel.decisions.length * 2);
  expect(rows[0]).toEqual({
    decisionAt: startAt,
    snapshotId: 'frozen-0',
    venueId: spotId,
    windowStartAt: first.startAt,
    windowEndAt: first.endAt,
    status: 'candidate',
    direction: 'bullish',
    pressureReason: null,
    flowQuality: 'verified',
    signedBtc: -2.5,
    imbalance: -0.8,
    halfImbalances: null,
    venueChangeBps: -0.1,
    dueAt: startAt + minute,
    revisionCutoff: startAt + 11 * minute,
    anchor: { eventAt: startAt, receivedAt: startAt, availableAt: startAt, price: 100 },
    endpoint: {
      eventAt: startAt + minute,
      receivedAt: startAt + minute,
      availableAt: startAt + minute,
      price: 110,
    },
    labelReason: null,
    forwardLogReturnBps: Math.log(110 / 100) * 10_000,
    signedLogReturnBps: Math.log(110 / 100) * 10_000,
  });
  expect(rows[1]).toMatchObject({
    venueId: futuresId,
    status: 'unavailable',
    direction: null,
    pressureReason: 'unverified_flow',
    signedBtc: null,
    signedLogReturnBps: null,
  });
  expect(rows[2].direction).toBe('bearish');
  expect(rows[2].signedLogReturnBps).toBe(-rows[2].forwardLogReturnBps);
  expect(rows[8]).toMatchObject({
    status: 'noncandidate',
    direction: null,
    forwardLogReturnBps: 0,
    signedLogReturnBps: null,
  });
  expect(rows[10]).toMatchObject({
    status: 'candidate',
    anchor: { price: 108 },
    endpoint: null,
    labelReason: 'exact-endpoint-unavailable',
    signedLogReturnBps: null,
  });
  const beforeMaturity = [];
  evaluateAbsorptionResponses({
    ...panel,
    asOf: rows[0].revisionCutoff - 1,
    onObservation: (row) => beforeMaturity.push(row),
  });
  expect(beforeMaturity[0]).toMatchObject({ anchor: rows[0].anchor, status: 'candidate' });
  for (const row of beforeMaturity)
    expect(row).toMatchObject({
      labelReason: 'label_vintage_open',
      endpoint: null,
      forwardLogReturnBps: null,
      signedLogReturnBps: null,
    });
});

it.each([
  [spotId, 'observed'],
  [futuresId, 'verified'],
])('rejects a flow quality assigned to the wrong venue %s', (venueId, quality) => {
  const panel = buildPanel();
  const windows = panel.decisions[0].windows;
  windows[venueId] = { ...windows[spotId], flow: { available: true, quality } };
  expect(() => evaluateAbsorptionResponses(panel)).toThrow(/Flow quality/);
});
