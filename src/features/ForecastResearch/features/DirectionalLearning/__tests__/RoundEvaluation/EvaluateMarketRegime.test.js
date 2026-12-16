import {
  evaluateRegimeFolds,
  summarizeRecordedMonitoring,
  summarizeRecordedRegimes,
} from '../../utils/marketRegimeEvaluation.utils';
import {
  readRegimeMinutes,
  readRegimeMonitoring,
  replayRegimeHistory,
} from '../../utils/marketRegimeReplay.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { REGIME_TRIALS, REGIME_ABLATIONS } from '../../utils/marketRegimeTrials.config';

const minute = 60_000;
const startsAt = Date.UTC(2026, 5, 14, 12);
const cutoff = startsAt - minute;
const barAt = (index) => {
  const endAt = cutoff + (index - 605) * minute;
  const close = 50_000 + index;
  return {
    startAt: endAt - minute,
    endAt,
    open: close - 1,
    high: close + 0.25,
    low: close - 1.25,
    close,
    availableAt: endAt,
  };
};
const bars = Array.from({ length: 606 }, (_, i) => barAt(i));
const opening = {
  startsAt,
  cutoff,
  version: 'previous',
  outcome: 'UP',
  outcomeAt: startsAt + 16 * minute,
  calls: { recorded: 'DOWN' },
  monitoring: { covered: true, warning: true, reversal: true, earlySale: true },
  technical: {
    series: { construction: 'native-minutes' },
    decisionAt: cutoff,
    anchor: { eventAt: cutoff, price: bars.at(-1).close },
    pricePaths: { primaryPathId: 'path', paths: [{ id: 'path', kind: 'trend_down' }] },
    chart: { roundHorizon: { status: 'issued', horizonSeconds: 900, expectedPrice: 50_620 } },
    trend: {
      method: 'primary_path_trend',
      targetStartsAt: startsAt,
      projectedOpen: 50_604,
      projectedEndpoint: 50_590,
      endpointElapsedMs: 900_000,
      side: 'DOWN',
    },
  },
};

it('replays the same two archived projections without future minutes, amendments or new directional votes', () => {
  const report = replayRegimeHistory([opening], [...bars, { ...barAt(606), close: 1, low: 1 }]);
  const previous = report.byVersion.previous;
  expect(report.paired).toBe(1);
  expect(previous.byRegimeAll.bullish).toMatchObject({ rounds: 1, corrected: 1, spoiled: 0 });
  expect(previous.folds).toEqual([]);
  expect(previous.standardAll).toEqual(
    replayRegimeHistory([opening], bars).byVersion.previous.standardAll,
  );
  expect(opening.calls).toEqual({ recorded: 'DOWN' });
});

it('separates late cache receipts and never fills a gap or accepts a revised anchor', () => {
  const delayed = bars.map((bar, i) => (i === 100 ? { ...bar, availableAt: cutoff + 1 } : bar));
  expect(replayRegimeHistory([opening], delayed)).toMatchObject({
    paired: 0,
    excluded: { unavailableAtCutoff: 1 },
  });
  expect(replayRegimeHistory([opening], delayed, { reconstructed: true })).toMatchObject({
    provenance: 'reconstructed-minute-closes',
    paired: 1,
  });
  expect(
    replayRegimeHistory(
      [opening],
      bars.filter((_, i) => i !== 100),
    ).excluded.warming,
  ).toBe(1);
  const revised = [...bars.slice(0, -1), { ...bars.at(-1), close: 50_604 }];
  expect(
    replayRegimeHistory([opening], revised, { reconstructed: true }).excluded.revisedClose,
  ).toBe(1);
  expect(() => replayRegimeHistory([opening], [...bars, bars.at(-1)])).toThrow(/time-ordered/);
});

it('prefers the linked pre-open minute sample and excludes late or mismatched receipts even when the cache is complete', () => {
  const round = getOpeningRound(startsAt);
  const technical = {
    ...opening.technical,
    schemaVersion: 'round-opening-technical-v2',
    provenance: 'original-recording',
    roundKey: round.key,
    series: { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' },
    trend: { ...opening.technical.trend, observationCount: 16 },
    marketRegime: { barCount: bars.length },
  };
  const regimeMinutes = bars.map(({ startAt, availableAt, open, high, low, close }) => [
    startAt,
    availableAt,
    open,
    high,
    low,
    close,
  ]);
  const comparison = {
    schemaVersion: 'opening-guards-v1',
    roundKey: round.key,
    decisionAt: cutoff,
    incumbent: {
      ...technical.trend,
      rule: technical.trend.method,
      sourceId: technical.series.sourceId,
      anchor: technical.anchor,
      primaryPathId: 'path',
    },
    regimeMinutes,
  };
  const receipt = (overrides = {}, payload = comparison) =>
    readRegimeMinutes(
      {
        comparison: JSON.stringify(payload),
        opening_hash: 'hash',
        issued_at: cutoff + 2,
        ...overrides,
      },
      { technical, round, decision: { issuedAt: cutoff + 1 } },
      'hash',
    );
  const stored = { ...opening, technical, regimeMinutes: receipt() };
  const report = replayRegimeHistory([stored], []);
  expect(report).toMatchObject({ paired: 1, savedMinutePairs: 1 });
  expect(report.byVersion.previous.standardAll.corrected).toBe(1);
  expect(receipt({ opening_hash: 'wrong' })).toEqual([]);
  expect(receipt({ issued_at: startsAt })).toEqual([]);
  expect(receipt({}, { ...comparison, decisionAt: cutoff + 1 })).toEqual([]);
  expect(receipt({}, { ...comparison, roundKey: 'wrong' })).toEqual([]);
  expect(receipt({}, { ...comparison, regimeMinutes: undefined })).toBeNull();
  regimeMinutes[0][1] = cutoff + 1;
  expect(replayRegimeHistory([{ ...stored, regimeMinutes: receipt() }], bars)).toMatchObject({
    paired: 0,
    excluded: { unavailableAtCutoff: 1 },
  });
});

const trial = (index, outcome) => ({
  startsAt: startsAt + index * 15 * minute,
  cutoff: cutoff + index * 15 * minute,
  outcomeAt: startsAt + (index + 1) * 15 * minute + 1000,
  outcome,
  calls: {
    recorded: 'DOWN',
    ...Object.fromEntries(Object.keys(REGIME_TRIALS).map((name) => [name, 'UP'])),
    ...Object.fromEntries(REGIME_ABLATIONS.map((name) => [name, 'DOWN'])),
  },
  regime: 'choppy',
  readings: { erFast: index / 10, chop: 90 - index, autocorrelation: [] },
});

it('uses only earlier finalized labels in expanding folds and keeps failed test calls in the result', () => {
  const cases = ['UP', 'UP', 'DOWN', 'DOWN', 'DOWN', 'DOWN', 'UP'].map((outcome, i) =>
    trial(i, outcome),
  );
  // The second result arrives only at the fifth cutoff. At the fourth
  // cutoff the third round is still open, leaving only one verified label.
  cases[1].outcomeAt = cases[4].cutoff;
  const report = evaluateRegimeFolds([...cases].reverse(), 2);
  expect(report.folds).toMatchObject([
    { cutoff: cases[4].cutoff, train: 3, selected: 'standard', rounds: 2, spoiled: 2 },
    { cutoff: cases[6].cutoff, train: 5, selected: 'recorded', rounds: 1 },
  ]);
  expect(report.heldOut.selected).toMatchObject({ rounds: 3, corrected: 0, spoiled: 2 });
  expect(Object.keys(report.heldOut.withoutIndicator)).toEqual(REGIME_ABLATIONS);
  expect(report.heldOut.withoutIndicator.chop).toMatchObject({
    rounds: 3,
    corrected: 2,
    spoiled: 1,
  });
  expect(report.correlations.find(({ x, y }) => x === 'erFast' && y === 'chop').r).toBeCloseTo(-1);
  expect(report.correlations.find(({ y }) => y === 'adx').r).toBeNull();
});

it('keeps the incumbent on training ties and never chooses an ablation', () => {
  const rows = ['UP', 'DOWN', 'DOWN', 'DOWN', 'DOWN'].map((outcome, i) => trial(i, outcome));
  rows[0].calls.chop = 'UP';
  expect(evaluateRegimeFolds(rows, 2).folds[0]).toMatchObject({ train: 2, selected: 'recorded' });
});

it('scores warnings once per round, censors losses without coverage and calibrates only recorded risks', () => {
  const warning = (outcome, covered, reversal, earlySale, adverseProbability) => ({
    outcome,
    calls: { recorded: 'UP' },
    monitoring: { covered, warning: reversal, reversal, earlySale, adverseProbability },
  });
  const report = summarizeRecordedMonitoring([
    warning('DOWN', true, true, true, 0.8),
    warning('UP', true, true, false, 0.6),
    warning('DOWN', false, false, false, null),
    warning('DOWN', true, false, false, null),
  ]);
  expect(report.confirmedReversal).toMatchObject({
    falseWarnings: 1,
    missedLosses: 1,
    lossesWithUnknownCoverage: 1,
    accuracy: 0.5,
  });
  expect(report.considerEarlySale).toMatchObject({ warnings: 1, correct: 1 });
  expect(report.midRoundAdverseRisk.n).toBe(2);
  expect(report.midRoundAdverseRisk.brier).toBeCloseTo(0.2);
  expect(report.midRoundAdverseRisk.bins[4]).toMatchObject({ n: 1, lossFrequency: 1 });
  expect(summarizeRecordedMonitoring([]).midRoundAdverseRisk.brier).toBeNull();
});

it('uses pre-expiry warnings and the first valid mid-round estimate, excluding a stale sale', () => {
  const round = { startsAt, expiresAt: startsAt + 15 * minute, key: 'test' };
  const sourceId = 'coinbase-btc-usd';
  const original = {
    round,
    technical: { decisionAt: cutoff, series: { sourceId } },
    technicalIssuedAt: cutoff,
    decision: { side: 'UP', issuedAt: cutoff },
  };
  const check = (offset, stale = false) => {
    const observedAt = startsAt + offset;
    return {
      schemaVersion: 'round-monitoring-v1',
      id: round.key + '/assessment/' + observedAt,
      round,
      openingIssuedAt: cutoff,
      openingDecisionAt: cutoff,
      observedAt,
      issuedAt: observedAt + 1,
      thesis: {
        schemaVersion: 'round-thesis-v1',
        roundKey: round.key,
        sourceId,
        side: 'UP',
        observedAt,
        openingDecisionAt: cutoff,
        technicalDecisionAt: cutoff,
        guidance: 'CONSIDER_EARLY_SALE',
        guidanceValidUntil: observedAt + (stale ? 1 : 1000),
        settlementRisk: {
          version: 'coinbase-minute-close-risk-v1',
          sourceId,
          side: 'UP',
          observedAt,
          status: 'available',
          reason: 'comparable_coinbase_closes',
          remainingMs: round.expiresAt - observedAt,
          anchorAt: observedAt,
          anchorAvailableAt: observedAt,
          sampleCount: 50,
          adverseCount: 50,
          definiteLosses: 50,
          possibleWins: 0,
          adverseProbability: 1,
          adverseProbabilityLowerBound: 0.94,
          oldestWindowAt: cutoff - 1_500_000,
          newestWindowEndAt: cutoff - 30_000,
        },
      },
    };
  };
  const recordings = [check(7 * minute, true), check(14 * minute), check(15 * minute)];
  const monitoring = readRegimeMonitoring(original, recordings, round.expiresAt + 1000);
  expect(monitoring).toMatchObject({
    covered: false,
    warning: true,
    reversal: true,
    adverseProbability: 1,
    earlySaleLeadMs: minute - 1,
  });
  const scored = summarizeRecordedMonitoring([
    { monitoring, calls: { recorded: 'UP' }, outcome: 'DOWN' },
  ]);
  expect(scored.considerEarlySale.firstIssuedInFinalMinute).toBe(1);
});

it('uses frozen pre-open alternatives for the live comparison independently of reconstructed receipts', () => {
  const saved = (availableAt) => ({
    ...opening,
    technical: {
      ...opening.technical,
      trend: { weighting: { baseline: { side: 'UP' } } },
      marketRegime: {
        schemaVersion: 'market-regime-v1',
        endAt: cutoff,
        price: bars.at(-1).close,
        regime: 'bearish',
        availableAt,
      },
    },
  });
  const recorded = summarizeRecordedRegimes([opening, saved(cutoff), saved(cutoff + 1)]);
  expect(recorded.paired).toBe(1);
  expect(recorded.byVersion.previous.byRegime.bearish).toMatchObject({ rounds: 1, spoiled: 1 });
  expect(recorded.byVersion.previous.recentRecordedMonitoringByRegime.bearish).toMatchObject({
    losses: 1,
    earlySalesBeforeLoss: 1,
    falseWarnings: 0,
  });
});
