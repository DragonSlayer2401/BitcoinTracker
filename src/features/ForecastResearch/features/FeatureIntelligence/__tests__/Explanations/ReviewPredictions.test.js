/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { digest, storeSource } from '@/services/research/probabilistic/receipts.repository';
import {
  readFeatureIntelligence,
  saveFeatureIntelligence,
} from '@/services/research/featureIntelligence/featureIntelligence.repository';
import { readFeatureEvidence } from '@/services/research/featureIntelligence/featureEvidence.repository';
import { buildFeatureReport } from '@/services/research/featureIntelligence/featureReport.service';
import { readPredictions } from '@/services/research/featureIntelligence/featurePredictions.service';
import {
  contextRow,
  observations,
  publication,
  testPrediction,
} from '../../../ContextualLearning/__tests__/Learning/helpers/contextRow';
import {
  predictContextModels,
  trainContextModels,
} from '../../../ContextualLearning/utils/contextModels.utils';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import {
  marketStart,
  patternFeeds,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  predictProbability,
  openingFeatureVersion,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { explainPrediction, summarizeSensitivity } from '../../utils/predictionExplanation.utils';
import { comparePredictions, reviewDrift } from '../../utils/featureMonitoring.utils';
import { settlementReview, summarizeFailures } from '../../utils/settlementReview.utils';
jest.mock('server-only', () => ({}));

it('counts settled expanded calls outside the detail window without treating reconstructions as predictions', () => {
  const row = {
    ...contextRow(1),
    predictions: { expanded: testPrediction(0.65) },
    valid: true,
    artifactId: 'earlier',
  };
  const report = buildFeatureReport({
    asOf: publication,
    detailSince: publication - 3 * 86400000,
    context: [
      row,
      { ...row, ...contextRow(2), provenance: 'reconstructed' },
      { ...row, ...contextRow(3), settledAt: publication + 1 },
      { ...row, ...contextRow(4), predictions: { expanded: testPrediction(0.65) } },
    ],
    archive: [],
    openings: [],
    artifacts: new Map(),
  });
  expect(report.calls).toEqual([]);
  expect(report.pages.get('context-T-60-expanded').model).toMatchObject({
    scored: 2,
    accuracy: 0.5,
    eligible: 3,
  });
});

it('keeps event log odds separate and never presents a retired fit as current', async () => {
  const training = observations(480).map((row) => ({
    ...row,
    trendDirection: 1,
    events: { continuation: row.direction === 'UP' },
  }));
  const { artifact } = trainContextModels(training, publication);
  const client = createClient({ url: ':memory:' });
  try {
    await createResearchRepository({ client }).initialize();
    const id = await storeSource(client, artifact);
    const row = {
      ...contextRow(901),
      valid: true,
      receiptHash: 'receipt',
      trendDirection: 1,
      artifactId: id,
    };
    row.predictions = predictContextModels(artifact, row);
    const evidence = {
      asOf: row.settledAt + 1,
      openings: [],
      archive: [],
      context: [row],
      artifacts: new Map([[id, { id, kind: 'context', model: artifact }]]),
      monitoring: new Map(),
      prices: new Map(),
      currentContext: null,
      attempts: { 'T-60': { expanded: { reason: 'insufficient_split_support', required: 576 } } },
    };
    const report = buildFeatureReport(evidence);
    const call = report.calls.find((call) => call.name === 'G');
    expect(call.v2Direction).toBeNull();
    expect(report.pages.get(call.modelId).model.artifactId).toBeNull();
    expect(report.pages.get('context-T-60-expanded').model.trainingMessage).toMatch(/576/);
    evidence.attempts['T-60'].heldOut = { G: ['excess_up', 'worse_than_always_down'] };
    const active = buildFeatureReport({ ...evidence, currentContext: id });
    expect(active.pages.get(call.modelId).drift.warnings).toEqual([
      expect.stringMatching(/held-out block.*UP more often/),
      expect.stringMatching(/held-out block.*DOWN was more accurate/),
    ]);
    expect(active.pages.get('context-T-60-base').drift.warnings).toEqual([]);
    await saveFeatureIntelligence(client, report);
    const detail = await readFeatureIntelligence(client, { id: call.id });
    expect(detail.events[0]).toMatchObject({
      name: 'continuation',
      ridge: { probability: row.predictions.events.continuation.probability },
    });
    const { intercept, terms, score } = detail.events[0].ridge;
    expect(terms.reduce((sum, item) => sum + item.effect, intercept)).toBeCloseTo(score, 10);
    expect(detail.explanation.probabilityUp).toBe(row.predictions.G.probabilityUp);
    row.predictions.events.continuation.baselineProbability = 0;
    expect(() => readPredictions(evidence)).toThrow(/Event probability/);
  } finally {
    client.close();
  }
});

const at = marketStart - 60_000;
const model = {
  modelVersion: 'bitcoin-probabilistic-v3',
  featureSchemaVersion: openingFeatureVersion,
  target: 'official_settlement_up',
  publishedAt: at - 10,
  trainingStart: at - 9000000,
  trainingEnd: at - 5000000,
  validationEnd: at - 1000000,
  algorithm: 'logistic',
  intercept: 0.15,
  columns: [
    { key: 'momentum_return5', center: 0.002, scale: 0.01, missingFlag: false },
    { key: 'pressure_spot', center: 0.5, scale: 0.5, missingFlag: true },
    { key: 'pressure_spot', center: 0.2, scale: 0.5, missingFlag: false },
  ],
  weights: [0.7, -0.3, 0.55],
  calibrationMethod: 'platt',
  platt: { slope: 0.8, intercept: -0.15 },
};

it('reconstructs calibrated UP from original and missing values in artifact order and rejects a changed receipt', () => {
  const features = { momentum_return5: 0.012, pressure_spot: null, ignored: 800 };
  const forecast = predictProbability(model, features, at);
  const explanation = explainPrediction(model, features, forecast);
  expect(explanation.terms.map((term) => term.standardized)).toEqual([1, 1, 0]);
  expect(explanation.terms[2]).toMatchObject({ value: null, transformed: 0.2, effect: 0 });
  expect(explanation.score).toBeCloseTo(0.55, 12);
  expect(explanation.probabilityUp).toEqual(forecast.probabilityUp);
  expect(explanation.sensitivity.find((group) => group.family === 'momentum').flipped).toBe(true);
  expect(
    summarizeSensitivity([{ explanation }]).find((group) => group.family === 'momentum'),
  ).toMatchObject({ count: 1, flips: 1, dominant: 1 });
  expect(explainPrediction(model, { ...features, ignored: -1000 }, forecast)).toEqual(explanation);
  expect(() => explainPrediction({ ...model, intercept: 0.19 }, features, forecast)).toThrow(
    /reconstruct/,
  );
});

it('adds tree roots to the baseline, only attributing actual path increments', () => {
  const fit = {
    ...model,
    algorithm: 'boosted',
    trees: [
      { value: 0.2, index: 0, threshold: 0, left: { value: -0.2 }, right: { value: 0.8 } },
      { value: 0.1, index: 0, threshold: 1, left: { value: -0.4 }, right: { value: 0.3 } },
    ],
  };
  const features = { momentum_return5: 0.012 };
  const forecast = predictProbability(fit, features);
  const detail = explainPrediction(fit, features, forecast);
  expect(detail.baselineScore).toBeCloseTo(0.45, 12);
  expect(detail.terms[0].effect).toBeCloseTo(0.1, 12);
  expect(detail.terms[1].effect).toBe(0);
  expect(detail.score).toBeCloseTo(0.55, 12);
});

it('joins only shared rounds, separates post-issue outcomes and compares misses with wins', () => {
  const base = {
    startsAt: marketStart,
    issuedAt: at,
    modelId: 'G',
    kind: 'context',
    direction: 'DOWN',
    outcome: 'UP',
    label: 'G',
    probabilityUp: 0.32,
    contradictions: ['Bullish trend'],
    regime: 'bullish',
    setup: 'reversal',
    checkpoint: 'T-60',
  };
  const sample = {
    events: { breakoutFailure: true },
    maximumUp: 11,
    maximumDown: 3,
    price: 100,
    difference: 2,
    features: { pressure_spot: -0.4 },
    hypotheses: { bearish: { objective: 95, invalidation: 109 }, bullish: { objective: 110 } },
  };
  const review = settlementReview(
    base,
    sample,
    [
      { observed_at: at, regime: 'bearish' },
      { observed_at: at + 1, flow: 0.5 },
    ],
    true,
  );
  expect(review).toMatchObject({
    favorable: 3,
    adverse: 11,
    expected: false,
    opposing: true,
    invalidated: true,
    hit85: true,
  });
  expect(review.events).toContain('Spot pressure reversed');
  expect(review.events).not.toContain('Regime changed');
  expect(settlementReview({ ...base, outcome: null }, sample)).toBeNull();
  const rows = [
    { ...base, review },
    { ...base, review, startsAt: marketStart + 900000, direction: 'UP' },
  ];
  expect(summarizeFailures(rows)[0]).toMatchObject({
    failed: 1,
    scored: 2,
    byEvent: { 'False breakout': { failed: 1, scored: 2 } },
  });
  const comparisons = comparePredictions([
    ...rows,
    { ...base, kind: 'rules', label: 'V2', probabilityUp: null },
    { ...base, kind: 'v3', label: 'V3', direction: 'UP' },
  ]);
  expect(comparisons[0]).toMatchObject({
    shared: 1,
    corrected: 1,
    spoiled: 0,
    kappa: 0,
    correlation: null,
  });
  expect(comparisons.at(-1)).toMatchObject({ shared: 1, agreement: 0, bothIncorrect: 0 });
});

it('warns of coefficient reversal, deteriorating calibration and missing observations without changing any model', () => {
  const calls = Array.from({ length: 192 }, (_, i) => ({
    features: { momentum_return5: i < 96 ? i : null },
    startsAt: i * 900000,
    probabilityUp: i < 96 ? 0.6 : 0.99,
    direction: 'UP',
    outcome: i < 96 ? 'UP' : 'DOWN',
  }));
  const second = { ...model, weights: [-0.6, -0.3, 0.55] };
  const review = reviewDrift(calls, [model, second]);
  expect(review.warnings.join(' ')).toMatch(/coefficient sign/);
  expect(review.warnings.join(' ')).toMatch(/missingness/);
  expect(review.warnings.join(' ')).toMatch(/accuracy fell/);
  expect(review.warnings.join(' ')).toMatch(/Calibration error/);
  expect(model.weights[0]).toBe(0.7);
});

it('issues first, then saves digest-checked explanations and retains original training, deployment and opening history', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    const repo = createResearchRepository({ client, now: () => at });
    await repo.initialize();
    expect(await repo.featureIntelligence()).toEqual({ asOf: null });
    const cohortHash = await storeSource(client, []);
    const fitted = JSON.stringify({
      ...model,
      cohortHash,
      trainingCohortHash: cohortHash,
      trainingExamples: 192,
      asOf: at - 100,
    });
    const id = digest(fitted);
    await client.execute({
      sql: "INSERT INTO probabilistic_training(published_at,examples,status,artifact_id,artifact,report,cohort_hash) VALUES(?,480,'ready',?,?,'{}',?)",
      args: [model.publishedAt, id, fitted, cohortHash],
    });
    await client.execute({
      sql: "INSERT INTO probabilistic_deployments(recorded_at,effective_open,artifact_id,action,reason,evaluation) VALUES(?,?,?,'shadow','test','{}')",
      args: [model.publishedAt, marketStart, id],
    });
    const evidence = { marketData: patternFeeds(at) };
    await createOpeningRoundObserver(repo).predictNext(
      at,
      () => readOpeningPriceInputs(at, evidence),
      evidence,
    );
    const original = async () =>
      Promise.all(
        [
          'probabilistic_training',
          'probabilistic_deployments',
          'probabilistic_openings',
          'probabilistic_progress',
          'contextual_runs',
          'round_opening_decisions',
        ].map(async (table) => (await client.execute('SELECT * FROM ' + table)).rows),
      );
    const before = await original();
    const report = buildFeatureReport(await readFeatureEvidence(client, at + 1));
    const call = report.calls.find((row) => row.kind === 'v3');
    expect(call.artifactId).toBe(id);
    expect((await saveFeatureIntelligence(client, report)).pages).toBeGreaterThan(0);
    expect((await saveFeatureIntelligence(client, report)).pages).toBe(0);
    expect((await repo.featureIntelligence({ model: 'v3' })).predictions[0].id).toBe(call.id);
    expect(await repo.featureIntelligence({ id: call.id })).toMatchObject({
      artifactId: id,
      review: null,
      explanation: { probabilityUp: call.probabilityUp },
    });
    const savedNote = async () =>
      (
        await client.execute({
          sql: 'SELECT checksum FROM feature_intelligence_pages WHERE page=?',
          args: ['note:' + call.id],
        })
      ).rows[0].checksum;
    const originalChecksum = await savedNote();
    call.outcome = 'DOWN';
    call.review = { outcome: 'DOWN', settlementHash: 'first' };
    await saveFeatureIntelligence(client, report);
    expect((await repo.featureIntelligence({ id: call.id })).review.settlementHash).toBe('first');
    call.review = { outcome: 'UP', settlementHash: 'revised' };
    await saveFeatureIntelligence(client, report);
    expect((await repo.featureIntelligence({ id: call.id })).review.settlementHash).toBe('revised');
    call.review = null;
    await saveFeatureIntelligence(client, report);
    expect((await repo.featureIntelligence({ id: call.id })).review).toBeNull();
    expect(await savedNote()).toBe(originalChecksum);
    await expect(readFeatureIntelligence(client, { id: 'wrong' })).rejects.toMatchObject({
      status: 400,
    });
    await client.execute({
      sql: "UPDATE feature_intelligence_pages SET checksum='bad' WHERE page=?",
      args: ['note:' + call.id],
    });
    await expect(repo.featureIntelligence({ id: call.id })).rejects.toThrow(/Damaged/);
    expect(await original()).toEqual(before);
  } finally {
    client.close();
  }
});
