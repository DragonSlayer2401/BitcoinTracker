import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createResearchRoundTechnical,
  serializeRoundDecision,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { createOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import {
  coinbaseFeeds,
  marketAt,
  marketStart,
  observe,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  evaluateRoundOpenings,
  resolveRoundOutcome,
} from '../../utils/roundOpeningEvaluation.utils';

const at = (i) => marketStart + i * openingRoundDurationMs;
const rowAt = (i, step = 0.02) => {
  const round = getOpeningRound(at(i));
  const cutoff = at(i) - 60000;
  const { sample } = observe(coinbaseFeeds(cutoff, 50000, step), cutoff);
  const technical = {
    schemaVersion: 'round-opening-technical-v2',
    modelVersion: 'coinbase-opening-path-v1',
    roundKey: round.key,
    decisionAt: cutoff,
    series: sample.issue.series,
    provenance: sample.issue.provenance,
    anchor: sample.issue.anchor,
    trend: {
      side: step > 0 ? 'UP' : 'DOWN',
      method: 'primary_path_trend',
      targetStartsAt: round.startsAt,
      targetExpiresAt: round.expiresAt,
    },
    pricePaths: { id: 'recorded-paths', primaryPathId: 'recorded-primary' },
  };
  const technicalIssuedAt = cutoff + 500;
  const decision = serializeRoundDecision(round, technical, technicalIssuedAt);
  return {
    opening: { round, technical, decision, technicalObservedAt: cutoff, technicalIssuedAt },
    decisionRecordedAt: decision.issuedAt,
    conflicts: [],
    outcomes: [],
  };
};
const official = (i, result, recordedAt = at(i + 1) + 1000) => {
  const market = {
    ...marketAt(marketStart + 1000, 50000),
    startsAt: at(i),
    expiresAt: at(i + 1),
    status: 'finalized',
    settlementPrice: result === 'yes' ? 50010 : 49990,
    result,
    receivedAt: recordedAt,
  };
  const outcome = getKalshiOutcome(market, recordedAt);
  return {
    source: 'chart_evidence_events',
    contract: getKalshiContract(market),
    outcome,
    recordedAt,
    availableAt: recordedAt,
  };
};
const empty = (i) => ({ opening: { round: getOpeningRound(at(i)) }, outcomes: [] });

it('scores an archived Coinbase trade-only opening and rejects a mismatched instrument', () => {
  const record = rowAt(0);
  const { round, technicalIssuedAt } = record.opening;
  const cutoff = round.startsAt - 60_000;
  const { sample } = observe({}, cutoff);
  const trades = [50_010, 50_000].map((price, i) => ({
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    time: cutoff - 1000 + i * 500,
    price,
    receivedAt: cutoff,
    availableAt: cutoff,
  }));
  const technical = createResearchRoundTechnical(
    round,
    { ...sample, spotTrades: trades },
    null,
    null,
  );
  record.opening.technical = technical;
  record.opening.decision = serializeRoundDecision(round, technical, technicalIssuedAt);
  record.outcomes = [official(0, 'no')];
  const score = () => evaluateRoundOpenings({ rounds: [record], asOf: at(2) });
  expect(score().accuracy).toMatchObject({ n: 1, correct: 1 });
  record.opening.technical = {
    ...technical,
    series: { ...technical.series, instrument: 'ETH-USD' },
  };
  expect(score().coverage.invalid).toBe(1);
});

it('counts each scheduled interval once and pairs the incumbent and baselines on the same resolved original calls', () => {
  const first = rowAt(0);
  first.outcomes = [official(0, 'yes'), official(0, 'yes', at(1) + 3000)];
  first.conflicts = [{ kind: 'technical', observedAt: at(0) }];
  const second = rowAt(1, -0.02);
  second.outcomes = [official(1, 'yes')];
  const third = rowAt(2);
  third.outcomes = [official(2, 'no')];
  const fourth = rowAt(3);
  const missed = empty(4);
  missed.opening.missedAt = at(4);
  const results = evaluateRoundOpenings({
    rounds: [first, second, third, fourth, missed, empty(5)],
    asOf: at(6),
  });
  expect(results.coverage).toMatchObject({
    issued: 4,
    missed: 1,
    missing: 1,
    resolvedIssued: 3,
    unresolvedIssued: 1,
    predictionCoverage: 4 / 6,
    rejectedTechnicalProposals: 1,
  });
  expect(results.accuracy).toEqual({ n: 3, correct: 1, incorrect: 2, accuracy: 1 / 3 });
  expect(results.baselines.alwaysUp).toMatchObject({
    n: 3,
    engineCorrect: 1,
    baselineCorrect: 2,
    wins: 0,
    losses: 1,
    ties: 2,
  });
  expect(results.baselines.alwaysDown.baselineCorrect).toBe(1);
  // The immediately previous contract is still trading at pre-open issuance.
  expect(results.baselines.priorFinalized).toMatchObject({ n: 1, missing: 2, baselineCorrect: 0 });
  expect(results.calibration).toMatchObject({ n: 0, brier: null });
  expect(results.linkage).toMatchObject({ scheduled_contract: 3 });
  expect(results.issueTiming).toMatchObject({ n: 4, meanLeadMs: 59500 });
  const fold = evaluateRoundOpenings({
    priorRounds: [first, second],
    rounds: [third],
    asOf: at(6),
  });
  expect(fold.scheduledRounds).toBe(1);
  expect(fold.baselines.priorFinalized.n).toBe(1);
});

it('quarantines incompatible official labels and exchange identities at their actual receipt cutoffs', () => {
  const record = rowAt(0);
  const first = official(0, 'yes');
  record.outcomes = [first, { ...official(0, 'no', at(2)), availableAt: at(3) }];
  expect(resolveRoundOutcome(record, at(2)).status).toBe('verified');
  expect(resolveRoundOutcome(record, at(3)).status).toBe('conflicting');
  // A later-discovered conflict cannot erase a baseline that was known to a prior fold.
  const current = rowAt(2);
  current.outcomes = [official(2, 'yes')];
  const result = evaluateRoundOpenings({
    priorRounds: [record, empty(1)],
    rounds: [current],
    asOf: at(4),
  });
  expect(result.baselines.priorFinalized).toMatchObject({ n: 1, baselineCorrect: 1 });
  const foreign = { ...first.contract, ticker: 'KXBTC15M-OTHER' };
  const ref = createOpeningReference(
    record.opening.round,
    marketAt(at(0) + 1000, 50000),
    at(0) + 1000,
    at(0) + 2000,
  );
  record.opening.decision = {
    ...record.opening.decision,
    reference: { ...ref, recordedAt: at(0) + 2000 },
  };
  record.outcomes = [first];
  expect(resolveRoundOutcome(record, at(2))).toMatchObject({
    status: 'verified',
    linkage: 'opening_reference',
  });
  record.outcomes = [
    { ...first, contract: foreign, outcome: { ...first.outcome, marketTicker: foreign.ticker } },
  ];
  expect(resolveRoundOutcome(record, at(2)).status).toBe('unmatched');
  record.outcomes = [first];
  record.conflicts = [{ kind: 'reference', observedAt: at(2) }];
  expect(resolveRoundOutcome(record, at(2)).status).toBe('conflicting');
  expect(resolveRoundOutcome(record, at(2) - 1).status).toBe('verified');
  record.outcomes = [{ ...first, recordedAt: first.outcome.confirmedThrough - 1 }];
  expect(resolveRoundOutcome(record, at(2) - 1).status).toBe('unresolved');
});

it('separates late calls, invalid and missing pre-open evidence', () => {
  const review = (rounds) => evaluateRoundOpenings({ rounds, asOf: at(5) });
  const late = rowAt(0);
  late.opening.technicalIssuedAt = at(0);
  late.opening.decision = { ...late.opening.decision, issuedAt: at(0) };
  late.decisionRecordedAt = at(0);
  const invalid = rowAt(1);
  invalid.opening.technical = {
    ...invalid.opening.technical,
    anchor: { ...invalid.opening.technical.anchor, availableAt: at(1) },
  };
  const incomplete = rowAt(2);
  incomplete.opening.decision = null;
  expect(review([late, invalid, incomplete]).coverage).toMatchObject({
    issued: 0,
    late: 1,
    invalid: 1,
    incomplete: 1,
  });
  expect(() => review([empty(0), empty(2)])).toThrow(/consecutive/);
  expect(() => review([empty(0), empty(0)])).toThrow(/consecutive/);
  expect(() => review([empty(5)])).toThrow(/completed/);
});

it('pairs only a genuinely observed momentum comparator and reports single-price and flat tie-breaks individually', () => {
  const sparse = (i, prices) => {
    const record = rowAt(i);
    const { round, technicalIssuedAt } = record.opening;
    const cutoff = round.startsAt - 60_000;
    const candles = prices.map((price, i) => ({
      time: cutoff - (prices.length - i) * 60_000,
      open: price,
      close: price,
      low: price,
      high: price,
      volume: 1,
    }));
    const { sample, structure, observedPrices } = observe(
      { candles, candlesAvailableAt: cutoff },
      cutoff,
    );
    record.opening.technical = createResearchRoundTechnical(
      round,
      sample,
      structure,
      observedPrices,
    );
    record.opening.decision = serializeRoundDecision(
      round,
      record.opening.technical,
      technicalIssuedAt,
    );
    record.outcomes = [official(i, 'no')];
    return record;
  };
  const records = [sparse(0, [50100, 50000]), sparse(1, [50000, 50000]), sparse(2, [50000])];
  const review = evaluateRoundOpenings({ rounds: records, asOf: at(4) });
  expect(review.coverage).toMatchObject({
    issued: 3,
    singleObservationTieUps: 1,
    flatPriceTieUps: 1,
    noUsablePriceRounds: 0,
  });
  expect(review.baselines.recordedMomentum).toMatchObject({
    n: 1,
    missing: 2,
    engineCorrect: 1,
    baselineCorrect: 1,
  });
  const { technical } = records[0].opening;
  const comparison = { ...technical.trend.comparison, availableAt: at(0) };
  records[0].opening.technical = { ...technical, trend: { ...technical.trend, comparison } };
  expect(evaluateRoundOpenings({ rounds: records, asOf: at(4) }).baselines.recordedMomentum.n).toBe(
    0,
  );
});
