import {
  marketStart,
  marketAt,
  indexFeeds,
  coinbaseFeeds,
  observe,
} from '../helpers/openingFixtures';
import {
  getOpeningRound,
  createOpeningTechnical,
  createOpeningDecision,
} from '../../utils/roundOpening.utils';

const round = getOpeningRound(marketStart);

it('keeps the observed range and boundary versions when a flat opening has no movement scale', () => {
  const { sample, structure } = observe(indexFeeds(marketStart, 50000, 0));
  const technical = createOpeningTechnical(round, sample, structure);
  expect(technical).toMatchObject({
    pricePaths: { status: 'unavailable', reason: 'unavailable_movement_scale' },
    dataQuality: { pathReason: 'unavailable_movement_scale', resolutionMs: expect.any(Number) },
    observedStructure: {
      scale: 0,
      observedRange: { lower: 50000, upper: 50000, availableAt: marketStart },
      formation: null,
      boundaries: [
        { role: 'support', lower: 50000, version: 1 },
        { role: 'resistance', upper: 50000, version: 1 },
      ],
    },
  });
  expect(
    createOpeningDecision(round, technical, marketAt(marketStart, 49999), marketStart, marketStart),
  ).toMatchObject({ side: 'PASS', reason: 'unavailable_movement_scale', probability: null });
});

it('compares the rounded primary closing average, retains opposing scenarios and leaves probability unestimated', () => {
  const { sample, structure } = observe(indexFeeds(marketStart));
  const technical = createOpeningTechnical(round, sample, structure);
  const decide = (target) =>
    createOpeningDecision(
      round,
      technical,
      marketAt(marketStart, target),
      marketStart,
      marketStart,
    );
  const reference = decide(49_900);
  const tied = decide(Number(reference.roundedAverage));
  expect(tied).toMatchObject({
    side: 'UP',
    reason: 'primary_path_closing_average',
    probability: null,
  });
  const { lower, upper } = reference.scenarioAverageRange;
  const between = decide(Number(((lower + upper) / 2).toFixed(2)));
  expect(between.alternativeOutcomesDisagree).toBe(true);
  expect(new Set(between.scenarios.map((scenario) => scenario.result))).toEqual(
    new Set(['YES', 'NO']),
  );
  const primary = between.scenarios.find(
    (scenario) => scenario.pathId === technical.pricePaths.primaryPathId,
  );
  expect(between.side).toBe(primary.result === 'YES' ? 'UP' : 'DOWN');
});

it('preserves the original lack of direction even when all remaining scenarios imply the same side', () => {
  const { sample, structure } = observe(indexFeeds(marketStart));
  const churn = {
    ...sample,
    issue: {
      ...sample.issue,
      forecasts: sample.issue.forecasts.map((row) => ({
        ...row,
        confirmationStatus: 'contradicted',
      })),
    },
  };
  const technical = createOpeningTechnical(round, churn, structure);
  expect(technical.pricePaths).toMatchObject({ status: 'available', primaryPathId: null });
  const decision = createOpeningDecision(
    round,
    technical,
    marketAt(marketStart, 49_900),
    marketStart,
    marketStart,
  );
  expect(decision).toMatchObject({
    reason: 'conflicting_or_unresolved_direction',
    side: 'PASS',
    expectedSettlement: null,
    probability: null,
  });
  expect(decision.scenarios.every((scenario) => scenario.result === 'YES')).toBe(true);
});

it('uses one source-independent 15-minute schedule through rollover and rejects invalid clocks', () => {
  expect(getOpeningRound(round.expiresAt - 1)).toEqual(round);
  expect(getOpeningRound(round.expiresAt)).toEqual({
    key: expect.not.stringMatching(round.key),
    startsAt: round.expiresAt,
    expiresAt: round.expiresAt + 900000,
  });
  for (const at of [null, NaN, 1.5, -1, 8640000000000000]) expect(getOpeningRound(at)).toBeNull();
});

it('attaches an official reference to the original BRTI closing-average paths on either side', () => {
  const { sample, structure } = observe(indexFeeds(marketStart));
  const technical = createOpeningTechnical(round, sample, structure);
  expect(technical).toMatchObject({
    roundKey: round.key,
    decisionAt: marketStart,
    series: { sourceId: 'cf-brti' },
    anchorReceipt: { observedAt: marketStart, receivedAt: marketStart, availableAt: marketStart },
    thesis: { outlook: 'bullish', primaryPathId: expect.any(String) },
  });
  expect(Number(technical.anchorReceipt.value)).toBe(50000);
  const before = JSON.stringify(technical);
  const call = (at, target) =>
    createOpeningDecision(round, technical, marketAt(at, target), at, at);
  const up = call(marketStart, 49_900);
  const down = call(marketStart, 50_100);
  expect(up).toMatchObject({
    side: 'UP',
    reason: 'primary_path_closing_average',
    probability: null,
    technicalDecisionAt: marketStart,
    reference: {
      ticker: expect.any(String),
      target: 49900,
      availableAt: marketStart,
      receivedAt: marketStart,
    },
    referenceTiming: 'available_at_open',
    referenceDelayMs: 0,
  });
  expect(down.side).toBe('DOWN');
  expect(down.expectedSettlement).toBe(up.expectedSettlement);
  expect(up.expectedSettlementDisplacement).toBe(up.expectedSettlement - technical.anchor.price);
  const refAt = round.expiresAt - 25_000;
  const market = marketAt(refAt, 49_900);
  const issuedAt = refAt + 3_000;
  const late = createOpeningDecision(round, JSON.parse(before), market, refAt, issuedAt);
  expect(late).toMatchObject({
    side: 'UP',
    issuedAt,
    remainingMs: 22_000,
    expectedSettlement: up.expectedSettlement,
    technicalDecisionAt: marketStart,
    referenceTiming: 'received_after_open',
    referenceDelayMs: refAt - marketStart,
    scenarios: up.scenarios,
  });
  expect(late.scenarios.length).toBe(technical.pricePaths.paths.length);
  expect(Object.isFrozen(technical.pricePaths.paths[0].points)).toBe(true);
  expect(Object.isFrozen(late.reference)).toBe(true);
  expect(JSON.stringify(technical)).toBe(before);
  expect(createOpeningDecision(round, technical, market, refAt, refAt - 1)).toBeNull();
  const inconsistentReceipt = { ...market, receivedAt: market.specification.receivedAt - 1 };
  expect(createOpeningDecision(round, technical, inconsistentReceipt, refAt, refAt)).toBeNull();
  const premature = {
    ...market,
    receivedAt: marketStart - 1,
    specification: { ...market.specification, receivedAt: marketStart - 1 },
  };
  expect(
    createOpeningDecision(round, technical, premature, marketStart - 1, marketStart),
  ).toBeNull();
  expect(createOpeningDecision(round, technical, market, refAt, round.expiresAt)).toBeNull();
  expect(createOpeningDecision(round, technical, null, marketStart, marketStart)).toBeNull();
  expect(
    createOpeningDecision(round, technical, { ...market, rulesVerified: false }, refAt, refAt),
  ).toBeNull();
  expect(
    createOpeningDecision(
      round,
      technical,
      { ...market, startsAt: marketStart + 900000 },
      refAt,
      refAt,
    ),
  ).toBeNull();
  const otherFeed = observe(indexFeeds(refAt, 48_000, -0.25), refAt);
  expect(createOpeningTechnical(round, otherFeed.sample, otherFeed.structure)).toBeNull();
});

it('keeps a provisional spot-only thesis and freezes a PASS with its first verified reference', () => {
  const { sample, structure } = observe(coinbaseFeeds());
  const technical = createOpeningTechnical(round, sample, structure);
  expect(technical).toMatchObject({
    series: { sourceId: 'coinbase-btc-usd' },
    pricePaths: { status: 'available' },
    anchorReceipt: null,
  });
  const decision = createOpeningDecision(
    round,
    technical,
    marketAt(marketStart, 49_900),
    marketStart,
    marketStart,
  );
  expect(decision).toMatchObject({
    side: 'PASS',
    reason: 'spot_index_basis_unverified',
    expectedSettlement: null,
    probability: null,
  });
});

it('distinguishes a missed opening from a recorded opening with unavailable exact index evidence', () => {
  const feeds = indexFeeds(marketStart);
  const cold = observe({ ...feeds, benchmarkAvailableAt: marketStart + 1 });
  expect(createOpeningTechnical(round, cold.sample, cold.structure)).toBeNull();
  const { sample, structure } = observe({ ...feeds, chartReferenceBatch: null });
  expect(
    createOpeningTechnical(round, sample, { ...structure, decisionAt: marketStart + 1 }),
  ).toBeNull();
  const technical = createOpeningTechnical(round, sample, structure);
  expect(technical).toMatchObject({
    dataQuality: { anchorReceiptReason: 'chart_anchor_receipt_unavailable' },
    pricePaths: { status: 'available' },
  });
  const at = marketStart + 5_000;
  const decision = createOpeningDecision(round, technical, marketAt(at, 10), at, at);
  expect(decision).toMatchObject({
    side: 'PASS',
    reason: 'chart_anchor_receipt_unavailable',
    scenarios: [],
    expectedSettlement: null,
  });
});
