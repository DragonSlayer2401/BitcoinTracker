import jStat from 'jstat';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import {
  createChartForecastTracker,
  chartForecastHorizons,
} from '../../../TechnicalForecast/utils/chartForecast.utils';
import { projectChartSettlement } from '../../utils/kalshi/chartSettlement.utils';

const market = (target = 100) =>
  createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: target }),
    roundingRuleEvidence: null,
  });
const end = market().expiresAt;
const start = end - 60000;
const windowReadings = (count, value = '100', from = 1) =>
  Array.from({ length: count }, (_, i) => ({ time: start + (from + i) * 1000, value }));
const receipts = (readings, receivedAt) =>
  createKalshiReferenceNormalizer()
    .apply({
      kind: 'benchmark-rest',
      resourcePath: '/cfbenchmarks/values?id=BRTI',
      receivedAt,
      rawPayload: JSON.stringify({ data: { payload: readings } }),
    })
    .observations.map((row) => ({ ...row, provenance: 'original-recording' }));

const chart = ({
  cutoff = start,
  mean = 102,
  sigma = 0.02,
  mode = 'heuristic',
  anchor = 100,
} = {}) => ({
  schemaVersion: 'chart-price-forecast-v2',
  decisionAt: cutoff,
  provenance: 'original-recording',
  series: {
    sourceId: 'cf-brti',
    construction: 'index-seconds',
    instrument: 'BRTI',
    currency: 'USD',
  },
  anchor: { price: anchor, eventAt: Math.floor(cutoff / 1000) * 1000, availableAt: cutoff },
  forecasts: chartForecastHorizons.map((horizonSeconds) => ({
    horizonSeconds,
    mode,
    status: 'issued',
    outlook: mean > anchor ? 'bullish' : mean < anchor ? 'bearish' : 'neutral',
    expectedPrice: mean,
    expectedDisplacement: mean - anchor,
    range: { lower: mean * Math.exp(-sigma), upper: mean * Math.exp(sigma) },
    ...(mode === 'trained'
      ? {
          modelSelection: { status: 'applied', modelId: 'a'.repeat(64) },
          modelEvidence: {
            trainedThrough: cutoff - 4,
            calibratedThrough: cutoff - 3,
            validatedThrough: cutoff - 2,
            availableAt: cutoff - 1,
            modelId: 'a'.repeat(64),
          },
        }
      : {}),
  })),
});
const project = (chartIssue, overrides = {}) =>
  projectChartSettlement({
    chartIssue,
    cutoff: chartIssue.decisionAt,
    contract: market(),
    observations: receipts([{ time: start, value: '100' }], start),
    ...overrides,
  });

it('projects the chart mean across the official sixty seconds, then compares the rounded average to each strike', () => {
  const issue = chart();
  const original = JSON.stringify(issue);
  const estimate = project(issue, { contract: market(100.5) });
  const slope = 30.5 / 60;
  const requiredEndpoint = 100 + (100.495 - 100) / slope;
  const yes = jStat.normal.cdf(-(Math.log(requiredEndpoint / 102) + 0.02 ** 2 / 2) / 0.02, 0, 1);
  expect(estimate).toMatchObject({
    status: 'available',
    quality: 'chart-path-assumption',
    horizonSeconds: 60,
    chartMode: 'heuristic',
    calibrationStatus: 'uncalibrated',
    observedSampleCount: 0,
    futureSampleCount: 60,
    localResult: null,
    officialResult: null,
  });
  expect(estimate.expectedSettlement).toBeCloseTo(100 + 2 * slope, 12);
  expect(estimate.probabilityYes).toBeCloseTo(yes, 12);
  expect(estimate.probabilityNo + estimate.probabilityYes).toBe(1);
  expect(project(issue, { contract: market(101) }).probabilityYes).toBeLessThan(yes);
  expect(project(issue, { contract: market(103) }).probabilityYes).toBeGreaterThan(0);
  expect(project(chart({ mean: 98 }), { contract: market(100.5) }).probabilityYes).toBeLessThan(
    yes,
  );
  expect(
    project(chart({ sigma: 0.04 }), { contract: market(100.5) }).settlementInterval.upper,
  ).toBeGreaterThan(estimate.settlementInterval.upper);
  expect(JSON.stringify(issue)).toBe(original);
});

it('converts trained range width once and ignores terminal direction odds and unrelated market inputs', () => {
  const issue = chart({ mode: 'trained' });
  const result = project(issue, { contract: market(100.5) });
  const analogue = project(chart({ sigma: 0.02 / 1.2815515655446004 }), {
    contract: market(100.5),
  });
  expect(result.chartMode).toBe('trained');
  expect(result.probabilityYes).toBeCloseTo(analogue.probabilityYes, 12);
  expect(result.settlementInterval).toEqual(analogue.settlementInterval);
  const altered = {
    ...issue,
    pressure: 'sell',
    forecasts: issue.forecasts.map((row) => ({
      ...row,
      directionalProbability: { up: 0, neutral: 0, down: 1 },
    })),
  };
  expect(
    project(altered, {
      contract: market(100.5),
      pressure: 'buy',
      legacyProbability: 0,
      position: 'sell',
    }),
  ).toEqual(result);
  issue.forecasts.find((row) => row.horizonSeconds === 60).modelEvidence.availableAt = start + 1;
  expect(project(issue).reason).toBe('unverified_chart_model_vintage');
});

it('conditions the final predicted second on the 59 exact receipts and the remaining fractional time', () => {
  const cutoff = end - 500;
  const observations = receipts(windowReadings(59), cutoff);
  const issue = chart({ cutoff, mean: 103 });
  const final = project(issue, { observations });
  expect(final).toMatchObject({
    status: 'available',
    horizonSeconds: 15,
    observedSampleCount: 59,
    futureSampleCount: 1,
  });
  expect(final.expectedSettlement).toBeCloseTo(100 + (3 * 0.5) / 15 / 60, 12);
  expect(project(issue, { observations: observations.slice(1) })).toMatchObject({
    status: 'unavailable',
    missingElapsedSampleCount: 1,
    reason: 'incomplete_elapsed_window',
    probabilityYes: null,
  });
  expect(
    project(issue, {
      observations: [{ ...observations[0], availableAt: cutoff + 1 }, ...observations.slice(1)],
    }).probabilityYes,
  ).toBeNull();
  const conflicting = receipts([{ time: start + 1000, value: '101' }], cutoff);
  expect(project(issue, { observations: [...observations, ...conflicting] }).reason).toBe(
    'conflicting_reference_observations',
  );
});

it('withholds stale, unsupported and mismatched chart or contract evidence without selecting a substitute', () => {
  const issue = chart();
  expect(project(issue, { observations: [] }).reason).toBe('chart_anchor_receipt_unavailable');
  expect(
    project(issue, { observations: receipts([{ time: start, value: '101' }], start) }).reason,
  ).toBe('chart_anchor_revision_mismatch');
  expect(project({ ...issue, anchor: { ...issue.anchor, eventAt: start - 6000 } }).reason).toBe(
    'stale_or_invalid_chart_anchor',
  );
  expect(project({ ...issue, series: { sourceId: 'coinbase-btc-usd' } }).reason).toBe(
    'spot_index_basis_unverified',
  );
  expect(project(issue, { cutoff: start + 1 }).reason).toBe('chart_cutoff_mismatch');
  expect(project(issue, { contract: { ...market(), receivedAt: start + 1 } })).toMatchObject({
    target: null,
    probabilityYes: null,
  });
  expect(project(issue, { sourceAgencyStatus: 'confirmed_outage' })).toMatchObject({
    target: 100,
    probabilityYes: null,
  });
  const chosen = issue.forecasts.find((row) => row.horizonSeconds === 60);
  chosen.status = 'uncertain';
  expect(project(issue)).toMatchObject({ horizonSeconds: 60, reason: 'chart_forecast_not_issued' });
  chosen.status = 'issued';
  chosen.range = { lower: 100, upper: 100 };
  expect(project(issue).reason).toBe('insufficient_chart_path_range');
});

it('uses exact fixed-point readings, withholds unresolved halfway rounding and distinguishes a locally locked comparison from a final outcome', () => {
  const contract = market();
  const local = (value, options = {}) =>
    projectChartSettlement({
      contract,
      cutoff: end,
      observations: receipts(windowReadings(60, value), end),
      ...options,
    });
  expect(local('99.995000000000000001')).toMatchObject({
    quality: 'complete-local-window',
    localResult: 'YES',
    roundedAverage: '100.00',
    officialResult: null,
  });
  expect(local('99.994999999999999999')).toMatchObject({
    localResult: 'NO',
    roundedAverage: '99.99',
    probabilityYes: 0,
  });
  expect(local('99.995')).toMatchObject({
    reason: 'undocumented_halfway_rounding',
    localResult: null,
    probabilityYes: null,
  });
  expect(
    projectChartSettlement({
      contract,
      cutoff: end - 1000,
      observations: receipts(windowReadings(59, '102'), end - 1000),
    }),
  ).toMatchObject({
    quality: 'locked-local-comparison',
    probabilityYes: 1,
    futureSampleCount: 1,
    expectedSettlement: null,
    officialResult: null,
  });
  const official = getKalshiOutcome(
    {
      ...contract,
      status: 'finalized',
      result: 'no',
      settlementPrice: 99,
      receivedAt: end + 60_000,
    },
    end + 60_000,
  );
  expect(local('101', { officialOutcome: official }).officialResult).toBeNull();
  expect(
    projectChartSettlement({
      contract: { ...contract, status: 'disputed', receivedAt: end + 90000 },
      cutoff: end + 90000,
      officialOutcome: official,
    }),
  ).toMatchObject({
    reason: 'awaiting_exchange_review',
    officialResult: null,
  });
  expect(
    projectChartSettlement({ contract, cutoff: end + 60_000, officialOutcome: official }),
  ).toMatchObject({
    status: 'resolved',
    quality: 'official-finalized',
    officialResult: { result: 'NO', settlementPrice: 99 },
    probabilityYes: null,
  });
});

it('projects a frozen chart issue produced from receipt-dated index readings', () => {
  const samples = Array.from({ length: 240 }, (_, i) => ({
    time: start - (239 - i) * 1000,
    price: 90 + i / 10,
  }));
  const issue = createChartForecastTracker().observe({
    asOf: start,
    sourceId: 'cf-brti',
    benchmark: {
      source: 'CF Benchmarks BRTI',
      status: 'live',
      available: true,
      receivedAt: start,
      samples,
    },
    benchmarkAvailableAt: start,
  });
  expect(issue.forecasts.find((row) => row.horizonSeconds === 60)).toMatchObject({
    status: 'issued',
    outlook: 'bullish',
  });
  const last = samples.at(-1);
  expect(
    project(issue, {
      observations: receipts([{ time: last.time, value: String(last.price) }], start),
    }),
  ).toMatchObject({
    status: 'available',
    quality: 'chart-path-assumption',
    chartMode: 'heuristic',
    horizonSeconds: 60,
  });
});
