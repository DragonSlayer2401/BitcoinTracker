import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMarketReplay } from '../../../../../MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { directionalBenchmarkPolicy } from '../../../../../ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import {
  createDirectionalFeatureTracker,
  directionalEventTypes,
  directionalFeatureGroups,
  directionalFeatureVersion,
  directionalHorizons,
  directionalLabelVersion,
} from '../../utils/directionalFeatures.utils.js';
import { forecastBitcoinDirection } from '../../utils/directionalForecast.utils.js';
import {
  directionalModelVersion,
  directionalCalibrationVersion,
} from '../../utils/directionalScoring.utils.js';

const start = Date.UTC(2026, 8, 15);
const provenance = 'synthetic-fixture';
const references = (count, priceAt) =>
  Array.from({ length: count }, (_, i) => ({
    kind: 'reference',
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    id: 'reference-' + i,
    recordingId: 'synthetic-index',
    provenance,
    price: String(priceAt(i)),
    receivedAt: start + (i + 1) * 1000,
    eventAt: start + (i + 1) * 1000,
  }));
const marketAt = (references, decisionAt = references.at(-1).eventAt) =>
  createMarketReplay({ observations: references, provenance }).asOf(decisionAt);
const deceleratingMarket = (sign) =>
  marketAt(references(90, (i) => 20000 + sign * (2 * Math.min(75, i) + Math.max(0, i - 75) / 3)));
const project = (snapshot) => createDirectionalFeatureTracker().observe(snapshot).forHorizon(15);
const roundTrip = (value) => JSON.parse(JSON.stringify(value));

// A controlled portable coefficient fixture: extrapolate the change between two
// three-bar legs. These coefficients demonstrate capability, not a fitted result.
const movementFixture = (row) => {
  const names = Object.values(directionalFeatureGroups).flat();
  const mask = names.map((name) => (Number.isFinite(row.featureValues[name]) ? '1' : '0')).join('');
  const columns = (names) => names.map((name) => ({ name, mean: 0, scale: 1 }));
  const zeros = (n) => Array(n).fill(0);
  return {
    id: 'a'.repeat(64),
    modelVersion: directionalModelVersion,
    calibrationVersion: directionalCalibrationVersion,
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    provenance,
    horizonSeconds: 15,
    featureVersion: directionalFeatureVersion,
    labelVersion: directionalLabelVersion,
    datasetId: 'controlled-coefficient-fixture',
    trainingCutoff: start - 2,
    availableAt: start - 1,
    status: 'research',
    calibrationStatus: 'unsupported',
    calibration: null,
    calibrationCutoff: null,
    support: {
      trainingRows: 12,
      trainingDates: 4,
      confirmationRows: 12,
      confirmationDates: 4,
      calibrationRows: 0,
      calibrationDates: 0,
      calibrationClassCounts: { down: 0, neutral: 0, up: 0 },
    },
    model: {
      coverage: { names, byMask: { [mask]: { training: 12, confirmation: 12 } } },
      base: {
        columns: columns(['priorLegMove', 'recentLegMove']).map((column) => ({
          ...column,
          scale: 10,
        })),
        scaleUsd: 10,
        location: [0, -1, 0, 1, 0],
        magnitude: [1, 0, 0, 0, 0],
        quantiles: [-1, 0, 1].map((intercept) => [intercept, -1, 0, 1, 0]),
        classWeights: Array.from({ length: 3 }, () => zeros(5)),
      },
      adjustment: {
        columns: columns(['rsi']),
        scaleUsd: 1,
        location: zeros(3),
        magnitude: zeros(3),
        quantiles: [],
        classWeights: Array.from({ length: 3 }, () => zeros(3)),
      },
    },
  };
};

it.each([
  [1, 'down'],
  [-1, 'up'],
])('issues the opposite movement while the last prices still move %s', (sign, direction) => {
  const market = deceleratingMarket(sign);
  const row = project(market);
  expect(Math.sign(row.featureValues.recentLegMove)).toBe(sign);
  expect(
    Math.sign(Number(market.observations.at(-1).price) - Number(market.observations.at(-2).price)),
  ).toBe(sign);
  const artifact = movementFixture(row);
  const call = forecastBitcoinDirection(row, artifact);
  expect(call).toMatchObject({
    status: 'issued',
    modelUsed: true,
    direction,
    modelId: artifact.id,
    provenance,
    decisionAt: market.decisionAt,
    horizonSeconds: 15,
    calibrationStatus: 'unsupported',
    probabilities: null,
    estimateStatus: 'research-unvalidated',
    jointPath: { status: 'unavailable', paths: null },
    uncertainty: { nominalCoverage: 0.8 },
  });
  expect(call.meanDisplacement).toBeCloseTo(-sign * (30 - 20 / 3));
  expect(call.quantiles.p10).toBeLessThan(call.medianDisplacement);
  expect(call.quantiles.p90).toBeGreaterThan(call.medianDisplacement);
  expect(call.logReturnQuantiles.p50).toBeCloseTo(
    Math.log1p(call.medianDisplacement / row.anchor.price),
  );
  expect(call.expectedMagnitude).toBeGreaterThanOrEqual(Math.abs(call.meanDisplacement));
  expect(Object.keys(call.eventHeads)).toEqual(directionalEventTypes);
  for (const event of Object.values(call.eventHeads))
    expect(event).toMatchObject({
      status: 'unsupported',
      probability: null,
      expectedTimeSeconds: null,
      definitionVersion: directionalLabelVersion,
    });
  expect(JSON.stringify(forecastBitcoinDirection(roundTrip(row), roundTrip(artifact)))).toBe(
    JSON.stringify(call),
  );
});

it('replays all requested horizons with identical issues when contract details are absent or changed at any input layer', () => {
  const market = deceleratingMarket(1);
  const artifact = movementFixture(project(market));
  expect(directionalHorizons).toEqual(directionalBenchmarkPolicy.horizons);
  const original = createDirectionalFeatureTracker().observe(market);
  const expected = directionalHorizons.map((seconds) =>
    forecastBitcoinDirection(original.forHorizon(seconds), artifact),
  );
  for (const details of [
    {
      target: 1,
      side: 'YES',
      ticker: 'ignored-A',
      expiresAt: 1,
      aboveProbability: 0.01,
      quote: 0.1,
    },
    {
      target: 100000,
      side: 'NO',
      ticker: 'ignored-B',
      expiresAt: 9,
      aboveProbability: 0.99,
      quote: 0.9,
    },
  ]) {
    const decorated = {
      ...market,
      ...details,
      contract: details,
      modelId: 'ignored',
      anchor: { ...market.anchor, ...details },
      sources: {
        ...market.sources,
        'cf-brti': {
          ...market.sources['cf-brti'],
          ...details,
          latest: { ...market.sources['cf-brti'].latest, ...details },
        },
      },
      observations: market.observations.map((row) => ({ ...row, ...details })),
      bars: Object.fromEntries(
        Object.entries(market.bars).map(([n, bars]) => [
          n,
          bars.map((bar) => ({ ...bar, ...details })),
        ]),
      ),
      quality: { ...market.quality, exclusions: { ...market.quality.exclusions, ...details } },
    };
    const issued = createDirectionalFeatureTracker().observe(decorated);
    // Ask in reverse order then replay the same horizon; none can advance the tracker.
    const actual = [...directionalHorizons]
      .reverse()
      .map((seconds) => forecastBitcoinDirection(issued.forHorizon(seconds), artifact))
      .reverse();
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    const row = roundTrip(issued.forHorizon(15));
    Object.assign(row, details);
    for (const child of [
      row.anchor,
      row.featureValues,
      row.evidence.timeframe,
      row.evidence.pressure,
      row.evidence.regime,
      ...row.evidence.cues,
      ...row.evidence.hypotheses,
      ...row.invalidations.map((item) => item.rule),
    ])
      Object.assign(child, details);
    expect(JSON.stringify(forecastBitcoinDirection(row, artifact))).toBe(
      JSON.stringify(expected[0]),
    );
  }
});

it('explains contradictory evidence, missing anchors, data gaps, missing models and unsupported cohorts', () => {
  const row = project(deceleratingMarket(1));
  const artifact = movementFixture(row);
  const conflict = marketAt(
    references(120, (i) => (i < 90 ? 1000 - 2 * (i + 1) : 820 + (i - 89) / 2)),
  );
  expect(forecastBitcoinDirection(project(conflict), artifact)).toMatchObject({
    status: 'abstained',
    reasons: expect.arrayContaining(['opposing_parent_timeframe']),
    probabilities: null,
    meanDisplacement: null,
  });
  const rows = references(90, (i) => 1000 + i);
  expect(forecastBitcoinDirection(project(marketAt(rows, start + 100000)), artifact)).toMatchObject(
    { status: 'unavailable', reasons: ['stale_price'] },
  );
  expect(forecastBitcoinDirection(project(marketAt([], start + 100000)), artifact)).toMatchObject({
    status: 'unavailable',
    reasons: ['missing_price'],
  });
  expect(forecastBitcoinDirection(row)).toMatchObject({
    status: 'unavailable',
    reasons: ['no_model_artifact'],
  });
  expect(forecastBitcoinDirection({ ...row, anchorReason: 'feed_gap' }, artifact)).toMatchObject({
    status: 'unavailable',
    reasons: ['feed_gap'],
  });
  const futureEvidence = roundTrip(row);
  futureEvidence.evidence.timeframe.availableAt = row.decisionAt + 1;
  expect(forecastBitcoinDirection(futureEvidence, artifact)).toMatchObject({
    status: 'unavailable',
    reasons: ['invalid_evidence_vintage'],
  });
  expect(
    forecastBitcoinDirection(row, { ...artifact, availableAt: row.decisionAt + 1 }),
  ).toMatchObject({ status: 'unavailable', reasons: ['artifact_not_available_at_decision'] });
  expect(
    forecastBitcoinDirection(row, { ...artifact, provenance: 'original-recording' }),
  ).toMatchObject({ status: 'unsupported', reasons: ['artifact_cohort_mismatch'] });
  expect(forecastBitcoinDirection(row, { ...artifact, labelVersion: 'other-label' })).toMatchObject(
    { status: 'unsupported', reasons: ['incompatible_artifact'] },
  );
  const market = deceleratingMarket(1);
  const other = createDirectionalFeatureTracker({
    sourceId: 'bybit-btcusdt',
    construction: 'executions',
  }).observe(market);
  expect(forecastBitcoinDirection(other.forHorizon(15), artifact)).toMatchObject({
    status: 'unsupported',
    reasons: ['unsupported_source'],
    anchor: null,
  });
  expect(
    forecastBitcoinDirection(
      createDirectionalFeatureTracker().observe(market).forHorizon(16),
      artifact,
    ),
  ).toMatchObject({ status: 'unsupported', reasons: ['unsupported_horizon'] });
  const noBars = {
    ...market,
    bars: Object.fromEntries(Object.keys(market.bars).map((key) => [key, []])),
  };
  expect(forecastBitcoinDirection(project(noBars), artifact)).toMatchObject({
    status: 'unavailable',
    reasons: ['missing_technical_evidence'],
  });
  for (const invalidAnchor of [
    { availableAt: undefined },
    { receivedAt: row.decisionAt + 500 },
    { price: 0 },
    { currency: 'USDT' },
    { eventAt: row.decisionAt - 10000 },
  ])
    expect(
      forecastBitcoinDirection({ ...row, anchor: { ...row.anchor, ...invalidAnchor } }, artifact),
    ).toMatchObject({ status: 'unavailable', modelUsed: false });
});

it('withholds an unsupported probability even when a different feed combination has calibration', () => {
  const row = project(deceleratingMarket(1));
  const artifact = movementFixture(row);
  const [observedMask] = Object.keys(artifact.model.coverage.byMask);
  const spotIndex = artifact.model.coverage.names.indexOf('spotFlowImbalance');
  const maskWithSpot = [...observedMask]
    .map((bit, index) => (index === spotIndex ? '1' : bit))
    .join('');
  artifact.model.coverage.byMask[maskWithSpot] = { training: 12, confirmation: 12 };
  artifact.calibrationCutoff = artifact.availableAt;
  artifact.calibrationStatus = 'calibrated';
  artifact.calibration = {
    byMask: { [maskWithSpot]: { temperature: 1, prior: [1 / 3, 1 / 3, 1 / 3], weight: 0.5 } },
  };
  artifact.support = {
    ...artifact.support,
    trainingRows: 24,
    confirmationRows: 24,
    calibrationRows: 12,
    calibrationDates: 2,
    calibrationClassCounts: { down: 4, neutral: 4, up: 4 },
    calibrationByMask: {
      [maskWithSpot]: {
        rows: 12,
        dates: 2,
        counts: [4, 4, 4],
        cutoff: artifact.calibrationCutoff,
        reason: null,
      },
    },
  };
  expect(forecastBitcoinDirection(row, artifact)).toMatchObject({
    status: 'issued',
    calibrationStatus: 'unsupported',
    probabilities: null,
  });
  const unseenMask = { ...row, featureValues: { ...row.featureValues, bookImbalance: 0.25 } };
  expect(forecastBitcoinDirection(unseenMask, artifact)).toMatchObject({
    status: 'unavailable',
    modelUsed: false,
    probabilities: null,
  });
});

it('keeps the inference import graph inside technical analysis and market data', () => {
  const seen = new Set();
  const visit = (filename) => {
    if (seen.has(filename)) return;
    seen.add(filename);
    const source = readFileSync(filename, 'utf8');
    for (const declaration of source.matchAll(
      /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)['"]([^'"]+)['"]/g,
    )) {
      const dependency = path.resolve(path.dirname(filename), declaration[1]);
      expect(dependency.split(path.sep).join('/')).toMatch(
        /\/(?:Forecasting\/features\/TechnicalForecast\/utils\/|MarketData\/features\/MarketSnapshots\/utils\/|src\/utils\/priceIndicators\.utils\.js$|services\/coinbase\/stream\/coinbaseOrderBook\.service\.js$)/,
      );
      visit(dependency.endsWith('.js') ? dependency : dependency + '.js');
    }
  };
  visit(path.resolve(__dirname, '../../utils/directionalForecast.utils.js'));
});
