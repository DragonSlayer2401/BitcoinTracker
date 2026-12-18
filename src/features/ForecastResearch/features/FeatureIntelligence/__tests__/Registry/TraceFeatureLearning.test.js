/** @jest-environment node */

import {
  modelScore,
  standardizedValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import {
  CONTEXT_FAMILIES,
  contextModelVersion,
} from '../../../ContextualLearning/utils/contextModels.config';
import {
  trainContextModels,
  predictContextModels,
} from '../../../ContextualLearning/utils/contextModels.utils';
import {
  contextRow,
  observations,
  publication,
} from '../../../ContextualLearning/__tests__/Learning/helpers/contextRow';
import { encodeTraining, fitLogistic } from '../../../ProbabilisticLearning/utils/logistic.utils';
import { fitBoosted } from '../../../ProbabilisticLearning/utils/boosting.utils';
import { walkForward } from '../../../ProbabilisticLearning/utils/walkForward.utils';
import { trainingExamples } from '../../../ContextualLearning/utils/contextRows.utils';
import { fitExpandedModel, predictExpandedModel } from '../../utils/expandedModel.utils';
import { fitExperiments } from '../../../ProbabilisticLearning/utils/experiments.utils';
import { getFeatureRegistry, contextFeaturesForFit } from '../../utils/featureRegistry.utils';
import { researchFeatures } from '../../utils/featureResearch.utils';
import { explainPrediction } from '../../utils/predictionExplanation.utils';

const clone = (value) => JSON.parse(JSON.stringify(value));
const find = (registry, key) => registry.rows.find((row) => row.key === key);
const familyInputs = Object.entries(CONTEXT_FAMILIES).flatMap(([name, keys]) =>
  keys.map((key) => [name, key]),
);

// Isolate one eligible varying input per family. This exercises the genuine
// candidate budgets without forcing a key past another qualified measurement.
it.each(familyInputs)('can learn, freeze and issue %s using %s when supported', (name, key) => {
  const sample = (i) => {
    const row = contextRow(i, 'T+5', 5);
    return { ...row, target: 50000, targetAvailableAt: row.startsAt + 1 };
  };
  const rows = Array.from({ length: 480 }, (_, i) => sample(i));
  for (const [i, row] of rows.entries()) {
    row.features = {
      momentum_return1: Math.sin(i),
      legProgress: Math.cos(i),
      [key]: i % 2,
    };
    if (name === 'C' && key !== 'legProgress') delete row.features.legProgress;
  }
  const { artifact, report } = trainContextModels(rows, publication);
  const fit = artifact.checkpoints['T+5'].models[name];
  expect(fit.columns.map((column) => column.key)).toContain(key);
  expect(report.checkpoints['T+5'].folds[0].scores[name].test.accuracy).toBe(1);
  const next = sample(901);
  const frozen = clone(artifact);
  const predict = (value) =>
    predictContextModels(frozen, { ...next, features: { ...next.features, [key]: value } })[name];
  const current = predict(1);
  expect(current.direction).toBe('UP');
  expect(predict(0).direction).toBe('DOWN');
  expect(predict(null)).toBeUndefined();
  const features = { ...next.features, [key]: 1 };
  const { terms } = explainPrediction(fit, features, current);
  const registry = getFeatureRegistry({ model: fit, name, features, contributions: terms });
  expect(find(registry, key)).toMatchObject({
    active: true,
    selected: true,
    material: true,
    status: 'material_contribution',
  });
  expect(modelScore(fit, { ...features, closingMove: 1e6, futureDirection: 0 })).toBe(
    modelScore(fit, features),
  );
});

it('distinguishes finite support, variation and the declared family budget from unknown exclusions', () => {
  const rows = observations(480);
  for (const row of rows) {
    row.features.breakAcceptance = 1;
    row.features.opposingVelocity = null;
  }
  const { artifact } = trainContextModels(rows, publication);
  const checkpoint = artifact.checkpoints['T-60'];
  const model = checkpoint.models.G;
  const training = rows.slice(0, checkpoint.trainingExamples);
  const registry = getFeatureRegistry({ model, training, name: 'G', features: rows[0].features });
  expect(find(registry, 'correctionDepth').status).toBe('feature_selection');
  expect(find(registry, 'breakAcceptance').status).toBe('insufficient_variation');
  expect(find(registry, 'opposingVelocity').status).toBe('insufficient_coverage');
  expect(find(registry, 'spotResponse').status).toBe('excluded');
  expect(
    getFeatureRegistry({ name: 'G', model, features: rows[0].features, issued: false }).counts
      .active,
  ).toBe(0);
  expect(find(registry, 'context_trendMature').status).toBe('excluded');
  expect(find(getFeatureRegistry({ name: 'expanded' }), 'context_trendMature')).toMatchObject({
    liveEligible: true,
    trainingEligible: true,
    status: 'pending_initial_training',
  });
  expect(find(getFeatureRegistry({ model, name: 'G' }), 'correctionDepth').status).toBe('excluded');
  const incompatible = getFeatureRegistry({
    model,
    name: 'G',
    features: rows[0].features,
    featureSchemaVersion: 'different',
  });
  expect(incompatible.counts.active).toBe(0);
  expect(find(incompatible, 'legProgress').status).toBe('incompatible_feature_version');
  const original = clone(artifact);
  for (const row of rows.slice(-96)) {
    row.features.correctionDepth = 1e8;
    row.direction = 'DOWN';
  }
  expect(clone(trainContextModels(rows, publication).artifact)).toEqual(original);
});

it('traces missing-only inputs and every actual V3 training variant, including short controls', () => {
  const rows = observations(560).map(({ direction, features, startsAt, decisionAt }, i) => ({
    startsAt,
    decisionAt,
    outcome: direction,
    features: {
      momentum_return5: features.momentum_return5,
      trend_emaSpread: features.trend_emaSpread,
      short_trend_emaSpread: features.legProgress,
      pressure_spot: i % 2 ? null : 0,
      pressure_bullishInteraction: i % 3,
      pattern_maturity: i % 4,
      regime_bullish: i % 2,
    },
  }));
  const training = rows.slice(0, 260);
  const fit = fitExperiments({
    training,
    calibration: rows.slice(260, 360),
    selection: rows.slice(360, 460),
  });
  for (const [name, { model }] of Object.entries(fit.experiments)) {
    const registry = getFeatureRegistry({
      name,
      model,
      modelVersion: 'bitcoin-probabilistic-v3',
      features: rows[1].features,
      training,
    });
    expect(registry.rows.filter((row) => row.selected && !row.trainingEligible)).toEqual([]);
    expect(registry.counts.selected).toBe(new Set(model.columns.map((column) => column.key)).size);
    if (name === 'pressure') {
      expect(find(registry, 'pressure_spot')).toMatchObject({
        missingOnly: true,
        active: true,
        available: false,
        coefficient: null,
        missingCoefficient: expect.any(Number),
      });
    }
    if (name === 'shortHistory') {
      expect(find(registry, 'short_trend_emaSpread')).toMatchObject({
        selected: true,
        liveEligible: false,
      });
      expect(find(registry, 'trend_emaSpread').selected).toBe(false);
    }
    if (name === 'regime')
      expect(find(registry, 'pressure_bullishInteraction')).toMatchObject({
        selected: false,
        trainingEligible: false,
      });
  }
  const encoded = encodeTraining(training, ['trend_emaSpread', 'pressure_spot']);
  for (const { column, values } of encoded) {
    for (const index of [0, 1, 2, 3, 125])
      expect(values[index]).toBe(
        standardizedValue(clone(column), training[index].features[column.key]),
      );
  }
  const { model } = fit.experiments.pressure;
  const copy = clone(model);
  expect(modelScore(copy, rows[0].features)).toBe(modelScore(model, rows[0].features));
  const otherOrder = {
    ...copy,
    columns: copy.columns.slice().reverse(),
    weights: copy.weights.slice().reverse(),
  };
  expect(modelScore(otherOrder, rows[0].features)).toBeCloseTo(
    modelScore(model, rows[0].features),
    12,
  );
});

const synthetic = (i) => {
  const row = contextRow(i);
  const positive = i % 2;
  const displacement = positive ? 4 : 1;
  const development = {
    ...row,
    modelVersion: contextModelVersion,
    features: { momentum_return1: Math.sin(i), structuralRisk: positive },
    technical: {
      frames: { 60: { scale: 2 } },
      trend: { mature: Boolean(positive), impulseRatio: positive ? 0.3 : 1.2 },
      structure: { protectedDistance: positive ? 0.1 : 3 },
      relationships: { conflict: Boolean(positive) },
      resistance: {
        breakout: { at: row.decisionAt - 5000, knownAt: row.decisionAt - 4000, displacement },
      },
    },
  };
  return { ...development, features: contextFeaturesForFit(clone(development)) };
};
it.each([
  'context_trendMature',
  'context_impulseRatio',
  'context_protectedDistance',
  'context_opposingFrames',
  'context_breakoutQuality',
])(
  'recovers a known held-out relationship with %s via the offline contextual projection',
  (key) => {
    const rows = Array.from({ length: 576 }, (_, i) => {
      const row = synthetic(i);
      return {
        ...row,
        features: { momentum_return1: row.features.momentum_return1, [key]: row.features[key] },
      };
    });
    const research = researchFeatures({ rows, asOf: publication });
    const fold = research.folds[0];
    expect(fold.selected).toEqual(expect.arrayContaining([key, 'momentum_return1']));
    expect(fold.test.accuracy).toBe(1);
    expect(research.effectiveness[key].heldOut).toBeTruthy();
    const chronological = walkForward(trainingExamples(rows, publication).examples).at(-1);
    const { model, metrics } = fitExpandedModel(chronological);
    expect(metrics.test.accuracy).toBe(1);
    expect(model.columns.map((column) => column.key)).toContain(key);
    for (const row of rows.slice(-2)) {
      const forecast = predictExpandedModel(clone(model), row.features);
      expect(forecast.direction).toBe(row.direction);
      const { terms } = explainPrediction(model, row.features, forecast);
      const registry = getFeatureRegistry({
        name: 'expanded',
        model,
        features: row.features,
        training: chronological.training,
        contributions: terms,
      });
      expect(find(registry, key)).toMatchObject({ selected: true, active: true, material: true });
    }
    expect(predictExpandedModel({ ...model, projection: 'other' }, rows[0].features)).toBeNull();
    expect(predictExpandedModel(model, {})).toBeNull();
    const changed = clone(chronological);
    for (const row of changed.test) {
      row.features[key] = 1e6;
      row.outcome = 'UP';
    }
    expect(fitExpandedModel(changed).model).toEqual(model);
  },
);

it('learns a nonlinear interaction with trees, separates unused columns and rejects systematic gains from a balanced null', () => {
  const rows = Array.from({ length: 768 }, (_, i) => {
    const a = i % 2,
      b = Number(i % 6 < 2),
      noise = Number(i % 12 < 6);
    return {
      features: { legProgress: a, structuralRisk: b, shortImpulse: noise },
      outcome: a === b ? 'UP' : 'DOWN',
    };
  });
  const training = rows.slice(0, 576),
    test = rows.slice(576);
  const inputs = encodeTraining(training, ['legProgress', 'structuralRisk', 'shortImpulse']);
  const trees = clone(fitBoosted(training, inputs));
  const linear = fitLogistic(training, inputs);
  const accuracy = (model) =>
    test.filter((row) => modelScore(model, row.features) >= 0 === (row.outcome === 'UP')).length /
    test.length;
  expect(accuracy(trees)).toBe(1);
  expect(accuracy(linear)).toBeLessThan(0.8);
  for (const fit of [fitLogistic, fitBoosted]) {
    expect(accuracy(fit(training, inputs.slice(-1)))).toBe(0.5);
  }
  const registry = getFeatureRegistry({
    name: 'boosted',
    model: trees,
    features: test[0].features,
  });
  expect(find(registry, 'shortImpulse')).toMatchObject({
    selected: true,
    active: false,
    status: 'unused_by_trees',
  });
});
