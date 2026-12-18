import { predictProbability } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { fitArchive } from '../../ProbabilisticLearning/utils/pretraining.utils';
import { walkForward } from '../../ProbabilisticLearning/utils/walkForward.utils';
import { encodeTraining } from '../../ProbabilisticLearning/utils/logistic.utils';
import {
  featureCorrelations,
  permutationReview,
} from '../../ProbabilisticLearning/utils/featureDiagnostics.utils';
import {
  describeProbabilities,
  groupMetrics,
  measureAgreement,
} from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import { summarizeEffects } from '../../ProbabilisticLearning/utils/independenceExperiments.utils';
import { correlation } from './featureMonitoring.utils';

// A retrospective fit check uses the original cohort and cutoff. The saved
// publication time remains authoritative for every prospective prediction.
export const auditArchive = (model, history) => {
  const { artifact, examples, report } = fitArchive(history, model.asOf);
  if (
    !artifact ||
    !Object.entries(artifact).every(
      ([key, value]) =>
        key === 'publishedAt' || JSON.stringify(value) === JSON.stringify(model[key]),
    )
  )
    throw new Error('The original archive fit could not be reproduced.');
  const { training, calibration, selection, test } = walkForward(examples).at(-1);
  const keys = Object.keys(training[0].features).sort();
  const encoded = encodeTraining(training, keys);
  const count = (rows) => ({
    count: rows.length,
    up: rows.filter((row) => row.outcome === 'UP').length,
  });
  const performance = (rows) => {
    const scored = rows.map((row) => ({ ...row, ...predictProbability(model, row.features) }));
    const { calibration, ...scores } = describeProbabilities(scored);
    return {
      ...count(rows),
      predictedUp: scores.up,
      actualUp: count(rows).up,
      ...scores,
      agreement: measureAgreement(scored),
      byRegime: groupMetrics(rows, (row) => row.regime ?? 'Unknown', count),
      association: Object.fromEntries(
        keys.map((key) => [
          key,
          correlation(rows.map((row) => [row.features[key], Number(row.outcome === 'UP')])),
        ]),
      ),
    };
  };
  const tail = examples.filter((row) => row.startsAt > test.at(-1).startsAt);
  return {
    training,
    audit: {
      eligible: examples.length,
      refitExact: true,
      keys,
      columns: model.columns,
      weights: model.weights,
      intercept: model.intercept,
      policy: model.hyperparameters,
      platt: model.platt,
      calibrationMethod: model.calibrationMethod,
      selectionBrier: { raw: report.rawBrier, platt: report.plattBrier },
      purged: report.purged,
      stages: {
        training: performance(training),
        calibration: performance(calibration),
        selection: performance(selection),
        test: performance(test),
        tail: performance(tail),
      },
      correlations: featureCorrelations(training, encoded),
      effects: summarizeEffects(model, test),
      rawPermutation: permutationReview(model, test),
    },
  };
};
