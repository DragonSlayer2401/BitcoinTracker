/** @jest-environment node */
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import {
  createNextRoundDecision,
  createNextRoundTechnical,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import {
  indexFeeds,
  marketAt,
  marketStart,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { getRoundMonitoringEvaluation } from '../../utils/roundMonitoringEvaluation.utils';

const round = getOpeningRound(marketStart);
const at = marketStart - 30_000;
const live = createLiveChartSession({ captureTrendPrices: true });
const sample = live({ now: at, marketData: indexFeeds(at, 50_000, 0.02) });
const technical = createNextRoundTechnical(round, sample, null, live.getObservedPrices());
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
const makeRow = (assessments, fills = []) => ({
  opening,
  decisionRecordedAt: at,
  conflicts: [],
  assessments,
  fills,
  outcomes: [
    {
      source: 'round_monitoring',
      recordedAt: asOf,
      availableAt: asOf,
      contract: getKalshiContract(market),
      outcome,
    },
  ],
});
const quote = (time, net, quantity) => ({
  version: 'round-position-economics-v1',
  quantity,
  netExitProceeds: net,
  grossExitProceeds: net + 0.02,
  fees: 0.02,
  slippagePerContract: 0.01,
  fills: [{ price: (net + 0.02) / quantity, quantity }],
  validUntil: time + 250,
  bookReceivedAt: time - 10,
  feeCheckedAt: time - 10,
  reason: null,
});
const assessed = (
  offset,
  { net = 0.6, sell = false, warning = true, distance = -10, stale = false } = {},
) => {
  const observedAt = round.startsAt + offset;
  const positions = ['advisor', 'paper', null].map((account) => {
    const positionId = account ? 'held-position' : null;
    const quantity = account ? 2 : 1;
    const economics = quote(observedAt, net * quantity, quantity);
    return {
      schemaVersion: 'round-position-v1',
      account,
      positionId,
      fillId: account && 'buy:execution',
      intentAt: round.startsAt,
      fillAt: round.startsAt + 100,
      side: 'UP',
      holdingStatus: account ? 'held' : 'hypothetical',
      quantity,
      availableQuantity: quantity,
      basis: account ? 'simulated' : 'hypothetical',
      evidenceStatus: 'available',
      observedAt,
      id: JSON.stringify([round.key, account, positionId, 'UP']),
      economics: stale ? { ...economics, validUntil: observedAt + 1 } : economics,
      action: sell ? 'SELL UP' : 'HOLD — ELEVATED RISK',
    };
  });
  return {
    schemaVersion: 'round-monitoring-v1',
    id: round.key + '/assessment/' + observedAt,
    round,
    openingIssuedAt: at,
    openingDecisionAt: at,
    observedAt,
    issuedAt: observedAt + 2,
    positions,
    thesis: {
      schemaVersion: 'round-thesis-v1',
      observedAt,
      roundKey: round.key,
      sourceId: 'cf-brti',
      technicalDecisionAt: at,
      openingDecisionAt: at,
      side: 'UP',
      status: warning ? 'at-risk' : 'viable',
      strongFailure: sell,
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
const sale = (id = 'sell') => ({
  account: 'advisor',
  intent: {
    id,
    policyId: 'advisor-v2',
    action: 'sell',
    side: 'yes',
    quantity: 2,
    positionId: 'held-position',
    contract: getKalshiContract(market),
    evaluatedAt: marketStart + 4000,
  },
  event: {
    id: id + ':execution',
    contract: getKalshiContract(market),
    action: 'sell',
    kind: 'fill',
    policyId: 'advisor-v2',
    adviceId: id,
    side: 'yes',
    quantity: 1,
    positionId: 'held-position',
    recordedAt: marketStart + 4500,
    fills: [{ quantity: 1, price: 0.6 }],
    proceeds: 0.6,
    netProceeds: 0.58,
    fee: 0.02,
  },
});
const score = (row, cutoff = asOf) => getRoundMonitoringEvaluation({ rounds: [row], asOf: cutoff });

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

it('pairs the first SELL and first warning at the quantities actually quoted and keeps realized partial fills independent', () => {
  const first = assessed(1000, { net: 0.5 });
  const second = assessed(2000, { net: 0.65, sell: true });
  const duplicateSell = assessed(3000, { net: 0.9, sell: true });
  const fill = sale();
  const report = score(
    makeRow([second, duplicateSell, first], [fill, JSON.parse(JSON.stringify(fill))]),
  ).exits;
  expect(report.advisor.firstSell).toMatchObject({
    candidates: 1,
    paired: 1,
    units: 2,
    wonAtSettlement: 1,
    feesDollars: 0.02,
    netExitDollars: 1.3,
    holdPayoutDollars: 2,
    forfeitedPayoutDollars: 0.7,
    differenceDollars: -0.7,
  });
  expect(report.advisor.firstWarning).toMatchObject({ netExitDollars: 1, differenceDollars: -1 });
  expect(report.advisor.bothPolicies).toEqual({
    pairedPositions: 1,
    units: 2,
    sellMinusWarningDollars: 0.3,
  });
  expect(report.paper.positionsObserved).toBe(1);
  expect(report.hypothetical.firstSell).toMatchObject({
    paired: 1,
    units: 1,
    netExitDollars: 0.65,
  });
  expect(report.realizedAdvisorSales).toMatchObject({
    paired: 1,
    units: 1,
    distinctPositions: 1,
    feesDollars: 0.02,
    netExitDollars: 0.58,
    differenceDollars: -0.42,
  });
});

it('retains an unpriced first signal and excludes mismatched openings, stale books and contradictory snapshots', () => {
  const early = assessed(1000, { sell: true, stale: true });
  const later = assessed(2000, { sell: true });
  const wrong = { ...assessed(3000), openingDecisionAt: at + 2 };
  const duplicate = { ...early, positions: [] };
  const row = makeRow([early, later, wrong]);
  const result = score(row);
  expect(result.coverage.excludedAssessments).toBe(1);
  expect(result.exits.advisor.firstSell).toMatchObject({
    candidates: 1,
    unpriced: 1,
    paired: 0,
    differenceDollars: null,
  });
  expect(score({ ...row, assessments: [early, duplicate, later] }).coverage).toMatchObject({
    monitoredRounds: 0,
    conflictingTrajectories: 1,
  });
  const fill = sale();
  const changed = { ...fill, event: { ...fill.event, netProceeds: 0.52 } };
  expect(score(makeRow([], [fill, changed])).exits.realizedAdvisorSales).toMatchObject({
    paired: 0,
    excludedRecords: 1,
  });
  const unsecured = { ...opening, decision: { ...decision, reference: null } };
  expect(score({ ...row, opening: unsecured }).exits.advisor.firstWarning.paired).toBe(0);
});

it('recognizes after-cost loss avoidance and counts a monitor-confirmed execution only when its recorded identity matches', () => {
  const fill = sale();
  const first = assessed(2000, { sell: true });
  const witness = assessed(5000);
  Object.assign(witness.positions[0], {
    holdingStatus: 'exited',
    action: 'EXITED',
    quantity: 0,
    exitFillId: fill.event.id,
    exitFillAt: fill.event.recordedAt,
  });
  const row = makeRow([first, witness], [fill]);
  row.outcomes[0].outcome = getKalshiOutcome(
    {
      ...market,
      status: 'settled',
      result: 'no',
      settlementPrice: 49_990,
      receivedAt: asOf,
      settledAt: asOf,
    },
    asOf,
  );
  const scores = score(row);
  expect(scores.exits.advisor.firstSell).toMatchObject({
    beneficial: 1,
    premature: 0,
    avoidedLossDollars: 1.2,
    holdPayoutDollars: 0,
  });
  expect(scores.exits.realizedAdvisorSales).toMatchObject({
    beneficial: 1,
    avoidedLossDollars: 0.58,
    fillsSeenByMonitor: 1,
  });
  expect(scores.recovery.primarySettlement).toMatchObject({ resolved: 1, correct: 0, accuracy: 0 });
  witness.positions[0].exitFillId = 'different-sale:execution';
  expect(score(row).exits.realizedAdvisorSales.fillsSeenByMonitor).toBe(0);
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

it('prices the first elevated position action even when the structural thesis is still viable', () => {
  const first = assessed(1000, { warning: false, stale: true });
  const second = assessed(2000);
  const scores = score(makeRow([first, second]));
  expect(scores.warnings.firstWarning.rounds).toBe(1);
  expect(scores.exits.advisor.firstWarning).toMatchObject({
    candidates: 1,
    unpriced: 1,
    paired: 0,
  });
});

it('treats touching the target as a return from a DOWN-side price excursion and rejects a quote beyond its original receipt lifetime', () => {
  const downward = createLiveChartSession({ captureTrendPrices: true });
  const sample = downward({ now: at, marketData: indexFeeds(at, 50_000, -0.02) });
  const technical = createNextRoundTechnical(round, sample, null, downward.getObservedPrices());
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
  const stale = assessed(45_000, { sell: true });
  for (const position of stale.positions)
    position.economics.bookReceivedAt = stale.observedAt - 20_000;
  expect(score(makeRow([stale])).exits.advisor.firstSell).toMatchObject({
    candidates: 1,
    paired: 0,
    unpriced: 1,
  });
});
