import {
  applyPlatt,
  modelScore,
  sigmoid,
  standardizedValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { mean } from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { featureGroups } from './featureRegistry.utils';

// The same path traversal used to issue the prediction supplies the exact
// parent-to-child increments. Each tree's root is part of the constant term.
const tolerance = 1e-10;
const same = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;

const groupsFor = (key) => {
  const groups = new Set(featureGroups(key));
  if (/^chart_/.test(key)) groups.add('Five-minute chart');
  return [...groups, 'Input · ' + key];
};

// Remove a group's signed logit terms together, including missing indicators.
// This is accounting at the fitted reference, not a new market observation.
// Interacting tree paths are held fixed. Retrained comparisons live separately.
const sensitivity = (terms, score, transform, direction) => {
  const groups = new Map();
  let magnitude = 0;
  for (const { key, effect } of terms) {
    magnitude += Math.abs(effect);
    for (const family of groupsFor(key)) {
      const entry = groups.get(family) ?? { family, net: 0, absolute: 0 };
      entry.net += effect;
      entry.absolute += Math.abs(effect);
      groups.set(family, entry);
    }
  }
  return Array.from(groups.values(), ({ family, net, absolute }) => {
    const probabilityUp = transform(score - net);
    return {
      family,
      probabilityUp,
      flipped: (probabilityUp >= 0.5 ? 'UP' : 'DOWN') !== direction,
      share: magnitude ? absolute / magnitude : null,
    };
  }).sort((a, b) => b.share - a.share);
};

const decompose = (model, features) => {
  const { algorithm, columns, intercept, weights, trees, calibrationMethod, platt } = model;
  const boosted = algorithm === 'boosted';
  const baselineScore = boosted
    ? trees.reduce((sum, tree) => sum + tree.value, intercept)
    : intercept;
  const effects = new Float64Array(columns.length);
  const score = modelScore(model, features, (i, effect) => {
    effects[i] += effect;
  });
  const terms = columns.map((column, i) => {
    const { key, missingFlag, center, scale } = column;
    const value = Number.isFinite(features[key]) ? features[key] : null;
    return {
      key,
      missingFlag,
      center,
      scale,
      value,
      transformed: missingFlag ? Number(value === null) : (value ?? center),
      standardized: standardizedValue(column, value),
      coefficient: boosted ? null : weights[i],
      effect: effects[i],
    };
  });
  const reconstructed = terms.reduce((sum, term) => sum + term.effect, baselineScore);
  const transform = calibrationMethod === 'platt' ? (logit) => applyPlatt(logit, platt) : sigmoid;
  const probabilityUp = transform(score);
  const rawProbabilityUp = sigmoid(score);
  const direction = probabilityUp >= 0.5 ? 'UP' : 'DOWN';
  if (
    !same(score, reconstructed) ||
    !Number.isFinite(probabilityUp) ||
    !['none', 'platt'].includes(calibrationMethod) ||
    terms.some((term) => !Number.isFinite(term.standardized))
  )
    throw new Error('The fitted columns do not reconstruct this prediction.');
  return {
    intercept,
    baselineScore,
    score,
    rawProbabilityUp,
    probabilityUp,
    direction,
    terms,
    transform,
    calibration: {
      method: calibrationMethod,
      ...(calibrationMethod === 'platt' ? platt : { slope: 1, intercept: 0 }),
    },
  };
};

export const explainEvent = (model, features, probability) => {
  const { intercept, terms, score, calibration, rawProbabilityUp, probabilityUp } = decompose(
    model,
    features,
  );
  if (!same(probabilityUp, probability)) throw new Error('Event probability mismatch.');
  return { intercept, terms, score, calibration, rawProbability: rawProbabilityUp, probability };
};

export const explainPrediction = (model, features, forecast, contradictions = []) => {
  const { transform, ...result } = decompose(model, features);
  const { score, terms, direction, rawProbabilityUp, probabilityUp, baselineScore } = result;
  if (
    !same(probabilityUp, forecast.probabilityUp) ||
    !same(rawProbabilityUp, forecast.rawProbabilityUp) ||
    direction !== forecast.direction
  )
    throw new Error('The fitted columns do not reconstruct this prediction.');
  return {
    ...result,
    method: model.algorithm === 'boosted' ? 'tree path' : 'logistic',
    baselineProbabilityUp: sigmoid(baselineScore),
    contradictions,
    sensitivity: sensitivity(terms, score, transform, direction),
  };
};

export const summarizeSensitivity = (calls) => {
  const groups = Object.groupBy(
    calls.flatMap((call) => call.explanation?.sensitivity ?? []),
    (row) => row.family,
  );
  return Object.entries(groups)
    .map(([family, rows]) => ({
      family,
      count: rows.length,
      flips: rows.filter((row) => row.flipped).length,
      dominant: rows.filter((row) => row.share >= 0.5).length,
      meanShare: mean(rows.map((row) => row.share).filter(Number.isFinite)),
    }))
    .sort((a, b) => b.meanShare - a.meanShare);
};
