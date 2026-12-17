import {
  applyPlatt,
  modelScore,
  sigmoid,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import {
  BASELINE_FEATURES,
  TRAINING_POLICY as policy,
} from '../../ProbabilisticLearning/utils/training.config';
import { fitBoosted } from '../../ProbabilisticLearning/utils/boosting.utils';
import { encodeTraining, fitLogistic } from '../../ProbabilisticLearning/utils/logistic.utils';
import { selectCalibration } from '../../ProbabilisticLearning/utils/experiments.utils';
import { scoreProbabilities } from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { COMBINED_FAMILIES, CONTEXT_FAMILIES, CONTEXT_MODELS } from './contextModels.config';

const combined = COMBINED_FAMILIES.flatMap((name) => CONTEXT_FAMILIES[name]);
const definingInputs = {
  ...CONTEXT_FAMILIES,
  base: BASELINE_FEATURES,
  G: combined,
  boosted: combined,
};

const allowedKeys = (name) => {
  if (name === 'H') return CONTEXT_FAMILIES.H;
  if (name === 'pressure' || name === 'analog')
    return [...BASELINE_FEATURES, ...combined, ...CONTEXT_FAMILIES[name]];
  return [...BASELINE_FEATURES, ...definingInputs[name]];
};

// Encode once per chronological training window. Feature support, scale and
// inclusion are decided without looking at calibration, selection or test.
// Isolated and joint models use the same selected keys for each family.
const selectInputs = (training) => {
  const encoded = encodeTraining(training, [
    ...BASELINE_FEATURES,
    ...Object.values(CONTEXT_FAMILIES).flat(),
  ]);
  const varying = new Set(
    encoded.filter(({ column }) => !column.missingFlag).map(({ column }) => column.key),
  );
  const budget = Math.max(2, Math.floor(training.length / policy.blockRows));
  const selected = new Set(BASELINE_FEATURES);
  for (const [name, keys] of Object.entries(CONTEXT_FAMILIES)) {
    const count = name === 'H' ? keys.length : budget;
    for (const key of keys.filter((key) => varying.has(key)).slice(0, count)) selected.add(key);
  }
  return encoded.filter(({ column }) => selected.has(column.key) && varying.has(column.key));
};

// No model can claim a directional test of a family whose every selected
// input was unavailable. Partial records retain V3 training-mean handling.
export const evaluateContextFit = (name, model, features, explain = false) => {
  const { columns, platt, calibrationMethod } = model;
  if (
    !columns.some(({ key }) => definingInputs[name].includes(key) && Number.isFinite(features[key]))
  )
    return null;
  const contributions = [];
  const explainTerm = (i, effect) => {
    const { key, missingFlag } = columns[i];
    if (effect) contributions.push({ feature: missingFlag ? key + ' (missing)' : key, effect });
  };
  const score = modelScore(model, features, explain ? explainTerm : null);
  const rawProbabilityUp = sigmoid(score);
  const plattProbabilityUp = applyPlatt(score, platt);
  const calibrated = calibrationMethod === 'platt';
  const probabilityUp = calibrated ? plattProbabilityUp : rawProbabilityUp;
  if (!Number.isFinite(probabilityUp)) throw new Error('Invalid contextual estimate.');
  return {
    probabilityUp,
    probabilityDown: 1 - probabilityUp,
    rawProbabilityUp,
    plattProbabilityUp,
    direction: probabilityUp >= 0.5 ? 'UP' : 'DOWN',
    calibrationStatus: calibrated ? 'platt_fitted' : 'uncalibrated',
    ...(explain && {
      contributions: contributions
        .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))
        .slice(0, 6),
    }),
  };
};

const scoreTest = (name, model, test) => {
  const rows = [];
  for (const { features, outcome } of test) {
    const forecast = evaluateContextFit(name, model, features);
    if (forecast) rows.push({ probabilityUp: forecast.probabilityUp, outcome });
  }
  const { scored, accuracy, brier, logLoss, ece } = scoreProbabilities(rows);
  return { scored, accuracy, brier, logLoss, ece };
};

export const fitContextFold = ({ training, calibration, selection, test }) => {
  const encoded = selectInputs(training);
  const models = {};
  const scores = {};
  for (const name of CONTEXT_MODELS) {
    const keys = allowedKeys(name);
    const inputs = encoded.filter(({ column }) => keys.includes(column.key));
    const represents = (family) =>
      inputs.some(({ column }) => definingInputs[family].includes(column.key));
    if (
      !represents(name) ||
      (name !== 'H' && !represents('base')) ||
      (['pressure', 'analog'].includes(name) && !represents('G'))
    )
      continue;
    const fit = name === 'boosted' ? fitBoosted(training, inputs) : fitLogistic(training, inputs);
    const { model, rawBrier, plattBrier } = selectCalibration(fit, calibration, selection);
    models[name] = model;
    scores[name] = {
      algorithm: model.algorithm,
      calibration: model.calibrationMethod,
      columns: model.columns.length,
      selection: { rawBrier, plattBrier },
      test: scoreTest(name, model, test),
    };
  }
  return { models, scores };
};
