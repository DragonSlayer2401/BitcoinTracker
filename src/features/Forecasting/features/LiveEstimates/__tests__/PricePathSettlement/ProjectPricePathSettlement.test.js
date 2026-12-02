import {
  createSpecifiedMarket,
  createMarketMetadata,
  createRoundingRuleEvidence,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { projectPricePathSettlement } from '../../utils/kalshi/pricePathSettlement.utils';
import { projectPricePathAverage } from '../../utils/kalshi/pricePathAverage.utils';

const market = createSpecifiedMarket({
  raw: createMarketMetadata({ floor_strike: 100 }),
  roundingRuleEvidence: null,
});
const end = market.expiresAt;
const start = end - 60_000;
const series = {
  sourceId: 'cf-brti',
  instrument: 'BRTI',
  currency: 'USD',
  construction: 'index-seconds',
};
const readings = (count, value = '100') =>
  Array.from({ length: count }, (_, i) => ({ time: start + (i + 1) * 1000, value }));
const receipts = (rows, receivedAt) =>
  createKalshiReferenceNormalizer()
    .apply({
      kind: 'benchmark-rest',
      resourcePath: '/cfbenchmarks/values?id=BRTI',
      receivedAt,
      rawPayload: JSON.stringify({ data: { payload: rows } }),
    })
    .observations.map((row) => ({ ...row, provenance: 'original-recording' }));
const path = (id, points) => ({
  id,
  kind: id,
  points: points.map(([elapsedMs, price]) => ({ elapsedMs, price })),
});
const fixture = ({
  cutoff = start,
  paths = [
    path('flat', [
      [0, 100],
      [900_000, 100],
    ]),
  ],
  rows,
} = {}) => {
  const anchor = {
    price: paths[0].points[0].price,
    eventAt: Math.floor(cutoff / 1000) * 1000,
    availableAt: cutoff,
  };
  const issue = {
    schemaVersion: 'chart-price-forecast-v2',
    decisionAt: cutoff,
    provenance: 'original-recording',
    series,
    anchor,
  };
  const forecast = {
    ...issue,
    schemaVersion: 'technical-price-paths-v1',
    status: 'available',
    id: 'path-issue',
    resolutionMs: 5000,
    primaryPathId: paths[0].id,
    paths,
  };
  const observations = receipts(
    rows ?? [{ time: anchor.eventAt, value: String(anchor.price) }],
    cutoff,
  );
  return { sample: { issue, observations }, forecast };
};
const project = ({ sample, forecast }, contract = market) =>
  projectPricePathSettlement(sample, contract, contract.receivedAt, false, forecast);

it.each([
  ['up', 1, 'YES', 'NO'],
  ['down', -1, 'NO', 'YES'],
])(
  'distinguishes a temporary adverse excursion from a sustained break for %s, including when endpoints coincide',
  (side, sign, recoveredResult, adverseResult) => {
    const adjust = (values) => values.map(([t, offset]) => [t, 100 + sign * offset]);
    const recovers = path(
      'recovers',
      adjust([
        [0, 1],
        [5000, -2],
        [15000, 4],
        [50000, 4],
        [60000, -1],
        [900000, 0],
      ]),
    );
    const holds = path(
      'holds',
      adjust([
        [0, 1],
        [5000, -2],
        [50000, -2],
        [60000, -1],
        [900000, 0],
      ]),
    );
    const inputs = fixture({ paths: [recovers, holds] });
    const before = JSON.stringify(inputs);
    const result = project(inputs);
    expect(result).toMatchObject({
      status: 'available',
      pathIssueId: 'path-issue',
      remainingMs: 60000,
      primaryPathId: 'recovers',
      probabilityYes: null,
      probabilityNo: null,
      localResult: null,
      officialResult: null,
    });
    const [bounce, broken] = result.scenarios;
    expect(bounce.conditionalResult).toBe(recoveredResult);
    expect(broken.conditionalResult).toBe(adverseResult);
    expect(bounce.targetExcursions[side].firstBeyondMs).toBeCloseTo(5000 / 3);
    expect(bounce.targetExcursions[side].firstReturnMs).toBeCloseTo(5000 + 10000 / 3);
    expect(bounce.targetExcursions[side].endsBeyond).toBe(true);
    expect(broken.targetExcursions[side].firstReturnMs).toBeNull();
    expect(broken.targetExcursions[side].durationBeyondMs).toBeGreaterThan(
      bounce.targetExcursions[side].durationBeyondMs,
    );
    expect(result.conditionalRecovery[side]).toMatchObject({
      adversePathIds: ['recovers', 'holds'],
      noReturnBeforeClosePathIds: ['holds'],
      adverseAtClosePathIds: ['recovers', 'holds'],
      probability: null,
    });
    expect(result.conditionalRecovery[side].recoveryDurationRangeMs.shortest).toBeCloseTo(
      20_000 / 3,
    );
    expect(result.conditionalRecovery[side].recoveryDurationRangeMs.longest).toBeCloseTo(
      20_000 / 3,
    );
    expect(JSON.stringify(inputs)).toBe(before);
    expect(Object.isFrozen(result.scenarios[0])).toBe(true);
  },
);

it('keeps 59 original decimals and samples the remaining half-second of the very same path', () => {
  const cutoff = end - 500;
  const lastPath = path('up', [
    [0, 100],
    [1500, 100.9],
    [900000, 100.9],
  ]);
  const rows = readings(59);
  const input = fixture({ cutoff, rows, paths: [lastPath] });
  const result = project(input);
  expect(result.remainingBelowResolution).toBe(true);
  expect(result.futureTimes).toEqual([end]);
  expect(result.observedSlots).toHaveLength(59);
  expect(result.scenarios[0]).toMatchObject({
    projectedAverage: 100.005,
    reason: 'undocumented_halfway_rounding',
    roundedAverage: null,
    conditionalResult: null,
  });
  const amend = (delta) =>
    project(
      fixture({
        cutoff,
        paths: [lastPath],
        rows: [{ ...rows[0], value: delta }, ...rows.slice(1)],
      }),
    );
  expect(amend('99.999999999999999999').scenarios[0].roundedAverage).toBe('100.00');
  expect(amend('100.000000000000000001').scenarios[0].roundedAverage).toBe('100.01');
  for (const [halfway, expected] of [
    ['half-even', '100.00'],
    ['half-up', '100.01'],
  ]) {
    const raw = createMarketMetadata({ floor_strike: 100 });
    const rule = createRoundingRuleEvidence(raw, market.receivedAt, {
      halfway,
      source: {
        id: 'kalshi',
        kind: 'official',
        url: 'https://kalshi.com/synthetic-test',
        documentVersion: 'fixture-only',
        retrievedAt: market.receivedAt,
      },
    });
    expect(
      project(input, createSpecifiedMarket({ raw, roundingRuleEvidence: rule })).scenarios[0]
        .roundedAverage,
    ).toBe(expected);
  }
  const exactStrike = project(fixture({ cutoff, rows }));
  expect(exactStrike.scenarios[0]).toMatchObject({
    roundedAverage: '100.00',
    conditionalResult: 'YES',
  });
});

it('can project alternative paths while the directional hypothesis is unresolved', () => {
  const input = fixture();
  const result = project({ ...input, forecast: { ...input.forecast, primaryPathId: null } });
  expect(result).toMatchObject({
    status: 'available',
    primaryPathId: null,
    probabilityYes: null,
    scenarios: [{ pathId: 'flat', conditionalResult: 'YES' }],
  });
});

it('keeps the exact reference anchor on a flat trajectory and identifies an unresolved strike excursion at numeric precision', () => {
  const large = 1e15;
  const exactCents = projectPricePathAverage(
    path('flat', [
      [0, large],
      [900000, large],
    ]),
    String(large),
    0n,
    Array.from({ length: 60 }, (_, i) => (i + 1) * 1000),
    '1000000000000000.01',
    'unspecified',
  );
  expect(exactCents).toMatchObject({ conditionalResult: 'NO', targetPrecisionLimited: true });
  const input = fixture({ rows: [{ time: start, value: '99.999999999999999999' }] });
  expect(project(input).scenarios[0]).toMatchObject({
    roundedAverage: '100.00',
    conditionalResult: 'YES',
    targetExcursions: null,
    targetExcursionReason: 'strike_within_numeric_anchor_precision',
  });
  const paths = [
    path('flat', [
      [0, 99.995],
      [900000, 99.995],
    ]),
  ];
  expect(
    project(fixture({ paths, rows: [{ time: start, value: '99.994999999999999999' }] }))
      .scenarios[0],
  ).toMatchObject({ roundedAverage: '99.99', conditionalResult: 'NO' });
  expect(
    project(fixture({ paths, rows: [{ time: start, value: '99.995000000000000001' }] }))
      .scenarios[0],
  ).toMatchObject({ roundedAverage: '100.00', conditionalResult: 'YES' });
});

it('withholds gaps, revisions, stale contracts, incompatible sources and path vintages', () => {
  const input = fixture({ cutoff: end - 500, rows: readings(59) });
  const reject = (reason, overrides) =>
    expect(project({ ...input, ...overrides })).toMatchObject({
      status: 'unavailable',
      reason,
      scenarios: [],
      probabilityYes: null,
      officialResult: null,
    });
  reject('incomplete_elapsed_window', {
    sample: { ...input.sample, observations: input.sample.observations.slice(1) },
  });
  reject('incomplete_elapsed_window', {
    sample: {
      ...input.sample,
      observations: [
        { ...input.sample.observations[0], availableAt: end },
        ...input.sample.observations.slice(1),
      ],
    },
  });
  reject('conflicting_reference_observations', {
    sample: {
      ...input.sample,
      observations: [
        ...input.sample.observations,
        ...receipts([{ time: start + 1000, value: '99' }], end - 500),
      ],
    },
  });
  reject('settlement_provenance_mismatch', {
    forecast: { ...input.forecast, provenance: 'synthetic-fixture' },
  });
  reject('chart_cutoff_mismatch', { forecast: { ...input.forecast, decisionAt: end } });
  reject('spot_index_basis_unverified', {
    forecast: { ...input.forecast, series: { sourceId: 'coinbase-btc-usd' } },
  });
  reject('path_anchor_mismatch', {
    forecast: { ...input.forecast, anchor: { ...input.forecast.anchor, price: 101 } },
  });
  reject('path_ends_before_settlement', {
    forecast: {
      ...input.forecast,
      paths: [
        path('flat', [
          [0, 100],
          [499, 100],
        ]),
      ],
    },
  });
  reject('invalid_price_path', {
    forecast: {
      ...input.forecast,
      paths: [
        path('flat', [
          [0, 100],
          [0, 101],
          [900000, 101],
        ]),
      ],
    },
  });
  const late = projectPricePathSettlement(input.sample, market, end, false, input.forecast);
  expect(
    project(input, { ...market, specification: { ...market.specification, receivedAt: 'bad' } }),
  ).toMatchObject({ reason: 'market_specification_not_available_at_cutoff', contractTicker: null });
  expect(late).toMatchObject({
    reason: 'market_specification_not_available_at_cutoff',
    contractTicker: null,
    target: null,
  });
});

it('identifies a locked or completely observed local comparison and distinguishes official finality', () => {
  const locked = fixture({
    cutoff: end - 1000,
    rows: readings(59, '102'),
    paths: [
      path('flat', [
        [0, 102],
        [900000, 102],
      ]),
    ],
  });
  expect(project({ ...locked, forecast: null })).toMatchObject({
    localResult: 'YES',
    localComparison: 'positive-remaining-price-bound',
    officialResult: null,
    scenarios: [],
  });
  const local = fixture({ cutoff: end, rows: readings(60, '99.994999999999999999') });
  const observed = project({ ...local, forecast: null });
  expect(observed).toMatchObject({
    status: 'observed',
    localComparison: 'complete-window',
    roundedAverage: '99.99',
    localResult: 'NO',
    officialResult: null,
    scenarios: [],
  });
  expect(observed.observedSlots).toHaveLength(60);
  const final = project(fixture({ cutoff: end + 60_000 }), {
    ...market,
    status: 'finalized',
    result: 'no',
    settlementPrice: 99,
    receivedAt: end + 60_000,
  });
  expect(final).toMatchObject({
    status: 'resolved',
    officialResult: { result: 'NO', settlementPrice: 99 },
    scenarios: [],
    probabilityYes: null,
  });
});
