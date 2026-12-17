/** @jest-environment node */

import { trainCandidate } from '../../utils/training.utils';
import { scoreProbabilities } from '../../utils/probabilityScores.utils';
import { predictProbability } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';

const start = Date.UTC(2025, 0, 1);
const minute = 60_000;
const publishedAt = start + 8 * 24 * 60 * minute;

// Synthetic fixtures are confined to tests. Every row has distinct clocks
// for the decision, expiration and official outcome receipt.
const rows = (count = 480) =>
  Array.from({ length: count }, (_, i) => {
    const startsAt = start + i * 15 * minute;
    const sign = i % 2 ? 1 : -1;
    return {
      startsAt,
      expiresAt: startsAt + 15 * minute,
      decisionAt: startsAt - minute + (i % 50) * 1000,
      settledAt: startsAt + 16 * minute,
      features: {
        momentum_return5: sign / 50,
        momentum_return15: sign / 25,
        regime_choppy: Number(i % 3 === 0),
        trend_emaSpread: i % 4 === 0 ? null : Math.sin(i) / 50,
        short_trend_emaSpread: i % 5 === 0 ? null : Math.cos(i) / 50,
        pressure_spot: Math.cos(i),
        pattern_direction: null,
        future_settlement: sign,
      },
      v2Direction: i % 3 === 0 ? null : 'DOWN',
      marketProbability: i % 4 === 0 ? 0.6 : null,
      outcome: sign === 1 ? 'UP' : 'DOWN',
    };
  });

describe('Train and replay a shadow model on completed rounds', () => {
  it('keeps the model unavailable without sufficient verified observations', () => {
    const examples = rows();
    examples[0].settledAt = publishedAt + 1;
    examples[1].settledAt = examples[1].startsAt;
    examples[2].outcome = null;
    examples[3].features = {};
    examples[4].features = { momentum_return5: NaN };
    examples[5].decisionAt = examples[5].startsAt;
    examples[6].valid = false;
    examples.push({ ...examples[7], outcome: 'DOWN' });
    const result = trainCandidate(examples, publishedAt);
    expect(result).toMatchObject({
      status: 'insufficient_data',
      artifact: null,
      report: {
        eligible: 472,
        required: 480,
        exclusions: {
          unavailable_at_fit: 1,
          invalid_clocks: 2,
          unresolved: 1,
          invalid_features: 3,
          duplicate_round: 2,
        },
      },
    });
    expect(
      trainCandidate(
        rows().map((row) => ({ ...row, outcome: 'UP' })),
        publishedAt,
      ).artifact,
    ).toBeNull();
    expect(
      trainCandidate(
        rows().map((row) => ({ ...row, features: { momentum_return5: 7 } })),
        publishedAt,
      ).report.reason,
    ).toBe('no_varying_baseline_features');
  });

  it('uses expanding, disjoint test folds with delayed receipts purged across boundaries', () => {
    const examples = rows(672);
    examples[10].settledAt = examples[195].decisionAt;
    examples[201].settledAt = examples[290].decisionAt;
    examples[305].settledAt = examples[385].decisionAt;
    const { artifact, report } = trainCandidate([...examples].reverse(), publishedAt);
    expect(report.folds).toHaveLength(3);
    expect(report.folds[0].purged).toBeGreaterThan(report.folds[2].purged);
    for (const {
      periods: { training, calibration, selection, test },
    } of report.folds) {
      expect(training.availableAt).toBeLessThan(calibration.first);
      expect(calibration.availableAt).toBeLessThan(selection.first);
      expect(selection.availableAt).toBeLessThan(test.first);
      expect(test.count).toBe(96);
    }
    expect(report.folds[0].periods.test.last).toBeLessThan(report.folds[1].periods.test.first);
    expect(report.folds[1].periods.training.count).toBeGreaterThan(
      report.folds[0].periods.training.count,
    );
    expect(artifact.validationExamples).toBe(96);
    expect(report.validation.selected.scored).toBe(288);
    expect(report.validation.rolling.scored).toBe(192);
    expect(report.validation.v2).toMatchObject({
      scored: 192,
      accuracy: 0.5,
      brier: null,
      logLoss: null,
    });
    expect(report.validation.market.scored).toBe(72);
    expect(report.comparisons.v2).toMatchObject({ paired: 192, corrected: 96, spoiled: 0 });
    expect(report.comparisons.v2.accuracyGain.interval).toHaveLength(2);
    expect(report.comparisons.market.brierReduction.interval).toHaveLength(2);
    expect(report.validation.momentum.accuracy).toBe(1);
    expect(report.validation.meanReversion.accuracy).toBe(0);
    expect(report.validation.randomWalk.brier).toBe(0.25);
    expect(report.validation.boosted.brier).toBeLessThan(0.25);
    expect(report.validation.platt.brier).toBeLessThan(report.validation.raw.brier);
    expect(report.validation.shortHistory.scored).toBe(288);
    expect(report.correlations.redundant).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ left: 'momentum_return15', right: 'momentum_return5', r: 1 }),
      ]),
    );
    expect(
      report.importance.find((row) => row.feature === 'momentum_return5').periods,
    ).toHaveLength(3);
    expect(
      report.importance.find((row) => row.feature === 'momentum_return5').brierIncrease,
    ).toBeGreaterThan(0);
    expect(report.incremental.indicatorWarmup.paired).toBe(288);
    expect(report.incremental.pressure.paired).toBe(288);
    expect(report.ablation.find((row) => row.family === 'momentum').brierIncrease).toBeGreaterThan(
      0,
    );
    expect(report.pressure.regime_choppy.scored).toBe(96);
  });

  it('keeps the price benchmark separate from directional labels and omits late proxy receipts', () => {
    const episodes = rows().map((row) => ({
      ...row,
      anchor: { price: 100 },
      close: 102,
      proxyClose: 101,
      proxyAvailableAt: row.settledAt,
    }));
    episodes[10].proxyClose = 1e7;
    episodes[10].proxyAvailableAt = episodes[400].decisionAt;
    episodes[470].proxyAvailableAt = publishedAt + 1;
    const { report } = trainCandidate(episodes, publishedAt);
    expect(report.priceBenchmarks.officialClosingAverage).toMatchObject({
      scored: 96,
      randomWalk: { mae: 2, rmse: 2 },
    });
    expect(report.priceBenchmarks.coinbaseClosingAverage).toMatchObject({
      scored: 95,
      randomWalk: { mae: 1, rmse: 1 },
    });
    expect(report.priceBenchmarks.coinbaseClosingAverage.empirical.rmse).toBeCloseTo(0, 8);
    expect(report.priceBenchmarks.officialClosingAverage.empirical.rmse).toBeCloseTo(0, 8);
    expect(report.validation.selected.scored).toBe(96);
  });

  it('does not let future features or outcomes select or calibrate a fitted model', () => {
    const examples = rows();
    const { artifact, report } = trainCandidate(examples, publishedAt);
    for (const row of examples.slice(-96)) {
      row.features.momentum_testOnly = 1;
      row.outcome = row.outcome === 'UP' ? 'DOWN' : 'UP';
    }
    const second = trainCandidate(examples, publishedAt);
    expect(second.report.validation.selected.accuracy).toBe(0);
    expect(report.validation.selected.accuracy).toBe(1);
    const { validationMetrics, benchmarkCheck, ...frozen } = artifact;
    expect(second.artifact).toMatchObject(frozen);
    for (const row of examples.slice(-96)) row.features.trend_emaSpread = 5e4;
    expect(trainCandidate(examples, publishedAt).artifact).toMatchObject(frozen);
    expect(artifact.columns.some((column) => column.key.includes('settlement'))).toBe(false);
    expect(artifact.columns.some((column) => column.key === 'pattern_direction')).toBe(false);
    expect(artifact.columns.some((column) => column.missingFlag)).toBe(true);
  });

  it('replays serialized probabilities and refuses unpublished or incompatible artifacts', () => {
    const { artifact } = trainCandidate(rows(), publishedAt);
    const current = { momentum_return5: 0.03, momentum_return15: 0.05, trend_emaSpread: null };
    const forecast = predictProbability(artifact, current, publishedAt);
    expect(forecast.direction).toBe('UP');
    expect(forecast.calibrationStatus).toBe('platt_fitted');
    expect(forecast.missingFeatures).toContain('trend_emaSpread');
    expect(forecast.probabilityUp + forecast.probabilityDown).toBe(1);
    expect(forecast.probabilityUp).toBeGreaterThan(forecast.rawProbabilityUp);
    expect(forecast.contributions.some((row) => row.effect > 0)).toBe(true);
    expect(predictProbability(JSON.parse(JSON.stringify(artifact)), current, publishedAt)).toEqual(
      forecast,
    );
    expect(() => predictProbability(artifact, current, publishedAt - 1)).toThrow();
    expect(() =>
      predictProbability({ ...artifact, featureSchemaVersion: 'changed' }, current),
    ).toThrow();
    expect(() => predictProbability({ ...artifact, intercept: NaN }, current)).toThrow();
    expect(() =>
      predictProbability({ ...artifact, columns: [{ ...artifact.columns[0], scale: 0 }] }, current),
    ).toThrow();
    expect(() =>
      predictProbability({ ...artifact, validationEnd: publishedAt + 1 }, current),
    ).toThrow();
    expect(() =>
      predictProbability({ ...artifact, platt: { slope: -1, intercept: 0 } }, current),
    ).toThrow();
  });

  it('requires incremental validation evidence before pressure can influence the candidate', () => {
    const examples = rows().map((row, index) => ({
      ...row,
      features: { momentum_return5: Number(index % 4 < 2), pressure_spot: index % 2 ? 1 : -1 },
      evidence: { primaryPath: 'failed-breakout' },
    }));
    const stable = trainCandidate(examples, publishedAt);
    expect(stable.artifact.hyperparameters.variant).toBe('pressure');
    expect(stable.report.pressure['path_failed-breakout'].brierReduction).toBeGreaterThan(0);
    // Break the relationship after calibration. Strong in-sample results
    // must not outweigh the later contemporaneous selection evidence.
    for (const row of examples.slice(288)) row.features.pressure_spot *= -1;
    const reversed = trainCandidate(examples, publishedAt);
    expect(reversed.artifact.columns.some((column) => column.key.startsWith('pressure_'))).toBe(
      false,
    );
    expect(reversed.report.incremental.pressure.brierReduction.estimate).toBeLessThan(0);
  });

  it('waits for enough training support and a measured advantage before selecting boosting', () => {
    const examples = rows(576).map((row, index) => {
      const x = (index % 4) - 1.5;
      return {
        ...row,
        features: { momentum_return5: x },
        outcome: Math.abs(x) > 1 ? 'UP' : 'DOWN',
      };
    });
    const early = trainCandidate(examples.slice(0, 480), publishedAt);
    expect(early.artifact.algorithm).toBe('logistic');
    expect(early.report.folds[0].boosting.eligible).toBe(false);
    const { artifact, report } = trainCandidate(examples, publishedAt);
    expect(report.folds.at(-1).boosting.eligible).toBe(true);
    expect(report.validation.boosted.brier).toBeLessThan(report.validation.logistic.brier);
    expect(artifact.algorithm).toBe('boosted');
    expect(artifact.trees[0].index).toBe(0);
    const replay = JSON.parse(JSON.stringify(artifact));
    expect(predictProbability(replay, { momentum_return5: -1.5 }).direction).toBe('UP');
    expect(predictProbability(replay, { momentum_return5: 0.5 }).direction).toBe('DOWN');
    expect(predictProbability(replay, { momentum_return5: 1.5 }).direction).toBe('UP');
    replay.trees[0].index = 100;
    expect(() => predictProbability(replay, { momentum_return5: 1.5 })).toThrow();
  });

  it('changes the actual fitted odds as recent outcomes enter the expanding training window', () => {
    const examples = rows(672).map((row, i) => ({
      ...row,
      features: { momentum_return5: i % 2 ? 1 : -1 },
      outcome: i < 192 ? row.outcome : row.outcome === 'UP' ? 'DOWN' : 'UP',
    }));
    const original = trainCandidate(examples.slice(0, 480), publishedAt).artifact;
    const retained = JSON.stringify(original);
    const latest = trainCandidate(examples, publishedAt).artifact;
    expect(JSON.stringify(original)).toBe(retained);
    expect(latest.trainingEnd).toBeGreaterThan(original.trainingEnd);
    expect(original.algorithm).toBe('logistic');
    expect(latest.algorithm).toBe('logistic');
    expect(latest.weights[0]).toBeLessThan(original.weights[0]);
    const observation = { momentum_return5: 1 };
    expect(predictProbability(latest, observation).rawProbabilityUp).toBeLessThan(
      predictProbability(original, observation).rawProbabilityUp,
    );
  });

  it('rejects independent noise as evidence while detecting a genuine held-out relationship', () => {
    let seed = 1347;
    const noise = rows(672).map((row) => {
      seed = (seed * 16807) % 2147483647;
      return { ...row, features: { momentum_return5: seed / 2147483647 - 0.5 } };
    });
    const independent = trainCandidate(noise, publishedAt);
    expect(independent.status).toBe('ready');
    expect(independent.report.benchmarkCheck.status).toBe('unsupported');
    expect(independent.report.benchmarkCheck.failed).toContain('randomWalk');
    const signal = noise.map((row) => ({
      ...row,
      outcome: row.features.momentum_return5 > 0 ? 'UP' : 'DOWN',
    }));
    const predictable = trainCandidate(signal, publishedAt);
    expect(predictable.report.benchmarkCheck.status).toBe('supported');
    expect(predictable.report.validation.selected.brier).toBeLessThan(
      independent.report.validation.selected.brier,
    );
    expect(predictable.report.validation.selected.accuracy).toBeGreaterThan(0.9);
  });

  it('scores only genuine probabilities and preserves empty bins and Wilson uncertainty', () => {
    const score = scoreProbabilities([
      { probabilityUp: 0.6, outcome: 'UP' },
      { probabilityUp: 0.6, outcome: 'DOWN' },
      { probabilityUp: 1, outcome: 'UP' },
      { probabilityUp: null, outcome: 'DOWN' },
      { probabilityUp: 0.2, outcome: null },
      { probabilityUp: 1.1, outcome: 'UP' },
    ]);
    expect(score.scored).toBe(3);
    expect(score.accuracy).toBeCloseTo(2 / 3);
    expect(score.brier).toBeCloseTo((0.16 + 0.36) / 3);
    expect(score.logLoss).toBeCloseTo(-Math.log(0.24) / 3);
    expect(score.ece).toBeCloseTo(0.2 / 3);
    expect(score.calibration[6]).toMatchObject({ scored: 2, observedUp: 0.5 });
    expect(score.calibration[6].interval[0]).toBeCloseTo(0.09453);
    expect(score.calibration[9].interval[1]).toBe(1);
    expect(score.calibration[0]).toMatchObject({ scored: 0, observedUp: null, interval: null });
    expect(scoreProbabilities([])).toMatchObject({
      scored: 0,
      accuracy: null,
      brier: null,
      ece: null,
      logLoss: null,
    });
  });
});
