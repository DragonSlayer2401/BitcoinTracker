/** @jest-environment node */

import { contextRow, testPrediction, publication } from './helpers/contextRow';
import { compareContextModels, trainContextModels } from '../../utils/contextModels.utils';

const issue = (i, probabilityUp, checkpoint = 'T-60', offset = -60) => {
  const row = contextRow(i, checkpoint, offset);
  return {
    ...row,
    predictions: { G: testPrediction(probabilityUp) },
    execution: {
      UP: { entryPrice: 0.51, net: 0.47, hit85: true },
      DOWN: { entryPrice: 0.47, net: -0.49, hit85: false },
    },
    v2: { ...row.v2, execution: { DOWN: { entryPrice: 0.32, net: -0.34, hit85: false } } },
    v3: { ...row.v3, execution: { UP: { entryPrice: 0.66, net: 0.32, hit85: true } } },
  };
};

describe('Review only prospective estimates and matched execution evidence', () => {
  it('scores expanded calls beyond the 72-hour detail window without changing the planned tests', () => {
    const early = issue(1, 0.2);
    early.predictions.expanded = testPrediction(0.8);
    const recent = issue(8 * 96, 0.2);
    recent.predictions.expanded = testPrediction(0.7);
    const reconstructed = { ...issue(2, 0.8), provenance: 'reconstructed' };
    reconstructed.predictions.expanded = testPrediction(0.1);
    const { checkpoints, testing } = compareContextModels(
      [early, reconstructed, issue(3, 0.6), recent],
      publication,
    );
    const { models } = checkpoints['T-60'];
    expect(models.expanded).toMatchObject({
      issued: 2,
      scored: 2,
      correct: 1,
      coverage: 2 / 3,
      upRate: 1,
      hit85Count: 2,
      hit85: 1,
    });
    expect(models.expanded.brier).toBeCloseTo((0.2 ** 2 + 0.7 ** 2) / 2);
    expect(models.G.scored).toBe(3);
    expect(testing.familySize).toBe(224);
  });

  it('keeps skipped, unverified and missing execution separate from official settlement scores', () => {
    const skipped = { ...contextRow(3), issuedAt: null, decisionAt: null };
    const pending = { ...issue(4, 0.3), settledAt: publication + 1, execution: null };
    const rows = [
      { ...issue(0, 0.7), execution: null },
      issue(1, 0.8),
      issue(2, 0.4),
      skipped,
      pending,
      { ...issue(5, 0.8), provenance: 'reconstructed' },
    ];
    const { checkpoints } = compareContextModels(rows, publication);
    const { scheduled, models, comparisons } = checkpoints['T-60'];
    expect(scheduled).toBe(5);
    expect(models.G).toMatchObject({
      issued: 4,
      scored: 3,
      correct: 2,
      accuracy: 2 / 3,
      coverage: 4 / 5,
      upRate: 0.5,
      hit85: 0.5,
      hit85Count: 2,
      entryPrice: 0.49,
      entryCount: 2,
      netCount: 2,
      leadMs: 59950,
      remainingMs: 959950,
      byRegime: { trend: { scored: 3 } },
      bySetup: { continuation: { scored: 3 } },
      byMaturity: { established: { scored: 3 } },
      byTransition: { range: { scored: 3 } },
      byConflict: { false: { scored: 3 } },
    });
    expect(models.G.net).toBeCloseTo(-0.01);
    expect(models.G.brier).toBeCloseTo((0.49 + 0.04 + 0.16) / 3);
    expect(models.G.logLoss).toBeCloseTo(-Math.log(0.3 * 0.8 * 0.6) / 3);
    expect(models.A).toMatchObject({
      issued: 5,
      brier: null,
      logLoss: null,
      ece: null,
      entryPrice: 0.32,
    });
    expect(models.B.leadMs).toBe(50000);
    expect(models.B.entryPrice).toBeCloseTo(0.66);
    expect(comparisons['G/A']).toMatchObject({
      agreement: 0.5,
      paired: 3,
      corrected: 1,
      spoiled: 1,
      accuracyGain: 0,
      brierReduction: null,
    });
    expect(comparisons['G/B']).toMatchObject({ paired: 3, corrected: 1, spoiled: 0 });
    expect(comparisons['G/B'].brierReduction).toBeCloseTo(
      (0.55 ** 2 * 2 + 0.45 ** 2) / 3 - models.G.brier,
    );
    expect(models.pressure).toMatchObject({
      issued: 0,
      coverage: 0,
      hit85: null,
      accuracy: null,
      net: null,
    });
  });

  it('compares waiting and entry costs only for shared rounds, with actual issue delays', () => {
    const delayed = issue(1, 0.8, 'T+5', 6);
    const rows = [issue(0, 0.8), issue(1, 0.2), delayed, issue(2, 0.8, 'T+5', 6)];
    const { timing, checkpoints } = compareContextModels(rows, publication);
    expect(timing['T+5']).toMatchObject({
      paired: 1,
      corrected: 1,
      spoiled: 0,
      delayMs: 66_000,
      netPairs: 1,
      hit85Pairs: 1,
      hit85Gain: 1,
      entryPairs: 1,
    });
    expect(timing['T+5'].netGain).toBeCloseTo(0.96);
    expect(timing['T+5'].entryDifference).toBeCloseTo(0.04);
    expect(timing['T+5'].brierReduction).toBeCloseTo(0.6);
    expect(checkpoints['T+5'].models.G.leadMs).toBe(-6050);
    expect(timing.T).toMatchObject({ paired: 0, delayMs: null, netGain: null });
  });

  it('rejects unavailable targets, duplicate revisions, late fits and misaligned clocks', () => {
    const timely = {
      ...issue(0, 0.7, 'target', 1),
      target: 100,
      targetAvailableAt: contextRow(0).startsAt + 1000,
    };
    const late = {
      ...issue(1, 0.7, 'target', 1),
      target: 100,
      targetAvailableAt: contextRow(1).startsAt + 1001,
    };
    const future = issue(2, 0.7);
    future.predictions.G.publishedAt = future.decisionAt + 1;
    const mismatch = issue(3, 0.7);
    mismatch.predictions.G.direction = 'DOWN';
    const duplicate = issue(4, 0.7);
    const rows = [
      timely,
      late,
      future,
      mismatch,
      duplicate,
      duplicate,
      { ...issue(5, 0.7), issuedAt: contextRow(5).startsAt - 30_000 },
      { ...issue(6, 0.7), featureSchemaVersion: 'unrecognized' },
    ];
    const { checkpoints } = compareContextModels(rows, publication);
    expect(checkpoints.target.models.G.issued).toBe(1);
    expect(checkpoints['T-60'].scheduled).toBe(5);
    expect(checkpoints['T-60'].models.G.issued).toBe(0);
    expect(trainContextModels(rows, publication).report.checkpoints.target.eligible).toBe(1);
  });

  it('accounts for repeated testing, late labels and changing control versions', () => {
    const first = issue(1, 0.8);
    first.settledAt = first.startsAt + 2 * 86400000;
    const second = issue(3, 0.8);
    const { testing, checkpoints } = compareContextModels([first, second], publication);
    expect(testing.alpha * testing.familySize).toBeCloseTo(0.025);
    const later = compareContextModels([first, second], publication + 40 * 86400000);
    expect(later.testing.index).toBe(2);
    expect(later.testing.alpha).toBeCloseTo(testing.alpha / 3, 10);
    expect(later.checkpoints['T-60'].comparisons['G/A'].sequential).toBeNull();
    expect(testing.familySize).toBeGreaterThan(9);
    const pair = checkpoints['T-60'].comparisons['G/A'];
    expect(pair.corrected).toBe(2);
    expect(pair.sequential).toMatchObject({
      closed: 2,
      corrected: 1,
      unresolved: 1,
      supported: false,
    });
    const revisited = compareContextModels([first, second], publication + 86400000);
    expect(revisited.checkpoints['T-60'].comparisons['G/A'].sequential).toEqual(pair.sequential);
    second.v2.modelVersion = 'earlier_control';
    const mixed = compareContextModels([first, second], publication);
    const comparison = mixed.checkpoints['T-60'].comparisons['G/A'];
    expect(Object.keys(comparison.byVersion)).toHaveLength(2);
    expect(comparison.sequential).toBeNull();
  });
});
