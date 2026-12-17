/** @jest-environment node */
import { estimateDistribution, evaluateDistributions } from '../../utils/scenarios.utils';

const start = Date.UTC(2026, 11, 14);
const path = { kind: 'trend_up', direction: 'bullish', objective: 10005, invalidation: 9995 };
const example = (i) => {
  const startsAt = start + i * 900000;
  const expiresAt = startsAt + 900000;
  const level = 10000 + 20 * (i % 10);
  const delta = [-5, 2, 0, -1, 6][i % 5];
  const decisionAt = startsAt - 59000;
  return {
    startsAt,
    expiresAt,
    decisionAt,
    anchor: { price: 10000, eventAt: startsAt - 60000, availableAt: decisionAt },
    settledAt: expiresAt + 1000,
    target: level,
    close: level + delta,
    outcome: delta >= 0 ? 'UP' : 'DOWN',
    evidence: {
      pattern: 'rising-channel',
      regime: 'bullish',
      volatility: 'elevated',
      paths: [path],
      support: 9995,
      resistance: 10005,
      sudden: i % 3 === 0,
    },
    features: {
      timing_observationHorizon: 960,
      volatility_realizedVolatility30: 0.0002,
      volatility_ewma: 0.00025,
      pattern_direction: 1,
      momentum_return15: i % 2 ? -0.001 : 0.003,
      conflict_projections: i % 2,
    },
  };
};
const historical = (count) => Array.from({ length: count }, (_, i) => example(i));
const upcoming = example(300);

it('keeps paired window dependence, quotes uncertainty separately and partitions movements once', () => {
  const rows = historical(20);
  const estimate = estimateDistribution(rows, upcoming);
  expect(estimate.status).toBe('estimated');
  expect(estimate.difference.mean).toBeCloseTo(0.4);
  expect(estimate.opening.mean).toBeCloseTo(10090);
  expect(estimate.closing.mean).toBeCloseTo(10090.4);
  expect(estimate.covariance).toBeGreaterThan(0);
  expect(estimate.difference.volatility).toBeLessThan(estimate.opening.volatility);
  expect(estimate.volatility).toBeGreaterThan(Math.abs(estimate.expectedReturn));
  expect(estimate.empiricalProbabilityUp).toBeCloseTo(0.6);
  expect(estimate.scenarios.map((row) => row.name)).toEqual(['up', 'down', 'lowMovement']);
  expect(estimate.scenarios.reduce((sum, row) => sum + row.count, 0)).toBe(20);
  expect(estimate.scenarios.reduce((sum, row) => sum + row.weight, 0)).toBeCloseTo(1);
  expect(estimate.basis).toMatchObject({
    source: 'unavailable',
    mean: null,
    count: 0,
    matchedWindows: 0,
  });
  expect(estimate.pattern).toMatchObject({ scored: 20, rate: 0.6 });
  expect(estimate.technicalPaths[0].objective).toEqual({ scored: 0, rate: null });
});

it('ignores unavailable settlements, missing receipts, conflicting revisions and future labels', () => {
  const rows = historical(20);
  const original = estimateDistribution(rows, upcoming);
  const contaminated = [
    ...rows,
    { ...example(22), settledAt: upcoming.decisionAt + 1 },
    { ...example(23), anchor: null },
    { ...example(24), outcome: 'DOWN' },
    { ...example(25), close: null },
    { ...example(26), settledAt: example(26).decisionAt },
    example(299),
    example(301),
  ];
  expect(estimateDistribution(contaminated, upcoming)).toEqual(original);
  expect(estimateDistribution([...rows, rows[0]], upcoming)).toMatchObject({
    status: 'insufficient_history',
    count: 19,
  });
});

it('uses aligned proxy windows and tests changes against subsequently available settlements', () => {
  const paired = historical(20).map((row) => ({
    ...row,
    proxyOpen: row.target - 2,
    proxyClose: row.close - 5,
    proxyAvailableAt: row.settledAt + 500,
  }));
  const { basis } = estimateDistribution(paired, example(25));
  expect(basis.source).toBe('matched_window_averages');
  expect(basis.mean).toBe(5);
  expect(basis.median).toBe(5);
  expect(basis.rollingVolatility).toBe(0);
  expect(basis.change.mean).toBe(3);
  expect(basis.highVolatilityChange.mean).toBe(3);
  expect(basis.shockChange.count).toBe(7);
  expect(basis.byHourUtc).toHaveLength(6);
  expect(basis.proxyDisagreements).toBe(8);
  expect(basis.correction).toMatchObject({ paired: 18, correctedAccuracy: 1 });
  expect(basis.correction.rawAccuracy).toBeLessThan(1);
  const late = paired.map((row) => ({ ...row, proxyAvailableAt: upcoming.decisionAt + 1 }));
  expect(estimateDistribution(late, upcoming).basis.source).toBe('unavailable');
});

it('filters future, duplicate or disputed basis samples and reports matched second statistics separately', () => {
  const rows = historical(20).map((row) => {
    const pair = {
      eventAt: row.expiresAt,
      coinbase: row.close + 1,
      brti: row.close,
      availableAt: row.settledAt,
    };
    const disputed = { ...pair, eventAt: row.expiresAt - 1000 };
    return {
      ...row,
      basisPairs: [
        pair,
        pair,
        disputed,
        { ...disputed, brti: 200 },
        { ...pair, eventAt: row.expiresAt - 2000, availableAt: upcoming.decisionAt + 2 },
      ],
    };
  });
  const { basis } = estimateDistribution(rows, upcoming);
  expect(basis).toMatchObject({
    count: 20,
    source: 'matched_seconds',
    mean: -1,
    median: -1,
    lower: -1,
    upper: -1,
  });
});

it('treats overlapping technical paths as separate studies and censors missing or late path history', () => {
  const rows = historical(22).map((row, index) => ({
    ...row,
    pathBars: Array.from({ length: 15 }, (_, j) => {
      const startAt = row.startsAt + j * 60000;
      const endAt = startAt + 60000;
      return {
        startAt,
        endAt,
        open: 10000,
        high: 10010,
        low: 9994,
        close: 10002,
        availableAt: endAt + 10,
      };
    }).slice(index === 21 ? 1 : 0),
    pathAvailableAt: index === 20 ? upcoming.decisionAt + 1 : row.expiresAt + 20,
  }));
  const { technicalPaths } = estimateDistribution(rows, upcoming);
  expect(technicalPaths[0]).toMatchObject({
    event: { scored: 20, rate: 1 },
    objective: { scored: 20, rate: 1 },
    meanSecondsToObjective: 60,
    meanSecondsToInvalidation: 60,
    ambiguousOrder: 20,
    meanFavorableExcursion: 10,
    meanAdverseExcursion: 6,
  });
});

it('scores interval forecasts on future days, comparing widths and coverage on paired observations', () => {
  const rows = historical(200);
  const report = evaluateDistributions(rows);
  expect(report.eligible).toBe(200);
  expect(report.volatility.folds).toBe(2);
  expect(report.volatility.nominalCoverage).toBe(0.8);
  expect(report.volatility.jointWindows.scored).toBe(104);
  expect(report.volatility.jointWindows.brier).toBeGreaterThan(0);
  expect(report.volatility.jointWindows.differenceCoverage).toBeLessThanOrEqual(1);
  for (const name of [
    'squareRootNormal',
    'empiricalHorizon',
    'rolling',
    'ewma',
    'regime',
    'historicalScaling',
    'studentT5',
    'residualResampling',
  ]) {
    const interval = report.volatility.methods['paired_' + name];
    expect(interval.scored).toBe(104);
    expect(interval.coverage).toBeGreaterThanOrEqual(0);
    expect(interval.coverage).toBeLessThanOrEqual(1);
    expect(interval.intervalScore).toBeGreaterThanOrEqual(interval.meanWidth);
  }
  expect(report.conflicts.conflict_projections.present.count).toBe(100);
  const delayed = rows.map((row) => ({ ...row, settledAt: upcoming.decisionAt + 1 }));
  expect(evaluateDistributions(delayed).volatility.folds).toBe(0);
});
