/** @jest-environment node */
import {
  assessLivePricePaths,
  createLiveChartSession,
} from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createNextRoundDecision } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import {
  coinbaseFeeds,
  marketAt,
  marketStart,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { getRoundMonitoringEvaluation } from '../../utils/roundMonitoringEvaluation.utils';
import { replayRoundReversals } from '../../utils/roundReversalReplay.utils';
import {
  evaluateRecoveryWarnings,
  readDeliveredRecoveryChecks,
} from '../../utils/recoveryWarningEvaluation.utils';

const round = getOpeningRound(marketStart);
const at = marketStart - 30_000;
const live = createLiveChartSession({ captureTrendPrices: true });
const sample = live({ now: at, marketData: coinbaseFeeds(at, 50_000, 0.02) });
const recordedTechnical = (sample, side) => ({
  schemaVersion: 'round-opening-technical-v2',
  modelVersion: 'coinbase-opening-path-v1',
  roundKey: round.key,
  decisionAt: at,
  provenance: sample.issue.provenance,
  series: sample.issue.series,
  anchor: sample.issue.anchor,
  pricePaths: assessLivePricePaths(sample, sample.structure, null, null, false).pricePaths,
  trend: {
    side,
    method: 'observed_price_trend',
    targetStartsAt: round.startsAt,
    targetExpiresAt: round.expiresAt,
  },
});
const technical = recordedTechnical(sample, 'UP');
const market = marketAt(marketStart, 50_000);
const reference = {
  ...createOpeningReference(round, market, marketStart, marketStart),
  recordedAt: marketStart,
};
const decision = { ...createNextRoundDecision(round, technical, at), reference };
const opening = {
  round,
  technical,
  decision,
  technicalIssuedAt: at,
  technicalObservedAt: at,
  missedAt: null,
  status: 'issued',
};
const asOf = round.expiresAt + 5000;
const outcome = getKalshiOutcome(
  {
    ...market,
    status: 'settled',
    result: 'yes',
    settlementPrice: 50_010,
    settledAt: asOf,
    receivedAt: asOf,
  },
  asOf,
);
const makeRow = (assessments) => ({
  opening,
  decisionRecordedAt: at,
  conflicts: [],
  assessments,
  outcomes: [
    {
      source: 'round_monitoring_assessments',
      recordedAt: asOf,
      availableAt: asOf,
      contract: getKalshiContract(market),
      outcome,
    },
  ],
});
const assessed = (offset, { strongFailure = false, warning = true, distance = -10 } = {}) => {
  const observedAt = round.startsAt + offset;
  return {
    schemaVersion: 'round-monitoring-v1',
    id: round.key + '/assessment/' + observedAt,
    round,
    openingIssuedAt: at,
    openingDecisionAt: at,
    observedAt,
    issuedAt: observedAt + 2,
    thesis: {
      schemaVersion: 'round-thesis-v1',
      observedAt,
      roundKey: round.key,
      sourceId: 'coinbase-btc-usd',
      technicalDecisionAt: at,
      openingDecisionAt: at,
      side: 'UP',
      status: warning ? 'at-risk' : 'viable',
      strongFailure,
      evidence: { price: 50_000 + distance, anchorAt: observedAt, anchorAvailableAt: observedAt },
      recovery: {
        status: 'possible',
        target: 50_000,
        remainingMs: round.expiresAt - observedAt,
        primaryResult: 'YES',
        distanceFromTarget: distance,
        probability: null,
      },
    },
  };
};
const score = (row, cutoff = asOf) => getRoundMonitoringEvaluation({ rounds: [row], asOf: cutoff });

it('scores the delivered Coinbase warning on a Coinbase opening', () => {
  const item = assessed(32_000);
  const risk = {
    version: 'coinbase-minute-close-risk-v1',
    sourceId: 'coinbase-btc-usd',
    side: 'UP',
    observedAt: item.observedAt,
    remainingMs: round.expiresAt - item.observedAt,
    status: 'available',
    reason: 'comparable_coinbase_closes',
    currentPrice: 49000,
    target: 50000,
    sampleCount: 50,
    adverseCount: 50,
    definiteLosses: 50,
    possibleWins: 0,
    adverseProbability: 1,
    adverseProbabilityLowerBound: 0.94,
    anchorAt: item.observedAt - 5000,
    anchorAvailableAt: item.observedAt - 4900,
    oldestWindowAt: at - 1_500_000,
    newestWindowEndAt: at - 30_000,
  };
  Object.assign(item.thesis, {
    sourceId: 'coinbase-btc-usd',
    monitoringMethod: 'coinbase-trade-trend',
    settlementRisk: risk,
  });
  item.thesis.recovery.requirement = { ...risk };
  const row = makeRow([item]);
  expect(score(row).warnings.firstWarning).toMatchObject({ rounds: 1, openingWon: 1 });
  const deliveries = [{ at: item.issuedAt + 250, payload: { assessment: item } }];
  const [check] = readDeliveredRecoveryChecks(row, [item], deliveries);
  expect(check.requirement).toMatchObject({
    status: 'unlikely',
    settlementWarning: true,
    version: risk.version,
    sourceId: risk.sourceId,
  });
});

it('replays warnings with evidence available at publication and scores reversals against settlement', () => {
  const first = assessed(1000);
  const future = assessed(2000);
  const confirmed = assessed(3000, { strongFailure: true });
  for (const point of [first, future, confirmed]) {
    point.thesis.technicalDirection = 'bullish';
    point.thesis.evidence.structureAt = point.observedAt;
  }
  future.thesis.evidence.anchorAvailableAt = future.observedAt + 1;
  confirmed.thesis.status = 'invalidated';
  const row = makeRow([confirmed, future, first]);
  const replay = (cutoff) =>
    replayRoundReversals({ rounds: [row], asOf: cutoff, focusAt: round.startsAt });
  const report = replay(asOf);
  expect(report.sources['coinbase-btc-usd']).toMatchObject({
    calls: 1,
    roundsWithEvidence: 1,
    checks: 3,
    usable: 2,
    unavailableReasons: { recorded_evidence_missing_or_noncausal: 1 },
  });
  expect(report.firstWarning.medianLeadMs).toBe(round.expiresAt - first.issuedAt);
  expect(report.firstReversal).toMatchObject({ rounds: 1, originalWon: 1 });
  expect(replay(asOf - 1).firstReversal).toMatchObject({ rounds: 1, unresolved: 1 });
  expect(
    replayRoundReversals({ rounds: [makeRow([future])], asOf }).sources['coinbase-btc-usd'],
  ).toMatchObject({ roundsWithChecks: 1, roundsWithEvidence: 0 });
});

it('evaluates the linked primary return against subsequent price evidence and censors unobserved returns', () => {
  const adverse = assessed(2000);
  adverse.thesis.evidence.boundaries = [{ projection: { pathId: 'path#reversal' } }];
  const reversal = {
    kind: 'reversal',
    firstAdverseMs: 0,
    firstReturnMs: 1000,
    endsBeyond: false,
    conditionalResult: 'YES',
  };
  const trend = {
    kind: 'trend',
    firstAdverseMs: 0,
    firstReturnMs: null,
    endsBeyond: true,
    conditionalResult: 'YES',
  };
  Object.assign(adverse.thesis.recovery, { pathIssueId: 'path', scenarios: [reversal, trend] });
  const recovered = assessed(3500, { distance: 0 });
  const row = makeRow([adverse, recovered]);
  expect(score(row).recovery.primaryReturn).toMatchObject({
    predictedReturn: 1,
    witnessedHits: 1,
    accuracy: null,
  });
  adverse.thesis.evidence.boundaries[0].projection.pathId = 'path#trend';
  expect(score(row).recovery.primaryReturn).toMatchObject({
    predictedNoReturn: 1,
    witnessedMisses: 1,
  });
  expect(score(makeRow([adverse])).recovery.primaryReturn).toMatchObject({
    censored: 1,
    witnessedMisses: 0,
  });
  adverse.thesis.evidence.boundaries.push({ projection: { pathId: 'other#trend' } });
  expect(score(row).recovery.primaryReturn.missingPrediction).toBe(1);
});

it('scores first warnings and adverse recovery once per original round, at its actual publication and outcome times', () => {
  expect(decision.side).toBe('UP');
  const favorable = assessed(2000, { warning: false, distance: 10 });
  const adverse = assessed(3000);
  const returned = assessed(4000, { distance: 0 });
  const row = makeRow([returned, adverse, JSON.parse(JSON.stringify(adverse)), favorable]);
  const result = score(row);
  expect(result.coverage).toMatchObject({
    originalCalls: 1,
    monitoredRounds: 1,
    acceptedAssessments: 3,
    duplicateAssessments: 1,
  });
  expect(result.warnings.firstWarning).toMatchObject({ rounds: 1, resolved: 1, openingWon: 1 });
  expect(result.recovery).toMatchObject({
    adverseRounds: { rounds: 1 },
    nonAdverseThenAdverseObserved: 1,
    witnessedReturn: 1,
    returnUnobserved: 0,
    byStatusAtFirstAdverse: { possible: { openingWon: 1 } },
    primarySettlement: { resolved: 1, correct: 1 },
  });
  expect(score(row, asOf - 1).recovery.adverseRounds).toMatchObject({
    rounds: 1,
    resolved: 0,
    unresolved: 1,
  });
  expect(score(makeRow([adverse])).recovery).toMatchObject({
    witnessedReturn: 0,
    returnUnobserved: 1,
    returnAccuracy: null,
  });
});

it('ignores retired positions in an older warning and rejects conflicting warning evidence', () => {
  const early = assessed(1000);
  const legacy = { ...early, positions: [{ action: 'SELL UP' }] };
  const wrong = { ...assessed(2000), openingDecisionAt: at + 2 };
  const result = score(makeRow([early, legacy, wrong]));
  expect(result.coverage).toMatchObject({
    monitoredRounds: 1,
    duplicateAssessments: 1,
    excludedAssessments: 1,
  });
  expect(result.warnings.firstWarning).toMatchObject({ rounds: 1, openingWon: 1 });
  expect(result).not.toHaveProperty('exits');
  const conflicting = { ...early, thesis: { ...early.thesis, status: 'viable' } };
  expect(score(makeRow([early, conflicting])).coverage).toMatchObject({
    monitoredRounds: 0,
    conflictingTrajectories: 1,
  });
});

it('censors a same-timestamp revision and a price observed before the adverse forecast reached the user', () => {
  const first = assessed(2000);
  const revised = assessed(3000, { distance: 10 });
  revised.thesis.evidence.anchorAt = first.observedAt;
  const delayed = assessed(4000, { distance: 10 });
  delayed.thesis.evidence.anchorAt = first.issuedAt - 1;
  const row = makeRow([first, revised, delayed]);
  expect(score(row).recovery).toMatchObject({ witnessedReturn: 0, returnUnobserved: 1 });
  expect(() => getRoundMonitoringEvaluation({ rounds: [row, row], asOf })).toThrow(/consecutive/);
});

it('treats touching the target as a return from a DOWN-side price excursion', () => {
  const downward = createLiveChartSession({ captureTrendPrices: true });
  const sample = downward({ now: at, marketData: coinbaseFeeds(at, 50_000, -0.02) });
  const technical = recordedTechnical(sample, 'DOWN');
  const decision = { ...createNextRoundDecision(round, technical, at), reference };
  expect(decision.side).toBe('DOWN');
  const prior = assessed(5000, { distance: 0 });
  const adverse = assessed(20_000, { distance: 1 });
  const retouch = assessed(22_000, { distance: 0 });
  const row = makeRow([prior, adverse, retouch]);
  row.opening = { ...opening, decision, technical };
  for (const assessment of row.assessments) assessment.thesis.side = 'DOWN';
  expect(score(row).recovery).toMatchObject({
    adverseRounds: { rounds: 1 },
    nonAdverseThenAdverseObserved: 1,
    witnessedReturn: 1,
  });
});
