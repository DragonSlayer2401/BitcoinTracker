/** @jest-environment node */
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createRoundPressureCapture } from '@/services/coinbase/roundPressure.service';
import { createCoinbaseStream } from '@/services/coinbase/stream/coinbaseStream.service';
import { reviewRoundEvidence } from '../../utils/roundReviewEvidence.utils';

jest.mock('server-only', () => ({}));
const round = getOpeningRound(Date.UTC(2026, 11, 5, 10));
const cutoff = round.startsAt - 50_000;
const opening = {
  round,
  technicalIssuedAt: cutoff + 10,
  decision: { issuedAt: cutoff + 10, side: 'UP' },
  technical: {
    decisionAt: cutoff,
    series: { sourceId: 'coinbase-btc-usd' },
    thesis: { supporting: ['bullish trend'] },
    chart: {},
  },
};
const assess = (minute, status, reason, extra = {}) => {
  const observedAt = round.startsAt + minute * 60_000;
  return {
    schemaVersion: 'round-monitoring-v1',
    round,
    id: round.key + '/assessment/' + observedAt,
    observedAt,
    issuedAt: observedAt + 100,
    openingDecisionAt: opening.decision.issuedAt,
    openingIssuedAt: opening.technicalIssuedAt,
    thesis: {
      schemaVersion: 'round-thesis-v1',
      roundKey: round.key,
      technicalDirection: 'bullish',
      side: 'UP',
      status,
      reason,
      sourceId: 'coinbase-btc-usd',
      observedAt,
      technicalDecisionAt: cutoff,
      openingDecisionAt: opening.decision.issuedAt,
      evidence: {
        price: 100,
        anchorAt: observedAt,
        anchorAvailableAt: observedAt,
        structureAt: observedAt,
        ...extra,
      },
    },
  };
};
const review = (assessments, officialSide, options = {}) =>
  reviewRoundEvidence({
    assessments,
    officialSide,
    asOf: round.expiresAt + 60_000,
    opening,
    ...options,
  });

it('records verified aggressive executions and their contemporaneous large-trade thresholds and depth', () => {
  const capture = createRoundPressureCapture();
  const startsAt = round.startsAt - 4 * 60_000;
  let clock = startsAt;
  let socket;
  class FixtureSocket {
    constructor() {
      socket = this;
    }
    send = () => {};
    close = () => {};
  }
  const stream = createCoinbaseStream({
    WebSocketImpl: FixtureSocket,
    captureExecutions: true,
    now: () => clock,
    onUpdate: capture.accept,
  });
  const send = (message) =>
    socket.onmessage({ data: JSON.stringify({ product_id: 'BTC-USD', ...message }) });
  try {
    stream.start();
    socket.onopen();
    send({
      type: 'subscriptions',
      channels: ['matches', 'heartbeat', 'ticker', 'level2_batch'].map((name) => ({
        name,
        product_ids: ['BTC-USD'],
      })),
    });
    send({ type: 'snapshot', bids: [['49999', '3']], asks: [['50001', '2']] });
    for (let second = 0; second <= 240; second++) {
      clock = startsAt + second * 1000;
      const time = new Date(clock).toISOString();
      const id = second + 1;
      send({ type: 'l2update', time, changes: [['buy', '49999', '3']] });
      send({
        type: 'match',
        time,
        trade_id: id,
        price: second === 240 ? '49900' : '50000',
        size: second === 240 ? '2' : '0.01',
        side: 'buy',
      });
      send({ type: 'heartbeat', time, last_trade_id: id });
      capture.accept(stream.getSnapshot(clock));
    }
    const observed = assess(0, 'viable', 'opening_structure_holds');
    observed.marketPressure = capture.read(clock);
    expect(review([observed], 'UP').shock.afterCall).toMatchObject({
      endAt: clock,
      thresholdBps: 5,
      description: 'exceptional selling pressure',
      tradeCount: 15,
      classifiedCount: 15,
      largeCount: 1,
      buyBtc: 0,
      largest: {
        id: 241,
        side: 'sell',
        time: clock,
        receivedAt: clock,
        size: 2,
        thresholdBtc: 0.15000000000000002,
      },
      depth: { bidBtc: 3, askBtc: 2, receivedAt: clock },
    });
  } finally {
    stream.stop();
  }
});

it('uses the first receipt for contrary evidence and the actual publication for warning lead on both outcomes', () => {
  const brokeAt = round.startsAt + 4 * 60_000;
  const breakAvailableAt = brokeAt + 500;
  const supported = assess(1, 'viable', 'opening_structure_holds');
  const later = assess(6, 'invalidated', 'corroborated_structural_failure', {
    boundaries: [{ role: 'support', brokeAt, breakAvailableAt }],
  });
  const loss = review([later, supported, later], 'DOWN');
  expect(loss.classifications).toContain('later-reversal');
  expect(loss.firstContrary).toMatchObject({
    reason: 'Opening support broke',
    observedAt: breakAvailableAt,
  });
  expect(loss.warning).toMatchObject({
    status: 'helpful',
    usableChecks: 2,
    issuedAt: later.issuedAt,
    remainingMs: 9 * 60_000 - 100,
  });
  expect(loss).not.toHaveProperty('earlyExit');
  expect(review([supported, later], 'UP').warning.status).toBe('false-warning');
  expect(review([supported, later], null).warning.status).toBe('unresolved');
});

it('separates ordinary losses from missing, noncausal, and sparse monitoring', () => {
  const checks = Array.from({ length: 15 }, (_, i) =>
    assess(i + 0.1, 'viable', 'opening_structure_holds'),
  );
  expect(review(checks, 'DOWN')).toMatchObject({
    classifications: ['ordinary-mistake'],
    warning: { status: 'missed' },
    shock: { status: 'unknown' },
  });
  expect(review(checks, 'UP').warning.status).toBe('quiet');
  expect(review(checks, null, { outcomeStatus: 'conflicting' })).toMatchObject({
    classifications: ['data-failure', 'insufficient-evidence'],
    warning: { status: 'unresolved' },
  });
  expect(review([checks[0]], 'DOWN').warning.status).toBe('unknown');
  const invalid = assess(3, 'invalidated', 'corroborated_structural_failure', {
    anchorAvailableAt: round.expiresAt,
  });
  const failed = assess(7, 'unavailable', 'missing_monitoring_issue');
  expect(review([invalid, failed], 'DOWN')).toMatchObject({
    classifications: ['data-failure', 'insufficient-evidence'],
    firstContrary: null,
    warning: { status: 'unknown' },
  });
  expect(review(checks, 'UP', { issueStatus: 'late' })).toMatchObject({
    warning: { status: 'unknown' },
    firstContrary: null,
  });
});

it('records the first opposing chart separately from the later Coinbase close warning', () => {
  const chart = assess(4, 'deteriorating', 'opposing_formation');
  const warning = assess(8, 'unavailable', 'missing_monitoring_structure');
  chart.thesis.settlementRisk = {
    status: 'unavailable',
    reason: 'insufficient_comparable_coinbase_windows',
  };
  warning.thesis.evidence = null;
  warning.thesis.settlementRisk = {
    version: 'coinbase-minute-close-risk-v1',
    sourceId: 'coinbase-btc-usd',
    sampleCount: 50,
    adverseCount: 47,
    definiteLosses: 47,
    possibleWins: 3,
    side: 'UP',
    status: 'available',
    reason: 'comparable_coinbase_closes',
    currentPrice: 99,
    observedAt: warning.observedAt,
    remainingMs: round.expiresAt - warning.observedAt,
    anchorAt: warning.observedAt,
    anchorAvailableAt: warning.observedAt,
    oldestWindowAt: round.startsAt - 3_600_000,
    newestWindowEndAt: round.startsAt - 60_000,
    adverseProbability: 0.94,
    adverseProbabilityLowerBound: 0.84,
  };
  expect(review([chart, warning], 'DOWN')).toMatchObject({
    firstContrary: { observedAt: chart.observedAt, reason: 'opposing formation' },
    warning: {
      status: 'helpful',
      issuedAt: warning.issuedAt,
      reason: 'Estimated chance of an unfavorable Coinbase close was 94%.',
    },
  });
  expect(review([warning], 'DOWN').firstContrary).toBeNull();
});

const pressure = (
  endAt,
  capturedAt,
  { up = false, aligned = true, gap = false, sizeBps = 10 } = {},
) => {
  const capture = createRoundPressureCapture();
  let startPrice = 100;
  const samples = Array.from({ length: 13 }, (_, i) => {
    const endPrice = startPrice * Math.exp((i === 12 ? sizeBps * (up ? 1 : -1) : 1) / 10_000);
    const row = {
      startAt: endAt - (13 - i) * 15_000,
      endAt: endAt - (12 - i) * 15_000,
      startPrice,
      endPrice,
      buyBtc: up === aligned ? 9 : 1,
      sellBtc: up === aligned ? 1 : 9,
      tradeCount: 8,
      classifiedCount: 8,
      largeCount: 1,
      largest: {
        id: 25,
        time: endAt - 600,
        receivedAt: endAt - 500,
        side: up ? 'buy' : 'sell',
        size: 2,
        thresholdBtc: 1,
      },
    };
    startPrice = endPrice;
    return row;
  });
  capture.accept({
    status: 'live',
    quality: {},
    liquidity: { available: true, snapshotAt: capturedAt, depth: { 10: { bidBtc: 2, askBtc: 3 } } },
    flow: {
      impact: {
        asOf: capturedAt,
        confirmedThrough: endAt,
        bucketSeconds: 15,
        available: true,
        samples: gap ? samples.slice(1) : samples,
      },
    },
  });
  return capture.read(capturedAt);
};

it('compares the same fixed size-and-speed threshold on wins and losses and preserves aggressor, large trade and depth evidence', () => {
  const previous = round.startsAt - 60_000;
  const before = pressure(previous, previous + 3000);
  const observed = assess(3, 'viable', 'opening_structure_holds');
  observed.marketPressure = pressure(observed.observedAt - 15_000, observed.observedAt - 14_500, {
    up: true,
    aligned: false,
  });
  const options = {
    opening: { ...opening, technical: { ...opening.technical, marketPressure: before } },
  };
  const won = review([observed], 'UP', options);
  const lost = review([observed], 'DOWN', options);
  expect(won.shock).toEqual(lost.shock);
  expect(won.shock).toMatchObject({
    status: 'detected',
    checkedWindows: 1,
    totalWindows: 60,
    beforeCall: {
      description: 'exceptional selling pressure',
      thresholdBps: 5,
      buyBtc: 1,
      sellBtc: 9,
      largest: { size: 2 },
      depth: { basisPoints: 10, askBtc: 3 },
    },
    afterCall: { description: 'exceptional upward price move' },
  });
  expect(won.firstContrary.observedAt).toBe(previous + 3000);
  const justBelow = pressure(previous, previous + 3000, { sizeBps: 4.99 });
  expect(
    review([], 'UP', {
      opening: { ...opening, technical: { ...opening.technical, marketPressure: justBelow } },
    }).shock.beforeCall,
  ).toBeNull();
});

it('preserves cutoff-straddling, delayed, incomplete and post-close evidence without inventing a warning', () => {
  const observed = assess(1, 'viable', 'opening_structure_holds');
  observed.marketPressure = pressure(round.startsAt - 60_000, round.startsAt);
  expect(review([observed], 'UP').shock).toMatchObject({
    beforeCall: null,
    afterCall: null,
    lateReceipt: { description: 'exceptional selling pressure' },
  });
  observed.marketPressure = pressure(round.startsAt - 45_000, round.startsAt);
  expect(review([observed], 'UP').shock).toMatchObject({
    beforeCall: null,
    afterCall: null,
    straddlingCall: { endAt: round.startsAt - 45_000 },
  });
  observed.marketPressure = pressure(round.startsAt, round.startsAt + 1000, { gap: true });
  expect(review([observed], 'DOWN').shock).toMatchObject({ status: 'unknown', checkedWindows: 0 });
  const closing = {
    ...assess(16, 'invalidated', 'corroborated_structural_failure'),
    outcome: { result: 'no' },
  };
  closing.marketPressure = pressure(round.expiresAt, round.expiresAt + 1000);
  expect(review([closing], 'DOWN', { asOf: closing.issuedAt })).toMatchObject({
    shock: { afterCall: { description: 'exceptional selling pressure' } },
    warning: { status: 'unknown' },
    firstContrary: null,
  });
});
