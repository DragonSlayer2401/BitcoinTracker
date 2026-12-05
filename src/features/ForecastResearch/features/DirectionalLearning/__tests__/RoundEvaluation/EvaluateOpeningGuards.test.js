import { evaluateOpeningGuards } from '../../utils/openingGuardEvaluation.utils';

it('uses all four decisions on identical rounds and independently censors each scoring target', () => {
  const row = (outcome, prices, midpoint, flat, combined) => ({
    recordedSide: 'UP',
    outcome,
    prices,
    guardComparison: {
      midpointOnly: { side: midpoint },
      flatOnly: { side: flat },
      combined: { side: combined },
    },
  });
  const rows = [
    row('DOWN', { complete: 1 }, 'DOWN', 'UP', 'DOWN'),
    row('UP', { low_yes_micros: 150000 }, 'UP', 'DOWN', 'DOWN'),
    row('UP', { complete: 0 }, 'UP', 'DOWN', 'UP'),
    row(null, { low_yes_micros: 150000, high_yes_micros: 850000 }, 'UP', 'UP', 'DOWN'),
    {
      recordedSide: 'DOWN',
      outcome: 'UP',
      guardReplay: { midpointOnly: 'DOWN', flatOnly: 'DOWN', combined: 'DOWN' },
    },
  ];
  const fresh = evaluateOpeningGuards(rows);
  expect(fresh).toMatchObject({
    coverage: { issued: 5, preOpenGuardComparisons: 4, commonRounds: 4, unknownDecisions: 1 },
    changedOnCommonRounds: { midpointOnly: 1, flatOnly: 2, combined: 3 },
    official: {
      scored: 3,
      pending: 1,
      incumbentCorrect: 2,
      midpointOnly: { corrected: 1, lost: 0 },
      flatOnly: { corrected: 0, lost: 2 },
      combined: { corrected: 1, lost: 1 },
    },
    journal85c: {
      scored: 3,
      pending: 1,
      incumbentCorrect: 2,
      midpointOnly: { corrected: 1, lost: 0 },
      flatOnly: { corrected: 0, lost: 0 },
      combined: { corrected: 1, lost: 0 },
    },
  });
  expect(evaluateOpeningGuards(rows, { allowReplay: true }).coverage.commonRounds).toBe(5);
  expect(evaluateOpeningGuards([])).toMatchObject({
    official: { scored: 0, combined: { corrected: null, lost: null } },
  });
});
