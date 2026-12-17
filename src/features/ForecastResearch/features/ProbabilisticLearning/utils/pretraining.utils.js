import {
  modelScore,
  sigmoid,
  applyPlatt,
  openingFeatureVersion,
  predictProbability,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { reconstructedSchema } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import { collectExamples, walkForward } from './walkForward.utils';
import { encodeTraining, fitLogistic } from './logistic.utils';
import { selectCalibration } from './experiments.utils';
import { scoreProbabilities } from './probabilityScores.utils';
import { TRAINING_POLICY as policy } from './training.config';

export const requiredExamples = policy.initialRows + 3 * policy.blockRows;

export const fitArchive = (archive, asOf) => {
  const { examples } = collectExamples(
    archive.filter((row) => row.category === 'reconstructed'),
    asOf,
  );
  const report = {
    eligible: examples.length,
    required: requiredExamples,
    origin: 'reconstructed',
    validated: false,
  };
  const fold = walkForward(examples).at(-1);
  if (!fold?.usable) return { report, artifact: null };
  const { training, calibration, selection, test, periods, purged } = fold;
  const columns = encodeTraining(training, Object.keys(training[0].features).sort());
  if (!columns.length) return { report, artifact: null };
  const { model, rawBrier, plattBrier } = selectCalibration(
    fitLogistic(training, columns),
    calibration,
    selection,
  );
  const score = (predict) =>
    scoreProbabilities(test.map((row) => ({ outcome: row.outcome, probabilityUp: predict(row) })));
  const prevalence = training.filter((row) => row.outcome === 'UP').length / training.length;
  const validation = score((row) => {
    const logit = modelScore(model, row.features);
    return model.calibrationMethod === 'platt' ? applyPlatt(logit, model.platt) : sigmoid(logit);
  });
  Object.assign(report, {
    periods,
    purged,
    rawBrier,
    plattBrier,
    validation,
    coin: score(() => 0.5),
    prevalence: score(() => prevalence),
  });
  const artifact = {
    ...model,
    origin: 'reconstructed',
    reconstructedSchema,
    featureSchemaVersion: openingFeatureVersion,
    modelVersion: 'bitcoin-probabilistic-v3',
    target: 'official_settlement_up',
    publishedAt: asOf,
    trainingStart: periods.training.first,
    trainingEnd: periods.training.last,
    trainingExamples: training.length,
    validationEnd: periods.test.availableAt,
    validationMetrics: validation,
    hyperparameters: policy,
  };
  predictProbability(artifact, test[0].features, asOf);
  return { report, artifact, examples };
};
