import {
  modelScore,
  sigmoid,
  standardizedValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { TRAINING_POLICY as policy } from './training.config.js';

// Welford statistics use only the rows included in this particular fit.
// The column ordering is part of the serialized model for deterministic replay.
export const trainingColumns = (rows, keys) => {
  const columns = [];
  for (const key of keys) {
    let count = 0,
      center = 0,
      sumSquares = 0;
    for (const { features } of rows) {
      const value = features[key];
      if (!Number.isFinite(value)) continue;
      count++;
      const delta = value - center;
      center += delta / count;
      sumSquares += delta * (value - center);
    }
    if (count < policy.minimumClassCount) continue;
    const scale = Math.sqrt(sumSquares / count);
    if (Number.isFinite(scale) && scale > 0)
      columns.push({ key, center, scale, missingFlag: false });
    const absent = rows.length - count;
    if (absent >= policy.minimumClassCount) {
      const frequency = absent / rows.length;
      columns.push({
        key,
        center: frequency,
        scale: Math.sqrt(frequency * (1 - frequency)),
        missingFlag: true,
      });
    }
  }
  return columns;
};

export const encodeTraining = (rows, keys) =>
  trainingColumns(rows, keys).map((column) => ({
    column,
    values: Float64Array.from(rows, (row) => standardizedValue(column, row.features[column.key])),
  }));

export const labels = (rows) => Float64Array.from(rows, (row) => Number(row.outcome === 'UP'));

export const baseLogit = (target) => {
  const up = target.reduce((sum, value) => sum + value, 0);
  return Math.log((up + 0.5) / (target.length - up + 0.5));
};

// A quadratic upper bound on Bernoulli loss uses curvature 1/4. Each
// coordinate update decreases that bound, with no penalty on the intercept.
export const fitLogistic = (rows, encoded, recency = false) => {
  const target = labels(rows);
  const importance = Float64Array.from(rows, (row) =>
    recency ? 2 ** ((row.decisionAt - rows.at(-1).decisionAt) / policy.halfLifeMs) : 1,
  );
  const total = importance.reduce((sum, value) => sum + value, 0);
  const penalty = 4 * total * policy.ridge;
  const curvature = encoded.map(({ values }) =>
    values.reduce((sum, value, i) => sum + importance[i] * value ** 2, penalty),
  );
  const weights = Array(encoded.length).fill(0);
  let intercept = baseLogit(target);
  const scores = new Float64Array(rows.length).fill(intercept);
  const residual = new Float64Array(rows.length);
  for (let step = 0; step < policy.iterations; step++) {
    let delta = 0;
    for (let i = 0; i < target.length; i++) {
      residual[i] = 4 * (target[i] - sigmoid(scores[i]));
      delta += residual[i] * importance[i];
    }
    delta /= total;
    intercept += delta;
    for (let i = 0; i < target.length; i++) {
      scores[i] += delta;
      residual[i] -= delta;
    }
    let change = Math.abs(delta);
    for (let j = 0; j < encoded.length; j++) {
      const values = encoded[j].values;
      let gradient = -penalty * weights[j];
      for (let i = 0; i < values.length; i++) gradient += values[i] * residual[i] * importance[i];
      const move = gradient / curvature[j];
      weights[j] += move;
      change = Math.max(change, Math.abs(move));
      for (let i = 0; i < values.length; i++) {
        const shift = values[i] * move;
        scores[i] += shift;
        residual[i] -= shift;
      }
    }
    if (change < 1e-7) break;
  }
  return {
    algorithm: 'logistic',
    columns: encoded.map((entry) => entry.column),
    intercept,
    weights,
  };
};

// Fit a monotone logistic calibrator to out-of-training logits. Shrink toward
// identity when calibration is weak. The next chronological block compares
// this fixed transform against retaining the raw probability.
export const fitPlatt = (model, rows) => {
  const scores = rows.map((row) => modelScore(model, row.features));
  const target = labels(rows);
  const norm = scores.reduce((sum, value) => sum + value ** 2, 0);
  if (!norm) return null;
  let intercept = 0,
    slope = 1;
  for (let step = 0; step < policy.iterations; step++) {
    let bias = -intercept,
      gradient = 1 - slope,
      sum = 0;
    for (let i = 0; i < scores.length; i++) {
      const error = target[i] - sigmoid(intercept + slope * scores[i]);
      bias += error;
      gradient += error * scores[i];
      sum += scores[i];
    }
    const delta = bias / (rows.length / 4 + 1);
    intercept += delta;
    slope = Math.max(0, slope + (gradient - (sum * delta) / 4) / (norm / 4 + 1));
  }
  return { intercept, slope };
};
