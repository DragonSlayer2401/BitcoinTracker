/** @jest-environment node */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createResearchInputSnapshot } from '../../../../utils/researchExperiments.utils';
import {
  createMarketFeed,
  currentMarket,
  eventEnd,
  eventStart,
} from '../../../ModelLearning/__tests__/helpers/learningMarketFixtures';
import { readSettlementBenchmarks } from '@/services/research/settlementBenchmarks/settlementBenchmarks.service';
import { buildSettlementBenchmarks } from '../../utils/settlementBenchmarks.utils';

const cutoff = eventEnd - 3 * 60000 + 750;
const publication = eventEnd + 15000;
const request = { asOf: publication };
const hash = (text) => createHash('sha256').update(text).digest('hex');
const common = {
  target: currentMarket.target,
  kalshiMarket: currentMarket,
  outcomeDefinition: currentMarket.outcomeDefinition,
  forecastId: 'test-forecast',
  windowStartAt: eventStart,
  expiresAt: eventEnd,
};
const makeDecision = () => ({
  ...common,
  event: 'decision',
  eventId: 'test-forecast:decision',
  checkpointMinutes: 3,
  recordedAt: cutoff,
  featureCutoffAt: cutoff,
  inputObservedAt: cutoff,
  capturedAt: cutoff,
  decisionAt: cutoff,
  inputStatus: 'captured',
  spot: 50000,
  quoteTime: cutoff - 750,
  receivedAt: cutoff - 50,
  aboveProbability: 0.6,
  belowProbability: 0.4,
  modelVersion: 'test-issued-model',
  kalshi: {
    referenceSource: 'cf-brti',
    referencePrice: 50000,
    referenceAt: cutoff - 750,
    referenceReceivedAt: cutoff - 50,
  },
});
const makeOutcome = () => ({
  ...common,
  event: 'outcome',
  eventId: 'test-forecast:outcome',
  recordedAt: publication,
  confirmedThrough: publication,
  observedPrice: 50001,
  observedAt: eventEnd,
  outcome: 'above',
  outcomeStatus: 'observed',
  kalshiOutcome: {
    marketTicker: currentMarket.ticker,
    target: currentMarket.target,
    expiresAt: eventEnd,
    observedAt: eventEnd,
    observedPrice: 50001,
    settledAt: publication,
    confirmedThrough: publication,
    outcome: 'above',
    result: 'yes',
    status: 'observed',
    outcomeDefinition: currentMarket.outcomeDefinition,
    comparison: 'greater_or_equal',
    roundDigits: 2,
  },
});
const checkpoint = (report) => report.rows.find((row) => row.checkpointMinutes === 3);

it('freezes actual issued calls, the replayed zero-drift variant and independently verified labels from an immutable local archive', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'settlement-benchmark-'));
  const filename = path.join(directory, 'fixture.db');
  const input = {
    ...createMarketFeed(cutoff),
    now: cutoff,
    target: currentMarket.target,
    expiresAt: eventEnd,
    horizonMinutes: (eventEnd - cutoff) / 60000,
    kalshiMarket: currentMarket,
  };
  const snapshot = createResearchInputSnapshot(input, {}, eventStart);
  const snapshotJson = JSON.stringify(snapshot);
  const snapshotHash = hash(snapshotJson);
  const decision = {
    ...makeDecision(),
    researchExperiment: snapshot.expectedExperiment,
    researchReplay: {
      snapshotId: 'test-forecast:decision',
      contentHash: snapshotHash,
      replayable: true,
    },
  };
  const writer = new DatabaseSync(filename);
  try {
    writer.exec('PRAGMA journal_mode=WAL');
    writer.exec(
      'CREATE TABLE evidence_events(sequence INTEGER PRIMARY KEY, event_id TEXT, forecast_id TEXT, recorded_at INTEGER, content_hash TEXT, payload TEXT)',
    );
    writer.exec(
      'CREATE TABLE research_input_snapshots(snapshot_id TEXT PRIMARY KEY, forecast_id TEXT, captured_at INTEGER, content_hash TEXT, payload TEXT)',
    );
    const add = writer.prepare('INSERT INTO evidence_events VALUES(?,?,?,?,?,?)');
    for (const [index, event] of [decision, makeOutcome()].entries()) {
      const json = JSON.stringify(event);
      add.run(index + 1, event.eventId, event.forecastId, event.recordedAt, hash(json), json);
    }
    writer
      .prepare('INSERT INTO research_input_snapshots VALUES(?,?,?,?,?)')
      .run(decision.eventId, decision.forecastId, cutoff, snapshotHash, snapshotJson);
  } finally {
    writer.close();
  }
  try {
    const report = readSettlementBenchmarks({
      databasePath: filename,
      ...request,
      maxEvidenceSequence: 2,
    });
    const row = checkpoint(report);
    expect(report.counts).toMatchObject({ scheduled: 5, captured: 1, issued: 1, labeled: 5 });
    expect(row).toMatchObject({
      requestedAt: cutoff - 750,
      cutoffAt: cutoff,
      latencyMs: 750,
      replayStatus: 'matched',
      snapshotHash,
      predictions: {
        currentSide: { call: 1, probability: null },
        zeroDrift: {
          probability: snapshot.expectedExperiment.variants['settlement-only'].aboveProbability,
        },
        production: {
          probability: 0.6,
          modelVersion: 'test-issued-model',
          archivedExperimentAgrees: false,
        },
      },
    });
    expect(report.pooled.production.metrics.brier.value).toBeCloseTo(0.16);
    expect(report.pooled.currentSide.metrics.logLoss).toMatchObject({ count: 0, value: null });
    expect(report.manifest.replayCounts).toEqual({ matched: 1 });
    expect(readSettlementBenchmarks({ databasePath: filename, ...request })).toEqual(report);
    expect(
      readSettlementBenchmarks({ databasePath: filename, ...request, maxEvidenceSequence: 1 })
        .counts.labeled,
    ).toBe(0);
    expect(readdirSync(directory)).toEqual(['fixture.db']);
  } finally {
    unlinkSync(filename);
    rmdirSync(directory);
  }
});

it('selects the earliest checkpoint attempt before checking labels or forecast availability', () => {
  const withheld = {
    ...makeDecision(),
    forecastId: 'first',
    eventId: 'first:decision',
    recordedAt: cutoff - 750,
    featureCutoffAt: null,
    capturedAt: null,
    inputStatus: 'decision-inputs-unavailable',
  };
  const later = {
    ...makeDecision(),
    checkpointMinutes: 9,
    featureCutoffAt: eventEnd - 9 * 60000 + 5001,
  };
  const report = buildSettlementBenchmarks(
    [makeOutcome(), makeDecision(), later, withheld],
    request,
  );
  expect(checkpoint(report)).toMatchObject({
    eventId: 'first:decision',
    reason: 'contemporaneous-inputs-unavailable',
    predictions: { production: { available: false } },
    inWindowRecords: 2,
  });
  expect(report.rows.find((row) => row.checkpointMinutes === 9).reason).toBe(
    'outside-checkpoint-grace',
  );
  expect(
    buildSettlementBenchmarks([makeDecision(), makeOutcome()], { asOf: publication - 1 }).counts
      .labeled,
  ).toBe(0);
});

it('quarantines inconsistent official outcomes across forecast IDs while retaining the issued probabilities', () => {
  const correction = makeOutcome();
  correction.forecastId = 'another';
  correction.eventId = 'another:outcome';
  correction.outcome = 'below';
  correction.kalshiOutcome = {
    ...correction.kalshiOutcome,
    observedPrice: 49999,
    result: 'no',
    outcome: 'below',
  };
  correction.observedPrice = 49999;
  const report = buildSettlementBenchmarks([makeDecision(), makeOutcome(), correction], request);
  expect(checkpoint(report)).toMatchObject({
    outcome: null,
    outcomeReason: 'conflicting-official-outcomes',
    predictions: { production: { available: true } },
  });
  expect(report.pooled.production).toMatchObject({ available: 1, scored: 0 });
});

it.each([
  ['stale-reference', { quoteTime: cutoff - 5750 }, { referenceAt: cutoff - 5750 }],
  ['undocumented-halfway-rounding', { spot: 49999.995 }, { referencePrice: 49999.995 }],
  ['official-reference-missing', {}, { referenceSource: 'coinbase-proxy' }],
  [
    'reference-receipt-unverified',
    { receivedAt: cutoff + 10 },
    { referenceReceivedAt: cutoff + 10 },
  ],
  [
    'reference-receipt-unverified',
    { receivedAt: cutoff - 750 },
    { referenceReceivedAt: cutoff - 750 },
  ],
])(
  'excludes %s from current-side scoring but preserves actual production',
  (reason, eventFields, referenceFields) => {
    const event = makeDecision();
    Object.assign(event, eventFields);
    Object.assign(event.kalshi, referenceFields);
    const report = buildSettlementBenchmarks([event, makeOutcome()], request);
    expect(checkpoint(report).predictions.currentSide).toMatchObject({ available: false, reason });
    expect(report.pooled.production.scored).toBe(1);
    expect(
      report.paired.find((entry) => entry.left === 'currentSide' && entry.right === 'production')
        .scoredRows,
    ).toBe(0);
  },
);

it('returns empty numerics for a missing archive and never creates a default database', () => {
  expect(readSettlementBenchmarks(request)).toMatchObject({
    manifest: { archiveStatus: 'absent' },
    rows: [],
    counts: { scheduled: 0 },
    pooled: { production: { metrics: { accuracy: { value: null } } } },
  });
});

it('scores a served 50/50 as a probability while excluding its hard call from paired accuracy', () => {
  const decision = { ...makeDecision(), aboveProbability: 0.5, belowProbability: 0.5 };
  const report = buildSettlementBenchmarks([decision, makeOutcome()], request);
  expect(report.pooled.production.metrics).toMatchObject({
    brier: { count: 1, value: 0.25 },
    accuracy: { count: 0, value: null },
  });
  expect(
    report.paired.find((pair) => pair.left === 'currentSide' && pair.right === 'production'),
  ).toMatchObject({
    scoredRows: 1,
    matchedCalls: 0,
    leftAccuracy: { value: null },
    rightAccuracy: { value: null },
  });
});

it('gives a contract with one issued checkpoint the same pooled weight as a contract with two', () => {
  const first = makeDecision();
  const earlier = {
    ...first,
    forecastId: 'early',
    eventId: 'early:decision',
    checkpointMinutes: 6,
  };
  for (const field of [
    'recordedAt',
    'capturedAt',
    'decisionAt',
    'inputObservedAt',
    'featureCutoffAt',
  ])
    earlier[field] -= 180000;
  const second = {
    ...first,
    forecastId: 'second',
    eventId: 'second:decision',
    aboveProbability: 0.2,
    belowProbability: 0.8,
  };
  const secondOutcome = { ...makeOutcome(), forecastId: 'second', eventId: 'second:outcome' };
  const next = {
    ...currentMarket,
    ticker: 'KXBTC15M-FOLLOWING',
    eventTicker: 'KXBTC15M-FOLLOWING',
    startsAt: eventEnd,
    expiresAt: eventEnd + 900000,
  };
  for (const event of [second, secondOutcome]) {
    Object.assign(event, {
      kalshiMarket: next,
      windowStartAt: next.startsAt,
      expiresAt: next.expiresAt,
    });
    for (const field of [
      'recordedAt',
      'capturedAt',
      'decisionAt',
      'inputObservedAt',
      'featureCutoffAt',
      'confirmedThrough',
      'observedAt',
    ])
      if (event[field]) event[field] += 900000;
  }
  Object.assign(secondOutcome.kalshiOutcome, {
    marketTicker: next.ticker,
    expiresAt: next.expiresAt,
    observedAt: next.expiresAt,
    confirmedThrough: secondOutcome.recordedAt,
    settledAt: secondOutcome.recordedAt,
  });
  const report = buildSettlementBenchmarks([first, earlier, second, makeOutcome(), secondOutcome], {
    asOf: secondOutcome.recordedAt,
  });
  expect(report.pooled.production.metrics.accuracy).toEqual({
    count: 3,
    groups: 2,
    value: 2 / 3,
    groupWeighted: 0.5,
  });
});
