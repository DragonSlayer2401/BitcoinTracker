import {
  evaluateDownContinuation,
  evaluateDownContinuationCohorts,
} from '../../utils/downContinuationEvaluation.utils';

const call = (live, downContinuation, midpointOnly, outcome, high, low, complete) => ({
  liveModelVersion: 'coinbase-opening-path-v1',
  recordedSide: live,
  comparison: {
    downContinuation: { side: downContinuation },
    liveMidpointOnly: { side: midpointOnly },
  },
  outcome,
  prices: { high_yes_micros: high, low_yes_micros: low, complete },
});

it('counts all side changes and compares each candidate on pairs with known verdicts for that target', () => {
  const rows = [
    call('DOWN', 'UP', 'DOWN', 'UP', 850000, 150001, 1),
    call('DOWN', 'UP', 'DOWN', 'DOWN', 849999, 150000, 1),
    call('DOWN', 'UP', 'DOWN', 'DOWN', 850000, 150000, 0),
    call('DOWN', 'UP', 'DOWN', null, 849999, 150000, 0),
    call('UP', 'UP', 'DOWN', 'UP', 500000, 200000, 1),
  ];
  const version = 'coinbase-observed-support-up-v1';
  const missing = { ...rows[0], liveModelVersion: version, comparison: null };
  const midpointOnly = { ...missing, comparison: { liveMidpointOnly: { side: 'UP' } } };
  const report = evaluateDownContinuation([...rows, missing, midpointOnly]);
  expect(report.byLiveModelVersion[rows[0].liveModelVersion]).toMatchObject({
    issuedCalls: 5,
    tradeEvidenceBySide: {
      UP: { correct: 2, incorrect: 2, pending: 1 },
      DOWN: { correct: 3, incorrect: 2, pending: 0 },
    },
    downContinuation: {
      changed: 4,
      official: { rounds: 4, pending: 1, changed: 3, corrected: 1, spoiled: 2 },
      traded85c: {
        rounds: 4,
        pending: 1,
        changed: 3,
        incumbent: { correct: 2 },
        candidate: { correct: 2 },
        corrected: 1,
        spoiled: 1,
      },
    },
    midpointOnly: {
      changed: 1,
      official: { corrected: 0, spoiled: 1 },
      traded85c: { rounds: 5, pending: 0, corrected: 0, spoiled: 0 },
    },
  });
  expect(report.byLiveModelVersion[version]).toMatchObject({
    issuedCalls: 2,
    downContinuation: {
      pairedCalls: 0,
      missingPreOpenComparisons: 2,
      changed: null,
      official: { corrected: null },
    },
    midpointOnly: { pairedCalls: 1, missingPreOpenComparisons: 1, changed: 1 },
  });
  expect(report.overall).toMatchObject({
    issuedCalls: 7,
    downContinuation: { pairedCalls: 5, missingPreOpenComparisons: 2, changed: 4 },
    midpointOnly: { pairedCalls: 6, missingPreOpenComparisons: 1, changed: 2 },
  });
});

it('keeps missing evidence out of the DOWN score without excluding midpoint calls or feeding old results into fresh rounds', () => {
  const gap = (version, side, reason) => {
    const row = call('DOWN', side, 'UP', 'UP', 850000, 300000, 1);
    row.comparison.downContinuation = {
      modelVersion: version,
      side,
      confirmation: { reason },
    };
    return row;
  };
  const current = 'coinbase-down-continuation-v2';
  const earlier = 'coinbase-down-continuation-v1';
  const noReceipt = {
    ...call('DOWN', 'UP', 'UP', 'UP', 850000, 300000, 1),
    readiness: { lastReason: null, waitMs: 30 },
    comparison: null,
  };
  const report = evaluateDownContinuationCohorts(
    [
      gap(earlier, 'UP', 'stale_completed_closes'),
      gap(current, null, 'insufficient_completed_closes'),
      gap(current, null, 'stale_latest_price'),
      noReceipt,
    ],
    [],
  );
  expect(report.fresh.overall).toMatchObject({
    issuedCalls: 3,
    timing: { immediateCalls: 1, retriedCalls: 0, unknownCalls: 2, retryWaitMs: null },
    downContinuation: {
      missingPreOpenComparisons: 1,
      missingEvidence: 2,
      confirmationReasons: { insufficient_completed_closes: 1, stale_latest_price: 1 },
      pairedCalls: 0,
      changed: null,
      official: { rounds: 0, corrected: null },
      traded85c: { rounds: 0, corrected: null },
    },
    midpointOnly: { pairedCalls: 2, changed: 2, official: { corrected: 2 } },
  });
  expect(report.legacy.overall).toMatchObject({
    issuedCalls: 1,
    downContinuation: { missingEvidence: 1, pairedCalls: 0 },
    midpointOnly: { pairedCalls: 1 },
  });
});

it('separates complete charts without patterns from missed data deadlines', () => {
  const { fresh } = evaluateDownContinuationCohorts(
    [],
    [
      { instrumented: true, reason: 'no_supporting_chart_pattern' },
      { instrumented: true, reason: 'missing_chart_history' },
    ],
  );
  expect(fresh.noSupportingPattern).toBe(1);
  expect(fresh.missedDeadline).toBe(1);
  expect(fresh.missedByReason).toEqual({ missing_chart_history: 1 });
});

it('keeps unconfirmed trade misses pending after close, even with a known official winner', () => {
  const rows = [
    { ...call('DOWN', 'UP', 'DOWN', 'UP', 849999, 150000, 0), closed: true },
    { ...call('DOWN', 'UP', 'DOWN', null, 840000, 160000, 0), closed: false },
    { ...call('DOWN', 'UP', 'DOWN', null, 850000, 150000, 0), closed: true },
  ];
  const { overall } = evaluateDownContinuation(rows);
  expect(overall.missingTradeEvidenceAfterClose).toBe(1);
  expect(overall.downContinuation).toMatchObject({
    changed: 3,
    official: { rounds: 1, pending: 2, pendingAfterClose: 1, corrected: 1, spoiled: 0 },
    traded85c: {
      rounds: 1,
      pending: 2,
      pendingAfterClose: 1,
      incumbent: { correct: 1 },
      candidate: { correct: 1 },
      corrected: 0,
      spoiled: 0,
    },
  });
});
