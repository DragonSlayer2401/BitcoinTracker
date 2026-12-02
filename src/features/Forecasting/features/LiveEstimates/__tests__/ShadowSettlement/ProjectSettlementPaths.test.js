import { createHash } from 'node:crypto';
import { forecastSettlement } from '../../utils/kalshi/forecastSettlement.utils.js';
import { forecastBitcoinDirection } from '../../../TechnicalForecast/utils/directionalForecast.utils.js';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';

const market = (target = 50000) =>
  createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: target }),
    roundingRuleEvidence: null,
  });
const closesAt = market().expiresAt;
const windowStart = closesAt - 60_000;
const observations = (prices, receivedAt) =>
  createKalshiReferenceNormalizer().apply({
    kind: 'benchmark-rest',
    resourcePath: '/cfbenchmarks/values?id=BRTI',
    receivedAt,
    rawPayload: JSON.stringify({
      data: {
        payload: prices.flatMap((value, i) =>
          value == null ? [] : [{ value: String(value), time: windowStart + (i + 1) * 1000 }],
        ),
      },
    }),
  }).observations;
const issue = ({
  scenarios,
  cutoff = windowStart,
  known = [],
  anchorPrice = 50000,
  horizonSeconds = 60,
  startAt = windowStart + 1000,
}) => {
  const anchor = {
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    provenance: 'synthetic-fixture',
    id: 'reference-fixture-' + cutoff,
    price: anchorPrice,
    eventAt: cutoff,
    receivedAt: cutoff,
    availableAt: cutoff,
  };
  const snapshotId = 'a'.repeat(64);
  return {
    schemaVersion: 'directional-forecast-v1',
    status: 'issued',
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    provenance: 'synthetic-fixture',
    decisionAt: cutoff,
    horizonSeconds,
    snapshotId,
    anchor,
    jointPath: {
      status: 'available',
      version: 'brti-joint-scenarios-v1',
      modelId: 'synthetic-brti-scenarios-v1',
      measure: 'synthetic-frequency',
      sourceId: 'cf-brti',
      unit: 'USD/BTC',
      snapshotId,
      decisionAt: cutoff,
      horizonSeconds,
      anchorId: anchor.id,
      startAt,
      conditioning: known.map((record) => ({
        observedAt: record.sourceCalculatedAt,
        receivedAt: record.firstSeenAt,
        availableAt: record.availableAt ?? record.firstSeenAt,
        revisionId: record.revisionId,
        sourceAmendedAt: record.sourceAmendedAt,
        value: record.value,
      })),
      scenarios: scenarios.map(([weight, prices], i) => ({
        id: 'scenario-' + i,
        weight,
        prices: prices.map(String),
      })),
    },
  };
};
const flat = (price, length = 60) => Array(length).fill(price);
const project = (forecast, options = {}) =>
  forecastSettlement({
    directionalForecast: forecast,
    forecastId: 'sha256:' + createHash('sha256').update(JSON.stringify(forecast)).digest('hex'),
    contract: market(),
    cutoff: forecast.decisionAt,
    ...options,
  });

it('compares weighted rounded averages on identical target-free paths for every strike', () => {
  const forecast = issue({
    scenarios: [
      [1, flat(49999)],
      [2, flat(50000)],
      [1, flat(50002)],
    ],
  });
  const before = JSON.stringify(forecast);
  expect(
    [49998, 49999, 50000, 50001, 50002, 50003].map(
      (target) => project(forecast, { contract: market(target) }).probabilityYes,
    ),
  ).toEqual([1, 1, 0.75, 0.25, 0.25, 0]);
  expect(project(forecast)).toMatchObject({
    status: 'available',
    probabilityYes: 0.75,
    probabilityNo: 0.25,
    expectedSettlement: 50000.25,
    settlementInterval: { lower: 49999, upper: 50002, nominalCoverage: 0.8 },
    observedSampleCount: 0,
    missingElapsedSampleCount: 0,
    futureSampleCount: 60,
    calibrationStatus: 'fixture-only',
  });
  expect(project(forecast, { contract: null }).probabilityYes).toBeNull();
  expect(JSON.stringify(forecast)).toBe(before);
});

it('preserves dependence across seconds even when all per-second marginal distributions agree', () => {
  const up = flat(50001),
    down = flat(49999);
  const sameShock = issue({
    scenarios: [
      [1, up],
      [1, down],
    ],
  });
  const offsetShock = issue({
    scenarios: [
      [1, [...up.slice(30), ...down.slice(30)]],
      [1, [...down.slice(30), ...up.slice(30)]],
    ],
  });
  expect(project(sameShock)).toMatchObject({ probabilityYes: 0.5, expectedSettlement: 50000 });
  expect(project(offsetShock)).toMatchObject({
    probabilityYes: 1,
    settlementInterval: { lower: 50000, upper: 50000 },
  });
});

it.each([
  [50003, 49999, 'NO'],
  [50003, 50001, 'YES'],
  [49997, 50001, 'YES'],
  [49997, 49999, 'NO'],
])(
  'compares an opposed move from %s to %s by its magnitude',
  (anchorPrice, futurePrice, result) => {
    const forecast = issue({ anchorPrice, scenarios: [[1, flat(futurePrice)]] });
    expect(project(forecast).probabilityYes).toBe(Number(result === 'YES'));
  },
);

it('fixes observed contributions and integrates a missing elapsed second jointly with future movement', () => {
  const cutoff = closesAt - 15_000;
  const prices = [...flat(49999, 44), 49999];
  prices[2] = null;
  const known = observations(prices, cutoff);
  const makeIssue = (final) =>
    issue({
      cutoff,
      known,
      anchorPrice: 49999,
      horizonSeconds: 15,
      scenarios: [[1, [...flat(49999, 45), ...flat(final, 15)]]],
    });
  expect(project(makeIssue(50001), { observations: known })).toMatchObject({
    probabilityYes: 0,
    observedSampleCount: 44,
    missingElapsedSampleCount: 1,
    futureSampleCount: 15,
    expectedSettlement: 49999.5,
  });
  expect(project(makeIssue(50003), { observations: known })).toMatchObject({
    probabilityYes: 1,
    expectedSettlement: 50000,
  });
  const insufficient = makeIssue(50003);
  insufficient.jointPath.startAt = cutoff + 1000;
  insufficient.jointPath.scenarios[0].prices = flat(50003, 15);
  expect(project(insufficient, { observations: known }).reason).toBe('joint_path_grid_incomplete');
  const changed = makeIssue(50003);
  changed.jointPath.scenarios[0].prices[3] = '51000';
  expect(project(changed, { observations: known }).reason).toBe('joint_path_conditioning_mismatch');
  const wrongRevision = makeIssue(50003);
  wrongRevision.jointPath.conditioning[0].revisionId += '-previous';
  expect(project(wrongRevision, { observations: known }).reason).toBe(
    'joint_path_conditioning_mismatch',
  );
});

it('uses only the single remaining settlement second near expiry, even on a longer forecast grid', () => {
  const cutoff = closesAt - 1000;
  const known = observations(flat(49999, 59), cutoff);
  const forecast = issue({
    cutoff,
    known,
    anchorPrice: 49999,
    horizonSeconds: 15,
    startAt: closesAt,
    scenarios: [
      [3, [50058, ...flat(90000, 14)]],
      [1, [50059, ...flat(10000, 14)]],
    ],
  });
  expect(project(forecast, { observations: known })).toMatchObject({
    probabilityYes: 0.25,
    observedSampleCount: 59,
    futureSampleCount: 1,
    settlementInterval: { lower: 49999.98, upper: 50000 },
  });
  forecast.anchor.price = 50001;
  expect(project(forecast, { observations: known }).reason).toBe(
    'joint_path_conditioning_mismatch',
  );
});

it('keeps a synthetic path and its as-of settlement evidence in the same recording cohort', () => {
  const cutoff = closesAt - 1000;
  const known = observations(flat(49999, 59), cutoff).map((observation) => ({
    ...observation,
    provenance: 'synthetic-fixture',
  }));
  const forecast = issue({
    cutoff,
    known,
    anchorPrice: 49999,
    horizonSeconds: 15,
    startAt: closesAt,
    scenarios: [[1, flat(50059, 15)]],
  });
  expect(project(forecast, { observations: known }).probabilityYes).toBe(1);
  const mixed = [{ ...known[0], provenance: 'original-recording' }, ...known.slice(1)];
  expect(project(forecast, { observations: mixed }).probabilityYes).toBeNull();
  expect(project(forecast, { observations: known, provenance: 'original-recording' }).reason).toBe(
    'settlement_provenance_mismatch',
  );
});

it('defers an exact halfway path even when other scenarios resolve', () => {
  const forecast = issue({
    scenarios: [
      [10, flat(49999)],
      [1, flat('49999.995')],
    ],
  });
  expect(project(forecast)).toMatchObject({
    status: 'unavailable',
    reason: 'undocumented_halfway_rounding',
    probabilityYes: null,
  });
  const adjacent = issue({
    scenarios: [
      [1, flat('49999.994999999999999999')],
      [1, flat('49999.995000000000000001')],
    ],
  });
  expect(project(adjacent)).toMatchObject({
    probabilityYes: 0.5,
    settlementInterval: { lower: 49999.99, upper: 50000 },
  });
});

it.each([
  [
    (f) => {
      f.jointPath.snapshotId = 'b'.repeat(64);
    },
    'incompatible_joint_path',
  ],
  [
    (f) => {
      f.jointPath.target = 50000;
    },
    'incompatible_joint_path',
  ],
  [
    (f) => {
      f.jointPath.scenarios[0].weight = 0;
    },
    'invalid_joint_scenarios',
  ],
  [
    (f) => {
      f.jointPath.scenarios[0].prices.pop();
    },
    'invalid_joint_scenarios',
  ],
  [
    (f) => {
      f.jointPath.scenarios[0].prices[0] = '-3';
    },
    'invalid_joint_scenarios',
  ],
  [
    (f) => {
      f.jointPath.scenarios.push(f.jointPath.scenarios[0]);
    },
    'invalid_joint_scenarios',
  ],
  [
    (f) => {
      f.provenance = f.anchor.provenance = 'original-recording';
    },
    'unsupported_joint_path_model',
  ],
  [
    (f) => {
      f.jointPath.modelId = 'claims-calibration';
    },
    'unsupported_joint_path_model',
  ],
  [
    (f) => {
      f.anchor.eventAt -= 6000;
    },
    'invalid_or_stale_joint_anchor',
  ],
  [
    (f) => {
      f.currency = 'USDT';
    },
    'unsupported_source_or_basis',
  ],
  [
    (f) => {
      f.horizonSeconds = 15;
    },
    'insufficient_directional_horizon',
  ],
  [
    (f) => {
      f.jointPath.horizonSeconds = 15;
    },
    'incompatible_joint_path',
  ],
  [
    (f) => {
      f.modelAvailableAt = f.decisionAt + 1;
    },
    'directional_model_not_available_at_cutoff',
  ],
])('rejects invalid scenarios and unsupported model evidence', (mutate, reason) => {
  const forecast = issue({ scenarios: [[1, flat(50000)]] });
  mutate(forecast);
  expect(project(forecast)).toMatchObject({
    status: 'unavailable',
    reason,
    expectedSettlement: null,
    probabilityYes: null,
  });
});

it('requires the same decision clock and never samples a Phase 5 marginal forecast', () => {
  const forecast = issue({ scenarios: [[1, flat(50000)]] });
  expect(project(forecast, { cutoff: windowStart + 1 }).reason).toBe('directional_cutoff_mismatch');
  const marginal = forecastBitcoinDirection({
    ...forecast,
    featureVersion: 'directional-features-v1',
  });
  expect(project(marginal)).toMatchObject({
    reason: 'no_joint_path_model',
    modelUsed: null,
    probabilityYes: null,
  });
});

it('distinguishes a deterministic local comparison from the exchange resolution received later', () => {
  const contract = market(),
    cutoff = closesAt + 1000;
  const known = observations([...flat(49999, 30), ...flat(50001, 30)], cutoff);
  const request = { contract, cutoff, observations: known };
  const officialOutcome = getKalshiOutcome(
    {
      ...contract,
      status: 'finalized',
      result: 'no',
      settlementPrice: 49999,
      receivedAt: cutoff + 1000,
      settledAt: cutoff + 1000,
    },
    cutoff + 1000,
  );
  const local = forecastSettlement(request);
  for (const status of ['disputed', 'amended', 'determined', 'finalized']) {
    expect(
      forecastSettlement({ ...request, contract: { ...contract, status, receivedAt: cutoff } }),
    ).toMatchObject({
      status: 'unavailable',
      probabilityYes: null,
      officialResult: null,
    });
  }
  expect(local).toMatchObject({
    status: 'available',
    quality: 'complete-local-window',
    roundedAverage: '50000.00',
    probabilityYes: 1,
    localResult: 'YES',
    officialResult: null,
    futureSampleCount: 0,
  });
  expect(forecastSettlement({ ...request, officialOutcome })).toEqual(local);
  const finalized = {
    ...contract,
    status: 'finalized',
    result: 'no',
    settlementPrice: 49999,
    receivedAt: cutoff + 1000,
    settledAt: cutoff + 1000,
  };
  expect(forecastSettlement({ ...request, contract: finalized, cutoff: cutoff + 1000 })).toEqual(
    forecastSettlement({ ...request, officialOutcome, cutoff: cutoff + 1000 }),
  );
  expect(
    forecastSettlement({
      ...request,
      contract: { ...finalized, result: 'yes', settlementPrice: 50001 },
      officialOutcome,
      cutoff: cutoff + 1000,
    }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'conflicting_official_results',
    probabilityYes: null,
  });
  expect(forecastSettlement({ ...request, officialOutcome, cutoff: cutoff + 1000 })).toMatchObject({
    status: 'resolved',
    officialResult: { result: 'NO', settlementPrice: 49999 },
    probabilityYes: null,
    modelUsed: null,
    localResult: null,
  });
  expect(forecastSettlement({ ...request, observations: known.slice(1) })).toMatchObject({
    reason: 'incomplete_elapsed_window',
    missingElapsedSampleCount: 1,
    futureSampleCount: 0,
    probabilityYes: null,
  });
});
