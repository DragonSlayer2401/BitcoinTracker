import { createForecastPresentationTracker } from '../../utils/forecastPresentation.utils';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';

// Synthetic prices exercise the production dashboard input shape and calculation path.
const market = (target = 50000) =>
  createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: target }),
    roundingRuleEvidence: null,
  });
const contract = market();
const asOf = contract.receivedAt;
const makeBenchmark = (at, prices) => ({
  source: 'CF Benchmarks BRTI',
  status: 'live',
  available: true,
  receivedAt: at,
  samples: prices.map((price, index) => ({ price, time: at - (prices.length - 1 - index) * 1000 })),
});
const request = (overrides = {}) => ({
  asOf,
  contract,
  marketAvailableAt: asOf,
  benchmarkAvailableAt: asOf,
  benchmark: makeBenchmark(asOf, [50001]),
  ...overrides,
});
const issued = (at, version = 'synthetic-incumbent') => ({
  available: true,
  target: contract.target,
  expiresAt: contract.expiresAt,
  outcomeDefinition: contract.outcomeDefinition,
  modelVersion: version,
  aboveProbability: 0.37,
  belowProbability: 0.63,
  researchExperiment: {
    capturedAt: at,
    marketTicker: contract.ticker,
    production: { modelId: null },
  },
  pressure: { applied: true, adjustmentPercentagePoints: -1.75 },
  derivatives: { applied: false, adjustmentPercentagePoints: 0 },
  kalshi: {
    marketTicker: contract.ticker,
    referenceSource: 'cf-brti',
    observedSampleCount: 10,
    expectedSettlementAverage: 49999,
    settlementLowerBound: 49990,
    settlementUpperBound: 50014,
  },
});

it('keeps independent horizon, chart and source evidence identical across target, incumbent and absent contract', () => {
  const benchmark = makeBenchmark(
    asOf,
    Array.from({ length: 610 }, (_, i) => 50001 + 3 * Math.sin(i / 15)),
  );
  const tracker = createForecastPresentationTracker();
  const first = tracker.observe(request({ benchmark, incumbent: issued(asOf) }));
  const higher = createForecastPresentationTracker().observe(
    request({
      benchmark,
      contract: market(52000),
      incumbent: { ...issued(asOf), aboveProbability: 1, belowProbability: 0 },
    }),
  );
  const noContract = createForecastPresentationTracker().observe(
    request({ benchmark, contract: null }),
  );
  const sameCutoff = tracker.observe(
    request({ contract: null, benchmark: makeBenchmark(asOf, [1]) }),
  );
  for (const other of [higher, noContract, sameCutoff]) {
    expect(other.horizons).toEqual(first.horizons);
    expect(other.frames).toEqual(first.frames);
    expect(other.feeds).toEqual(first.feeds);
  }
  expect(higher.position.side).toBe('DOWN');
  expect(noContract.position.side).toBeNull();
  expect(first.horizons.map((item) => item.horizonSeconds)).toEqual([
    15, 30, 60, 120, 180, 300, 360, 540, 720, 900,
  ]);
  expect(first.coverage).toEqual({ issued: 0, scheduled: 10 });
  expect(
    first.horizons.every(
      (horizon) =>
        horizon.probabilities === null &&
        horizon.meanDisplacement === null &&
        horizon.modelUsed === false,
    ),
  ).toBe(true);
  const frame = first.frames[0];
  expect(frame.regime).not.toBeNull();
  expect(frame.pivots.length).toBeGreaterThan(0);
  expect(frame.zones.length).toBeGreaterThan(0);
  expect(frame.indicators.relativeVolume5To30.reason).toBe('source_has_no_volume');
  expect(JSON.stringify(first).length).toBeLessThan(96 * 1024);
});

it('preserves earliest observed chart vintages on repolls and quarantines an ambiguous changed second', () => {
  const tracker = createForecastPresentationTracker();
  const prices = Array.from({ length: 130 }, (_, i) => 50000 + i);
  const initial = tracker.observe(request({ benchmark: makeBenchmark(asOf, prices) }));
  const secondAt = asOf + 1000;
  const second = tracker.observe(
    request({
      asOf: secondAt,
      benchmarkAvailableAt: secondAt,
      benchmark: makeBenchmark(secondAt, [...prices, 50130]),
    }),
  );
  expect(second.frames[0].revised).toBe(false);
  expect(second.frames[0].availableAt).toBe(initial.frames[0].availableAt);
  const thirdAt = secondAt + 1000;
  const revised = tracker.observe(
    request({
      asOf: thirdAt,
      benchmarkAvailableAt: thirdAt,
      benchmark: makeBenchmark(thirdAt, [1, 50131]),
    }),
  );
  expect(revised.quality.exclusions.conflicting_observations).toBe(1);
  expect(initial.position.reference.price).toBe(50129);
  expect(() => tracker.observe(request())).toThrow(/chronologically/);
});

it('expires stale index references, identifies proxy quotes and restores the original feed after reconnection', () => {
  const tracker = createForecastPresentationTracker();
  const initial = tracker.observe(request());
  const later = asOf + 6000;
  const quote = { time: later, receivedAt: later, price: 50100, bid: 50099, ask: 50101 };
  const stale = tracker.observe(request({ asOf: later, ticker: quote, tickerAvailableAt: later }));
  expect(stale.position).toMatchObject({
    reference: { sourceId: 'coinbase-btc-usd' },
    side: null,
    reason: 'spot_proxy_only',
  });
  expect(stale.horizons.every((h) => h.reasons.includes('stale_price'))).toBe(true);
  expect(stale.feeds[0]).toMatchObject({ available: false, sourceAgeMs: 6000, receiptAgeMs: 6000 });
  const live = later + 1000;
  const recovery = tracker.observe(
    request({ asOf: live, benchmarkAvailableAt: live, benchmark: makeBenchmark(live, [49999]) }),
  );
  expect(recovery.position).toMatchObject({
    side: 'DOWN',
    reference: { sourceId: 'cf-brti', eventAt: live },
  });
  expect(initial.position.side).toBe('UP');
});

it('dates transport loss independently of retained price age and clears it on a later successful response', () => {
  const tracker = createForecastPresentationTracker();
  const first = request();
  tracker.observe(first);
  const outageAt = asOf + 2000;
  const before = tracker.observe({ ...first, asOf: asOf + 1000, benchmarkErrorAt: outageAt });
  expect(before.feeds[0]).toMatchObject({ available: true, transportStatus: 'live' });
  const failure = tracker.observe({ ...first, asOf: outageAt, benchmarkErrorAt: outageAt });
  expect(failure.feeds[0]).toMatchObject({
    available: true,
    transportStatus: 'request_failed',
    transportObservedAt: outageAt,
    sourceAgeMs: 2000,
  });
  const expired = tracker.observe({ ...first, asOf: asOf + 7000, benchmarkErrorAt: outageAt });
  expect(expired.feeds[0]).toMatchObject({
    available: false,
    reason: 'benchmark_request_failed',
    sourceAgeMs: 7000,
  });
  const unavailableAt = asOf + 9000;
  const unavailable = tracker.observe(
    request({
      asOf: unavailableAt,
      benchmarkErrorAt: outageAt,
      benchmarkAvailableAt: unavailableAt,
      benchmark: { ...makeBenchmark(unavailableAt, []), available: false, status: 'unavailable' },
    }),
  );
  expect(unavailable.feeds[0]).toMatchObject({
    available: false,
    reason: 'benchmark_unavailable',
    transportStatus: 'unavailable',
    sourceAgeMs: 9000,
  });
  const restoredAt = asOf + 11000;
  const restored = tracker.observe(
    request({
      asOf: restoredAt,
      benchmarkErrorAt: outageAt,
      benchmarkAvailableAt: restoredAt,
      benchmark: makeBenchmark(restoredAt, [50002]),
    }),
  );
  expect(restored.feeds[0]).toMatchObject({
    available: true,
    reason: null,
    transportStatus: 'live',
    sourceAgeMs: 0,
  });
});

it('rejects future arrivals, unscoped feeds, clock inversions and receipt-less benchmark readings', () => {
  const read = (overrides) => createForecastPresentationTracker().observe(request(overrides));
  for (const candidate of [
    { benchmarkAvailableAt: asOf + 1 },
    { benchmarkAvailableAt: null },
    { benchmark: { ...makeBenchmark(asOf, [50120]), source: 'Other venue' } },
    { benchmark: makeBenchmark(asOf + 1000, [50120]) },
    {
      benchmark: {
        ...makeBenchmark(asOf, [50120]),
        samples: [{ time: asOf + 1000, price: 50120 }],
      },
    },
  ])
    expect(read(candidate).position.reference).toBeNull();
  expect(read({ marketAvailableAt: asOf + 1 }).position.target).toBeNull();
  expect(read({ benchmark: makeBenchmark(asOf, [49999.995]) }).position).toMatchObject({
    side: null,
    reason: 'reference_precision_unverified',
  });
  expect(read({ benchmark: makeBenchmark(asOf, [49999.998]) }).position.side).toBe('UP');
  expect(read({ asOf: contract.expiresAt }).position).toMatchObject({
    remainingMs: 0,
    side: null,
    reason: 'outside_contract_window',
  });
});

it('retains a published upcoming schedule while waiting for its target and a cached schedule during a refresh failure', () => {
  const beforeOpen = contract.startsAt - 30_000;
  const pending = createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: null }),
    now: beforeOpen,
  });
  const tracker = createForecastPresentationTracker();
  const snapshot = tracker.observe(
    request({ asOf: beforeOpen, contract: pending, marketAvailableAt: beforeOpen }),
  );
  expect(snapshot.ticker).toBe(pending.ticker);
  expect(snapshot.position).toMatchObject({
    target: null,
    side: null,
    cushion: null,
    remainingMs: 930000,
    reason: 'awaiting_official_target',
  });
  expect(snapshot.settlement.shadow.contractTicker).toBeNull();
  const reconnecting = tracker.observe(request({ hasContractError: true }));
  expect(reconnecting.ticker).toBe(contract.ticker);
  expect(reconnecting.position).toMatchObject({
    target: contract.target,
    side: null,
    remainingMs: 540000,
    reason: 'contract_refresh_failed',
  });
  expect(reconnecting.settlement.shadow.contractTicker).toBeNull();
  const invalid = tracker.observe(
    request({ contract: { ...pending, expiresAt: pending.expiresAt + 5000 } }),
  );
  expect(invalid.ticker).toBeNull();
  expect(invalid.position.remainingMs).toBeNull();
});

it('preserves the served incumbent at its own cutoff while keeping its observations out of the V2 settlement window', () => {
  const cutoff = contract.expiresAt - 10_000;
  const tracker = createForecastPresentationTracker();
  const inputs = request({
    asOf: cutoff,
    benchmarkAvailableAt: cutoff,
    benchmark: makeBenchmark(cutoff, Array(60).fill(50001)),
    incumbent: issued(cutoff),
  });
  const snapshot = tracker.observe(inputs);
  expect(snapshot.position.side).toBe('UP');
  expect(snapshot.settlement).toMatchObject({
    incumbent: {
      available: true,
      side: 'DOWN',
      asOf: cutoff,
      probabilityYes: 0.37,
      modelUsed: false,
      observedSampleCount: 10,
      pressureAdjustments: [{ sourceId: 'coinbase-btc-usd', percentagePoints: -1.75 }],
      expectedSettlement: 49999,
    },
    servedSource: 'incumbent',
    disagreesWithPosition: true,
    shadow: {
      status: 'unavailable',
      probabilityYes: null,
      observedSampleCount: 0,
      missingElapsedSampleCount: 50,
      futureSampleCount: 10,
    },
    jointPathReason: 'no_joint_path_model',
  });
  const earlier = tracker.observe({ ...inputs, incumbent: issued(cutoff - 1) });
  expect(earlier.settlement.incumbent).toMatchObject({ asOf: cutoff - 1, available: true });
  expect(earlier.settlement.disagreesWithPosition).toBeNull();
  expect(
    tracker.observe({ ...inputs, incumbent: issued(cutoff + 1) }).settlement.incumbent
      .probabilityYes,
  ).toBeNull();
  const learned = tracker.observe({
    ...inputs,
    incumbent: { ...issued(cutoff), learning: { applied: true, modelId: 'fixture-learned' } },
  });
  expect(learned.settlement.incumbent).toMatchObject({
    modelUsed: true,
    pressureAdjustments: [],
    modelId: 'fixture-learned',
    expectedSettlement: null,
    settlementInterval: null,
  });
});
