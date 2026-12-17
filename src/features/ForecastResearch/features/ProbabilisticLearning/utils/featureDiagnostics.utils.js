import {
  modelScore,
  sigmoid,
  standardizedValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { fitLogistic } from './logistic.utils.js';
import { familyOf } from './experiments.utils.js';
import { mean, squaredError } from './probabilityScores.utils.js';

// Measure the same pooled diagnostic logistic model in every outer fold.
// Cyclic shifts preserve neighboring returns without always aligning with
// periodic signals. The shifts are confined to that test fold after fitting.
// A value and its missingness term travel together.
export const permutationReview = (model, rows) => {
  const scores = rows.map((row) => modelScore(model, row.features));
  const original = mean(rows.map((row, i) => squaredError(sigmoid(scores[i]), row.outcome)));
  const groups = new Map();
  model.columns.forEach(({ key }, index) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  });
  return [...groups].map(([feature, indices]) => {
    const effects = rows.map((row) =>
      indices.reduce(
        (sum, index) =>
          sum +
          model.weights[index] * standardizedValue(model.columns[index], row.features[feature]),
        0,
      ),
    );
    const losses = [7, 16, 32, 61].map((shift) =>
      mean(
        rows.map(({ outcome }, i) => {
          const logit = scores[i] - effects[i] + effects[(i + shift) % rows.length];
          return squaredError(sigmoid(logit), outcome);
        }),
      ),
    );
    const coefficient = (missingFlag) => {
      const index = indices.find((i) => model.columns[i].missingFlag === missingFlag);
      return index === undefined ? null : model.weights[index];
    };
    return {
      feature,
      coefficient: coefficient(false),
      missingCoefficient: coefficient(true),
      brierIncrease: mean(losses) - original,
      available: rows.filter((row) => Number.isFinite(row.features[feature])).length,
    };
  });
};

export const summarizeImportance = (folds) => {
  const keys = new Set(folds.flatMap((fold) => fold.map((row) => row.feature)));
  return [...keys]
    .map((feature) => {
      const periods = folds.map((fold) => fold.find((row) => row.feature === feature) ?? null);
      const values = periods.filter(Boolean);
      return {
        feature,
        family: familyOf(feature),
        brierIncrease: mean(values.map((row) => row.brierIncrease)),
        coefficient: values.at(-1).coefficient,
        missingCoefficient: values.at(-1).missingCoefficient,
        periods,
      };
    })
    .sort((a, b) => b.brierIncrease - a.brierIncrease);
};

// Refit each reduced model on the same training data. The sign is the
// increase in test Brier loss when omitting this family.
export const familyAblations = ({ training, test }, { encoded, experiments }) => {
  const brier = (model) =>
    mean(test.map((row) => squaredError(sigmoid(modelScore(model, row.features)), row.outcome)));
  const full = brier(experiments.pressure.model);
  const families = new Set(encoded.map(({ column }) => familyOf(column.key)));
  return [...families].map((family) => {
    const reduced = encoded.filter(
      ({ column: { key } }) =>
        familyOf(key) !== family && !(family === 'regime' && key.endsWith('Interaction')),
    );
    const without = brier(fitLogistic(training, reduced));
    return { family, scored: test.length, full, without, brierIncrease: without - full };
  });
};

const pearson = (a, b) => {
  let n = 0,
    x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) continue;
    n++;
    const dx = a[i] - x,
      dy = b[i] - y;
    x += dx / n;
    y += dy / n;
    xx += dx * (a[i] - x);
    yy += dy * (b[i] - y);
    xy += dx * (b[i] - y);
  }
  if (n < 3 || xx <= 0 || yy <= 0) return null;
  const coefficient = xy / Math.sqrt(xx * yy);
  return Number.isFinite(coefficient) ? { n, r: Math.min(1, Math.max(-1, coefficient)) } : null;
};

// Bounded recent training sample. Correlation is descriptive and does not
// feed feature selection. Missing values are excluded pairwise.
export const featureCorrelations = (training, encoded) => {
  const recent = training.slice(-384);
  const columns = encoded
    .filter((entry) => !entry.column.missingFlag)
    .map(({ column: { key } }) => ({
      key,
      values: recent.map((row) => row.features[key]),
    }));
  const pairs = [];
  for (let i = 0; i < columns.length; i++) {
    for (let j = i + 1; j < columns.length; j++) {
      const association = pearson(columns[i].values, columns[j].values);
      if (association) pairs.push({ left: columns[i].key, right: columns[j].key, ...association });
    }
  }
  pairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  return {
    trainingExamples: recent.length,
    compared: pairs.length,
    strongest: pairs.slice(0, 40),
    redundant: pairs.filter((pair) => pair.n >= 30 && Math.abs(pair.r) >= 0.95),
  };
};

export const pressureDiagnostics = (rows) => {
  const groups = new Map();
  const add = (name, row) => {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  };
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.features)) {
      if (
        value === 1 &&
        (key.startsWith('regime_') ||
          key.startsWith('pattern_type_') ||
          key.startsWith('pattern_category_')) &&
        key !== 'regime_confidence'
      )
        add(key, row);
    }
    if (row.primaryPath) add('path_' + row.primaryPath, row);
    if (row.hypothesis) add('hypothesis_' + row.hypothesis, row);
  }
  return Object.fromEntries(
    [...groups].map(([name, group]) => {
      const score = (key) =>
        mean(group.map(({ predictions, outcome }) => squaredError(predictions[key], outcome)));
      const withPressure = score('pressureRaw'),
        withoutPressure = score('technicalRaw');
      return [
        name,
        {
          scored: group.length,
          observed: group.filter((row) => Number.isFinite(row.features.pressure_spot)).length,
          withPressure,
          withoutPressure,
          brierReduction: withoutPressure - withPressure,
        },
      ];
    }),
  );
};
