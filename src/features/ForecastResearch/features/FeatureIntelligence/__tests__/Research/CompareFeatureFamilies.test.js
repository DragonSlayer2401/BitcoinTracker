/** @jest-environment node */

import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import {
  contextFeatureSchemaVersion,
  contextModelVersion,
} from '../../../ContextualLearning/utils/contextModels.config';
import { researchFeatures } from '../../utils/featureResearch.utils';

// Test-only snapshots. The input pair and assigned classes cycle independently
// on the no-signal control. No database or live forecast code runs here.
const start = Date.UTC(2026, 11, 16);
const duration = 900_000;
const asOf = start + 700 * duration;
const rowsFor = (size, inputs) =>
  Array.from({ length: size }, (_, i) => {
    const startsAt = start + i * duration;
    const direction = i % 2 ? 'UP' : 'DOWN';
    return {
      modelVersion: contextModelVersion,
      featureSchemaVersion: contextFeatureSchemaVersion,
      valid: true,
      startsAt,
      expiresAt: startsAt + duration,
      decisionAt: startsAt - 60_000,
      issuedAt: startsAt - 59_950,
      settledAt: startsAt + duration + 5000,
      checkpoint: 'T-60',
      provenance: 'prospective',
      regime: i % 8 < 4 ? 'ranging' : 'bullish',
      volatility: i % 16 < 8 ? 'normal' : 'low',
      features: {
        rawReturn: i % 4 < 2 ? 1 : -1,
        futureDirection: i % 2,
        ...inputs(i),
      },
      direction,
      execution: {
        UP: { net: direction === 'UP' ? 0.4 : -0.6 },
        DOWN: { net: direction === 'DOWN' ? 0.4 : -0.6 },
      },
    };
  });

describe('Inspect historical feature effectiveness on frozen settlement examples', () => {
  it('keeps checkpoint, schema, observation and label clocks separate', () => {
    const rows = rowsFor(12, (i) => ({
      context_trendDirection: 1,
      context_trendMature: i % 2,
      context_impulseRatio: 0.75,
    }));
    rows[0].settledAt = asOf + 1;
    rows[1].modelVersion = 'prior';
    rows[2].featureSchemaVersion = 'prior';
    rows[3].decisionAt = rows[3].issuedAt + 1;
    rows[4].checkpoint = 'T';
    rows[5].valid = false;
    rows[6].provenance = 'synthetic';
    rows[9].events = { reversal: true };
    rows[11].events = { reversal: false };
    rows.push({ ...rows[7] });
    const report = researchFeatures({ rows, asOf: asOf + 2000 });
    expect(report).toMatchObject({ asOf, eligible: 4, required: 480, folds: [] });
    expect(report.effectiveness.futureDirection).toBeUndefined();
    expect(report.effectiveness.context_trendMature).toMatchObject({
      observed: 4,
      count: 2,
      blocks: 1,
      effective: 1,
      upRate: 1,
      downRate: 0,
      difference: 0.5,
      baseline: 0.5,
      heldOut: null,
      interval: [expect.any(Number), 1],
    });
    expect(report.conditions.find(({ name }) => name === 'Mature bullish trend')).toMatchObject({
      count: 2,
      event: { name: 'reversal', count: 2, rate: 0.5 },
    });
    expect(
      report.ablations.every(
        ({ count, brier, net, supported }) =>
          !count && brier === null && net === null && !supported,
      ),
    ).toBe(true);
    expect(() => researchFeatures({ rows, asOf, checkpoint: 'T-7' })).toThrow();
    expect(() => researchFeatures({ rows, asOf, schema: 'other' })).toThrow();
    expect(() => researchFeatures({ rows })).toThrow();
  });

  it('isolates an actual lifecycle signal with refits and paired paper fills', () => {
    const rows = rowsFor(672, (i) => ({
      context_trendMature: i % 2,
      pressure_spot: i % 8 < 4 ? null : i % 4 < 2 ? -1 : 1,
      context_breakoutQuality: 1,
      pattern_direction: null,
    }));
    const before = JSON.stringify(rows);
    const report = researchFeatures({ rows: [...rows].reverse(), asOf });
    expect(JSON.stringify(rows)).toEqual(before);
    expect(report.folds).toHaveLength(3);
    for (const fold of report.folds) {
      expect(fold.periods.training.availableAt).toBeLessThan(fold.periods.calibration.first);
      expect(fold.periods.calibration.availableAt).toBeLessThan(fold.periods.selection.first);
      expect(fold.periods.selection.availableAt).toBeLessThan(fold.periods.test.first);
      expect(fold.selected).toEqual(['context_trendMature', 'pressure_spot', 'rawReturn']);
      expect(fold.missingFlags).toEqual(['pressure_spot']);
      expect(fold.test.accuracy).toBe(1);
    }
    const maturity = report.effectiveness.context_trendMature;
    expect(maturity.heldOut).toMatchObject({ count: 288, accuracy: 1, better: 36, worse: 0 });
    expect(maturity.heldOut.brierDelta).toBeLessThan(-0.1);
    expect(maturity.heldOut.alpha).toBeLessThan(0.05 / (96 * 11));
    expect(maturity.heldOut.p).toBeLessThan(maturity.heldOut.alpha);
    expect(maturity.heldOut.supported).toBe(true);
    expect(maturity.regimes.ranging.count).toBe(168);
    expect(maturity.volatility.low.count).toBe(168);
    expect(maturity.periods.Late.upRate).toBe(1);
    expect(report.effectiveness.pressure_spot.observed).toBe(336);
    expect(report.effectiveness.context_breakoutQuality.heldOut).toBeNull();
    const comparison = report.ablations.find(({ family }) => family === 'Trend lifecycle');
    expect(comparison).toMatchObject({
      count: 288,
      netCount: 288,
      spoiled: 0,
      coverage: 0,
      periods: { 1: { count: 96 }, 2: { count: 96 }, 3: { count: 96 } },
    });
    expect(comparison.brier).toBeLessThan(-0.1);
    expect(comparison.logLoss).toBeLessThan(0);
    expect(comparison.corrected).toBeGreaterThan(0);
    expect(comparison.accuracy).toBeCloseTo(comparison.net);
    expect(comparison.disagreement).toEqual(comparison.corrected / comparison.count);
    expect(report.ablations.find(({ family }) => family === 'Raw market baseline').count).toBe(288);
  });

  it('requires a known path and an upside attempt to describe failures near upper resistance', () => {
    const rows = rowsFor(5, (i) => ({ context_upperBreachDistance: i === 4 ? 2 : 0.5 }));
    for (const [i, row] of rows.entries()) {
      row.breakDirection = i ? 1 : -1;
      row.events = { breakoutFailure: i % 2 === 0 };
      row.pathAvailableAt = i === 1 ? asOf + 1 : row.expiresAt + 200;
    }
    const report = researchFeatures({ rows, asOf });
    const test = report.conditions.find(({ name }) => name.startsWith('Short-frame'));
    expect(test).toMatchObject({
      count: 4,
      event: { observed: 3, count: 2, rate: 0.5, baseline: 2 / 3 },
    });
  });

  it('separates missing coverage from paired accuracy and paired execution', () => {
    const rows = rowsFor(480, (i) => ({ trendAge: i % 2 }));
    for (const [i, row] of rows.slice(-96).entries()) {
      if (i % 2) row.features.rawReturn = null;
      if (i % 4 === 0) row.execution = null;
    }
    const report = researchFeatures({ rows, asOf });
    const control = report.ablations.find(({ family }) => family === 'Raw market baseline');
    expect(control).toMatchObject({ opportunities: 96, count: 48, coverage: 0.5, netCount: 24 });
  });

  it('learns a nonlinear relationship beyond both main effects and rejects sparse interactions', () => {
    const rows = rowsFor(480, (i) => ({
      context_opposingFrames: Number(i % 4 < 2),
      context_momentumDeterioration: Number(i % 4 === 0 || i % 4 === 3),
      momentum_divergence: Number(i % 4 < 2),
      context_trendMature: Number(i === 5),
    }));
    const report = researchFeatures({ rows, asOf });
    const interaction = report.interactions.find(({ family }) =>
      family.startsWith('Frame opposition'),
    );
    expect(interaction.count).toBe(96);
    expect(interaction.accuracy).toBeGreaterThan(0.4);
    expect(interaction.brier).toBeLessThan(-0.1);
    expect(interaction.p).toBeGreaterThan(interaction.alpha);
    expect(interaction.supported).toBe(false);
    expect(
      report.interactions.find(({ family }) => family.startsWith('Momentum divergence')).count,
    ).toBe(0);
  });

  it('cannot select future-only columns or manufacture performance on a balanced control', () => {
    const rows = rowsFor(480, (i) => ({
      pattern_direction: i % 8 < 4 ? 1 : -1,
      context_breakoutQuality: i < 384 ? null : i % 2,
      context_impulseRatio: i % 16 < 8 ? 1.25 : 0.75,
    }));
    rows[0].settledAt = rows[199].decisionAt;
    const report = researchFeatures({ rows, asOf });
    const fold = report.folds[0];
    expect(fold.selected).toEqual(['context_impulseRatio', 'pattern_direction', 'rawReturn']);
    expect(fold.test.accuracy).toBe(0.5);
    expect(fold.test.brier).toBeGreaterThanOrEqual(0.25);
    expect(report.effectiveness.context_breakoutQuality.heldOut).toBeNull();
    for (const row of rows.slice(-96)) {
      row.direction = 'UP';
      row.features.context_breakoutQuality = 1e7;
    }
    const changed = researchFeatures({ rows, asOf });
    expect(changed.folds[0].selected).toEqual(fold.selected);
    expect(changed.folds[0].calibration).toEqual(fold.calibration);
    expect(report.ablations.every((comparison) => !comparison.supported)).toBe(true);
  });

  it('separates reconstructed and native observations and ignores unavailable execution', () => {
    const rows = rowsFor(480, (i) => ({
      chart_ema9Change: i % 2,
      chart_ema9Acceleration: i % 4,
      chart_obvChange: i % 8,
      chart_vwapDistance: i % 16,
      chart_recentMoveInTrueRanges: i % 2,
      short_trend_ema9: i % 2,
      momentum_return1: i % 2,
      path_chart: i % 4,
    })).map(({ direction, execution, ...row }) => ({
      ...row,
      category: 'reconstructed',
      schema: openingFeatureVersion,
      outcome: direction,
    }));
    const archive = researchFeatures({ rows, asOf, schema: 'archive' });
    expect(archive.folds[0].selected).toEqual([
      'chart_ema9Acceleration',
      'chart_ema9Change',
      'chart_obvChange',
      'chart_vwapDistance',
    ]);
    expect(archive.effectiveness.path_chart).toBeUndefined();
    expect(archive.effectiveness.chart_recentMoveInTrueRanges.heldOut.accuracy).toBe(1);
    expect(archive.effectiveness.short_trend_ema9).toBeUndefined();
    expect(archive.ablations.find(({ family }) => family === 'Raw market baseline').count).toBe(0);
    const native = researchFeatures({ rows, asOf, schema: 'v3' });
    expect(native.folds[0].selected).toEqual(['momentum_return1', 'path_chart']);
    expect(native.effectiveness.short_trend_ema9.heldOut.accuracy).toBe(1);
    expect(native.effectiveness.chart_recentMoveInTrueRanges).toBeUndefined();
    expect(
      native.ablations.find(({ family }) => family === 'V2 technical projections'),
    ).toMatchObject({
      count: 96,
      net: null,
      netCount: 0,
    });
  });
});
