import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  assessLivePricePaths,
  createLiveChartSession,
} from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import {
  createOpeningDecision,
  createOpeningTechnical,
  getOpeningRound,
} from '../../utils/roundOpening.utils';
import { assessRoundThesis, withPreviousRoundThesis } from '../../utils/roundThesis.utils';
import { matchesOpeningReference } from '../../utils/roundRecovery.utils';
import { marketAt, marketStart, indexFeeds, observe } from '../helpers/openingFixtures';

const round = getOpeningRound(marketStart);
const original = (sign = 1, target = 50000) => {
  const { sample, structure } = observe(indexFeeds(marketStart, 50000, sign * 0.02));
  const technical = createOpeningTechnical(round, sample, structure);
  const decision = createOpeningDecision(
    round,
    technical,
    marketAt(marketStart, target),
    marketStart,
    marketStart,
  );
  return { round, technical, decision, technicalIssuedAt: marketStart };
};
const atTime = (opening, sign, knots) => {
  // The original fifteen-minute prefix is the same in both sessions. Subsequent
  // independently received seconds trace the specified price movements.
  const at = marketStart + knots.at(-1)[0] * 1000;
  const valueAt = (time) => {
    const s = (time - marketStart) / 1000;
    if (s <= 0) return 50000 + s * sign * 0.02;
    let last = [0, 0];
    for (const knot of knots) {
      if (s <= knot[0])
        return (
          50000 + sign * (last[1] + ((knot[1] - last[1]) * (s - last[0])) / (knot[0] - last[0]))
        );
      last = knot;
    }
    throw Error('Missing fixture price');
  };
  const feeds = indexFeeds(at);
  for (const row of feeds.presentationBenchmark.samples)
    row.price = Number(valueAt(row.time).toFixed(2));
  for (const row of feeds.chartReferenceBatch.rows) row.value = valueAt(row.time).toFixed(2);
  const chart = createLiveChartSession();
  const sample = chart({ now: at, marketData: feeds });
  const observedPrices = chart.getObservedPrices();
  const structure = createTechnicalStructureTracker().observe(observedPrices);
  const market = marketAt(at, opening.decision.reference.target);
  const { pricePaths, pathSettlement } = assessLivePricePaths(sample, structure, market, at, false);
  return {
    opening,
    issue: sample.issue,
    structure,
    observedPrices,
    market,
    pricePaths,
    pathSettlement,
    marketAvailableAt: at,
    observedAt: at,
    previous: null,
  };
};

describe.each([
  { sign: 1, side: 'UP', direction: 'bullish', role: 'support' },
  { sign: -1, side: 'DOWN', direction: 'bearish', role: 'resistance' },
])('$side technical monitoring', ({ sign, side, direction, role }) => {
  let opening, level, edge;
  beforeAll(() => {
    opening = original(sign);
    level = opening.technical.pricePaths.boundaries.find((b) => b.role === role);
    edge = ((role === 'support' ? level.lower : level.upper) - 50000) * sign;
  });
  it('distinguishes one adverse close, a failed reclaim, and a recovered opening boundary', () => {
    const openingBefore = JSON.stringify(opening);
    const first = [[60, edge - 3]];
    const failed = [...first, [90, edge + 2], [120, edge - 5], [180, edge - 10]];
    const initial = assessRoundThesis(atTime(opening, sign, first));
    expect(initial).toMatchObject({
      side,
      technicalDirection: direction,
      status: 'at-risk',
      strongFailure: false,
    });
    const c = assessRoundThesis({ ...atTime(opening, sign, failed), previous: initial });
    expect(c).toMatchObject({
      side,
      technicalDirection: direction,
      status: 'invalidated',
      strongFailure: true,
      previousStatus: 'at-risk',
      evidence: { sustained: true, failedRetest: true },
      recovery: { probability: null, futureSlotCount: 60, observedSlotCount: 0 },
    });
    expect(c.evidence.boundaries.find((b) => b.role === role)).toMatchObject({
      openingVersion: level.version,
      consecutiveOutside: 3,
      failedReclaim: true,
      failedReclaimAt: marketStart + 120000,
    });
    expect(assessRoundThesis(atTime(opening, sign, [...failed, [181, edge + 2]]))).toMatchObject({
      status: 'at-risk',
      reason: 'awaiting_confirmed_reclaim',
      strongFailure: false,
    });
    const recovered = assessRoundThesis({
      ...atTime(opening, sign, [...failed, [240, edge + 2]]),
      previous: c,
    });
    expect(recovered).toMatchObject({
      status: 'viable',
      reason: 'opening_boundary_reclaimed',
      strongFailure: false,
      previousStatus: 'invalidated',
    });
    expect(recovered.evidence.boundaries.find((b) => b.role === role)).toMatchObject({
      consecutiveOutside: 0,
      breached: false,
      reclaimedAt: marketStart + 240000,
    });
    expect(JSON.stringify(opening)).toBe(openingBefore);
  });
  it('requires observed closed bars and independent confirmation, ignoring wicks, gaps and later receipts', () => {
    const input = atTime(opening, sign, [
      [60, edge - 5],
      [80, edge - 7],
      [120, edge - 8],
    ]);
    const width = level.intervalSeconds;
    const bars = input.observedPrices.snapshot.bars;
    const withBars = (rows) => ({
      ...input,
      observedPrices: {
        ...input.observedPrices,
        snapshot: { ...input.observedPrices.snapshot, bars: { ...bars, [width]: rows } },
      },
    });
    const late = bars[width].map((bar) => ({ ...bar, availableAt: input.observedAt + 1 }));
    expect(assessRoundThesis(withBars(late))).toMatchObject({
      strongFailure: false,
      evidence: { sustained: false },
    });
    const gap = bars[width].filter((bar) => bar.endAt !== marketStart + 60000);
    expect(assessRoundThesis(withBars(gap))).toMatchObject({
      strongFailure: false,
      evidence: { sustained: false },
    });
    const recoveredWick = assessRoundThesis(
      atTime(opening, sign, [
        [30, edge - 10],
        [60, edge + 3],
      ]),
    );
    expect(recoveredWick).toMatchObject({ strongFailure: false, evidence: { sustained: false } });
  });
});

it('tracks the original technical direction separately when the target implies the opposite side', () => {
  const opening = original(1, 50100);
  const input = atTime(opening, 1, [
    [60, -40],
    [90, -5],
    [120, -45],
    [180, -50],
  ]);
  expect(assessRoundThesis(input)).toMatchObject({
    status: 'invalidated',
    technicalDirection: 'bullish',
    side: 'DOWN',
    strongFailure: false,
    recovery: { status: 'favorable', probability: null },
  });
});

it('uses separate formation geometry and a confirmed opposing break immediately, while a developing pattern only raises risk', () => {
  const opening = original();
  const input = atTime(opening, 1, [[60, -40]]);
  const at = input.observedAt;
  const interval = opening.technical.pricePaths.frameIntervalSeconds;
  const withPattern = (state, overrides = {}) => {
    const pattern = {
      id: 'independent-short',
      version: 2,
      state,
      bias: 'bearish',
      intervalSeconds: interval,
      geometryIssuedAt: marketStart,
      updatedAt: at,
      expiresAt: at + 60000,
      source: { ...input.issue.series, provenance: input.issue.provenance },
      breakEndAt: at,
      breakAvailableAt: at,
      geometryQuality: 1,
      objectives: { bearish: 49800 },
      levels: { lower: 49998, upper: 50001 },
      breakDirection: state === 'confirmed' ? 'bearish' : null,
      breakLevels: { lower: 49998, upper: 50001 },
      ...overrides,
    };
    const structure = {
      ...input.structure,
      timeframes: input.structure.timeframes.map((frame) =>
        frame.intervalSeconds === interval
          ? { ...frame, formations: [...frame.formations, pattern] }
          : frame,
      ),
    };
    return assessRoundThesis({ ...input, structure });
  };
  expect(withPattern('developing')).toMatchObject({
    status: 'at-risk',
    strongFailure: false,
    evidence: { opposingFormation: { id: 'independent-short', state: 'developing' } },
  });
  expect(withPattern('confirmed')).toMatchObject({
    status: 'invalidated',
    strongFailure: true,
    evidence: {
      opposingFormation: { id: 'independent-short', state: 'confirmed' },
      sustained: false,
    },
  });
  expect(withPattern('confirmed', { breakAvailableAt: at + 1 })).toMatchObject({
    strongFailure: false,
    evidence: { opposingFormation: null },
  });
  expect(
    withPattern('confirmed', { source: { ...input.issue.series, sourceId: 'coinbase-btc-usd' } }),
  ).toMatchObject({ strongFailure: false, evidence: { opposingFormation: null } });
});

it('preserves conditional return times and window readings for mixed outcomes while withholding unsupported odds', () => {
  const opening = original();
  const input = atTime(opening, 1, [
    [30, -1],
    [60, 0.2],
  ]);
  const result = assessRoundThesis(input);
  expect(result.recovery).toMatchObject({
    status: 'possible',
    remainingMs: 840000,
    futureSlotCount: 60,
    observedSlotCount: 0,
    probability: null,
  });
  expect(result.recovery.scenarios.length).toBe(input.pricePaths.paths.length);
  expect(result.evidence.boundaries.every((level) => level.projection?.probability === null)).toBe(
    true,
  );
  const partial = atTime(opening, 1, [[865, -1]]);
  expect(assessRoundThesis(partial).recovery).toMatchObject({
    remainingMs: 35000,
    observedSlotCount: 25,
    futureSlotCount: 35,
  });
  const wrongTimes = [...partial.pathSettlement.futureTimes];
  wrongTimes[0] = wrongTimes[1];
  expect(
    assessRoundThesis({
      ...partial,
      pathSettlement: { ...partial.pathSettlement, futureTimes: wrongTimes },
    }).recovery.status,
  ).toBe('unavailable');
  const future = partial.pathSettlement.observedSlots.map((slot) => ({
    ...slot,
    availableAt: partial.observedAt + 1,
  }));
  expect(
    assessRoundThesis({
      ...partial,
      pathSettlement: { ...partial.pathSettlement, observedSlots: future },
    }).recovery.status,
  ).toBe('unavailable');
});

it('follows the original chart pattern identity separately from the independent price path', () => {
  const opening = original();
  const input = atTime(opening, 1, [[60, -1]]);
  const interval = opening.technical.pricePaths.frameIntervalSeconds;
  const pattern = {
    id: 'round-chart-geometry',
    state: 'developing',
    firstDetectedAt: marketStart - 60000,
    updatedAt: marketStart,
    expiresAt: round.expiresAt,
  };
  const chart = opening.technical.chart;
  const frozen = {
    ...opening,
    technical: {
      ...opening.technical,
      chart: {
        ...chart,
        roundHorizon: { ...chart.roundHorizon, intervalSeconds: interval, primaryPattern: pattern },
        timeframes: chart.timeframes.map((row) =>
          row.intervalSeconds === interval ? { ...row, formations: [pattern] } : row,
        ),
      },
    },
  };
  const current = { ...pattern, state: 'invalidated', updatedAt: input.observedAt };
  const withPattern = (changed) =>
    assessRoundThesis({
      ...input,
      opening: frozen,
      issue: {
        ...input.issue,
        timeframes: input.issue.timeframes.map((row) =>
          row.intervalSeconds === interval ? { ...row, formations: [changed] } : row,
        ),
      },
    });
  expect(withPattern(current).evidence.openingChartFormations).toMatchObject({
    primary: { id: pattern.id, openingState: 'developing', currentState: 'invalidated' },
    changes: expect.arrayContaining([
      expect.objectContaining({ id: pattern.id, currentState: 'invalidated' }),
    ]),
  });
  expect(
    withPattern({ ...current, firstDetectedAt: marketStart }).evidence.openingChartFormations
      .primary.currentState,
  ).toBeNull();
  expect(
    withPattern({ ...current, updatedAt: input.observedAt + 1 }).evidence.openingChartFormations
      .primary.currentState,
  ).toBeNull();
});

it('links an independently computed assessment to the preceding eligible committed record', () => {
  const opening = original(),
    input = atTime(opening, 1, [[60, -1]]);
  const current = assessRoundThesis(input);
  const prior = { ...current, observedAt: marketStart + 1000, status: 'at-risk' };
  const linked = withPreviousRoundThesis(current, prior);
  expect(linked).toEqual(assessRoundThesis({ ...input, previous: prior }));
  expect(linked.evidence).toBe(current.evidence);
  expect(current.previousStatus).toBe(null);
  for (const other of [
    null,
    { ...prior, roundKey: 'other' },
    { ...prior, technicalDecisionAt: null },
    { ...prior, openingDecisionAt: null },
    { ...prior, observedAt: current.observedAt },
  ])
    expect(withPreviousRoundThesis(linked, other).previousStatus).toBe(null);
  for (const late of [
    { ...linked, observedAt: round.expiresAt },
    { ...linked, technicalDecisionAt: null },
  ])
    expect(withPreviousRoundThesis(late, prior).previousStatus).toBe(null);
});

it('withholds mismatched sources, rounds, price cutoffs, and future evidence', () => {
  const opening = original();
  const input = atTime(opening, 1, [
    [60, -40],
    [90, -5],
    [120, -45],
    [180, -50],
  ]);
  for (const bad of [
    { observedAt: round.expiresAt },
    { observedAt: marketStart - 1 },
    { opening: { ...opening, round: { ...round, key: 'another-round' } } },
    { pricePaths: { ...input.pricePaths, decisionAt: marketStart } },
    { issue: { ...input.issue, series: { ...input.issue.series, sourceId: 'coinbase-btc-usd' } } },
    { structure: { ...input.structure, decisionAt: input.observedAt + 1 } },
    { opening: { ...opening, technicalIssuedAt: input.observedAt + 1 } },
  ]) {
    expect(assessRoundThesis({ ...input, ...bad })).toMatchObject({
      status: 'unavailable',
      strongFailure: false,
      recovery: { status: 'unavailable' },
    });
  }
  for (const bad of [
    { market: marketAt(input.observedAt, 51000) },
    { marketAvailableAt: input.observedAt + 1 },
    { pathSettlement: { ...input.pathSettlement, decisionAt: marketStart } },
    { opening: { ...opening, decision: { ...opening.decision, issuedAt: input.observedAt + 1 } } },
  ]) {
    expect(assessRoundThesis({ ...input, ...bad })).toMatchObject({
      strongFailure: false,
      recovery: { status: 'unavailable' },
    });
  }
});

it('accepts the received final result with the same verified terms and withholds when those terms change', () => {
  const opening = original();
  const at = round.expiresAt + 1000;
  const market = {
    ...marketAt(at, 50000),
    status: 'finalized',
    result: 'yes',
    settlementPrice: 50001,
  };
  const outcome = getKalshiOutcome(market, at);
  expect(outcome?.result).toBe('yes');
  expect(matchesOpeningReference(opening, market, at, at)).toBe(true);
  expect(
    assessRoundThesis({ opening, market, observedAt: at, marketAvailableAt: at, outcome }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'round_settled',
    strongFailure: false,
    recovery: { remainingMs: 0 },
  });
  expect(matchesOpeningReference(opening, { ...market, status: 'determined' }, at, at)).toBe(false);
  const sources = market.specification.sources.map((row) =>
    row.id === 'kalshi-contract-terms'
      ? { ...row, documentVersion: 'different-rule-version' }
      : row,
  );
  expect(
    matchesOpeningReference(
      opening,
      { ...market, specification: { ...market.specification, sources } },
      at,
      at,
    ),
  ).toBe(false);
});
