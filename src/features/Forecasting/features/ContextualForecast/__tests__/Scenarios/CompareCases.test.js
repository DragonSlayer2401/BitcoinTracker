import { buildCases } from '../../utils/contextScenarios.utils';
import { evaluateCases } from '../../utils/contextAnalogs.utils';
import { contextOutcomes, firstPassage } from '../../utils/contextOutcomes.utils';

const startsAt = Date.UTC(2026, 11, 16, 16);
const setup = {
  startsAt,
  expiresAt: startsAt + 900000,
  decisionAt: startsAt,
  issuedAt: startsAt,
  price: 50000,
  featureSchemaVersion: 'context-features-v1',
  checkpoint: 'T',
  trendDirection: 1,
  regime: 'bullish',
  scale: 100,
  protectedLevel: 49950,
  boundaries: { support: 49950, resistance: 50050 },
  breakDirection: 1,
  sigma: 0.001,
  features: { momentum_return5: -0.001 },
  signature: {
    volatility: 0.5,
    leg: 1,
    efficiency: 1,
    structure: 0.5,
    momentum: 0,
    frames: 0,
    pressure: null,
  },
  technical: {
    trend: { direction: 1, stage: 'mature' },
    structure: { state: 'weakening', protectedLevel: 49950 },
    relationships: { shortDirection: -1, higherDirection: 1, conflict: true },
    momentum: { divergence: true },
    resistance: { level: 50050 },
    support: { level: 49950 },
  },
  evidence: {
    paths: [
      { direction: 'bullish', objective: 50200 },
      { direction: 'bearish', objective: 49900 },
    ],
  },
};
const cases = buildCases(setup);
const history = Array.from({ length: 80 }, (_, i) => {
  const start = startsAt - (i + 2) * 900000;
  return {
    ...setup,
    startsAt: start,
    decisionAt: start,
    issuedAt: start + 1,
    expiresAt: start + 900000,
    settledAt: start + 905000,
    direction: i % 4 ? 'UP' : 'DOWN',
    events: { reversal: i % 4 === 0, continuation: i % 4 !== 0, range: false },
    closingMove: i % 4 ? 50 : -120,
    difference: i % 4 ? 70 : -100,
    pathAvailableAt: start + 960000,
    path: [
      [780, 0.5, -0.2],
      [720, 1, -0.8],
      [660, 2.5, -1.1],
      [0, 0.1, -0.1],
    ],
  };
});
it('retains contradictions for both sides and tests the same objective against the available time', () => {
  for (const scenario of [cases.bullish, cases.bearish]) {
    expect(scenario.supporting.length).toBeGreaterThan(0);
    expect(scenario.contradicting.length).toBeGreaterThan(0);
    expect(scenario.requiredBreak).toMatch(/close/);
  }
  const late = buildCases({ ...setup, decisionAt: setup.expiresAt - 10000, scale: 10 });
  expect(late.bullish.requiredVelocity).toBeGreaterThan(cases.bullish.requiredVelocity * 80);
  expect(late.bullish.requiredVolatilityUnits).toBe(20);
  expect(firstPassage(history[0], late.bullish, 1)).toEqual({});
  const study = evaluateCases(setup, cases, history);
  expect(study.analogs).toMatchObject({
    count: 80,
    probabilityUp: 0.75,
    probabilityReversal: 0.25,
    settlementRange: [49880, 50050],
  });
  expect(study.hypotheses.bullish).toMatchObject({
    probabilityReach: 1,
    probabilityInvalidatedFirst: 1,
    secondsToObjective: 240,
  });
  expect(study.hypotheses.bearish).toMatchObject({ probabilitySettlement: 0.25 });
  expect(study.hypotheses.consolidation.probabilityRange).toBe(0);
  expect(
    firstPassage({ ...history[0], path: [[0, 3, -2]] }, cases.bullish, 1).invalidatedFirst,
  ).toBeNull();
});

it('rejects look-ahead, duplicates, horizon mismatch and poor analogs, and suppresses small samples', () => {
  const prior = history[0];
  const other = [
    { settledAt: startsAt + 1 },
    { expiresAt: startsAt + 1 },
    { regime: 'choppy' },
    { trendDirection: -1 },
    { signature: { ...setup.signature, leg: 1e6 } },
    { featureSchemaVersion: 'old' },
    { checkpoint: 'T-5' },
    { pathAvailableAt: startsAt + 1 },
  ];
  for (const changes of other)
    expect(evaluateCases(setup, cases, [{ ...prior, ...changes }]).analogs.count).toBe(0);
  expect(evaluateCases(setup, cases, [prior, prior]).analogs.count).toBe(0);
  const small = evaluateCases(setup, cases, history.slice(-16));
  expect(small.analogs).toMatchObject({ count: 16, probabilityUp: null, interval: null });
  expect(small.hypotheses.bullish.probabilityReach).toBeNull();
});
it('separates official labels from complete future paths and excludes the partial issuance minute', () => {
  const pathBars = Array.from({ length: 15 }, (_, i) => ({
    startAt: startsAt + i * 60000,
    endAt: startsAt + (i + 1) * 60000,
    availableAt: setup.expiresAt + 1,
    open: 50000,
    close: i ? 50080 : 49800,
    high: 50090,
    low: i ? 49990 : 49799,
  }));
  const settled = { target: 50002, close: 50001, pathBars, pathAvailableAt: setup.expiresAt + 1 };
  const pending = contextOutcomes(setup, settled, setup.expiresAt);
  expect(pending.events.reversal).toBe(true);
  expect(pending.path).toBeUndefined();
  const full = contextOutcomes(setup, settled, setup.expiresAt + 1);
  expect(full.events).toMatchObject({
    structuralBreak: true,
    changeOfCharacter: false,
    breakoutSuccess: true,
    reversal: true,
  });
  const after = contextOutcomes({ ...setup, issuedAt: startsAt + 1 }, settled, setup.expiresAt + 1);
  expect(after.events.structuralBreak).toBe(false);
  expect(after.path).toHaveLength(14);
});
