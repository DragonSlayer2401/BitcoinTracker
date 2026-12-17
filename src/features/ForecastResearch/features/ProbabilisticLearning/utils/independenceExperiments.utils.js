import {
  applyPlatt,
  modelScore,
  sigmoid,
  standardizedValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { selectCalibration } from './experiments.utils';
import { encodeTraining, fitLogistic } from './logistic.utils';
import { TRAINING_POLICY } from './training.config';
import { collectExamples, walkForward } from './walkForward.utils';
import { compareMethod, isProbability, mean, scoreMethod } from './probabilityScores.utils';
import {
  conditionalRanking,
  groupMetrics,
  hasSide,
  measureAgreement,
} from './predictionAgreement.utils';

// A positive list keeps projections, selections, missing-pattern flags and
// derived interactions out, even if the training receipt grows new fields.
const measurementKeys = [
  'chart_ema9Acceleration',
  'chart_ema9Change',
  'chart_obvChange',
  'chart_vwapDistance',
];
const measurements = (row) =>
  Object.fromEntries(measurementKeys.map((key) => [key, row.features[key]]));
const columnsFor = (rows) => Object.keys(rows[0].features).sort();
const fit = ({ training, calibration, selection }, project) => {
  const inputs = (rows) => rows.map((row) => ({ ...row, features: project(row) }));
  const train = inputs(training);
  const model = fitLogistic(train, encodeTraining(train, columnsFor(train)));
  if (!model.columns.length) throw new Error('No usable research predictors.');
  return selectCalibration(model, inputs(calibration), inputs(selection)).model;
};

const probability = (model, features) => {
  const score = modelScore(model, features);
  return model.calibrationMethod === 'platt' ? applyPlatt(score, model.platt) : sigmoid(score);
};

export const explainLogistic = (model, features) => {
  const effects = [];
  const logit = modelScore(model, features, (i, contribution) => {
    const column = model.columns[i];
    const value = features[column.key];
    effects.push({ key: column.key, value, z: standardizedValue(column, value), contribution });
  });
  return {
    logit,
    effects: effects.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
  };
};

export const summarizeEffects = (model, rows) =>
  model.columns.map((column, index) => {
    const effects = rows.map(
      (row) => standardizedValue(column, row.features[column.key]) * model.weights[index],
    );
    return {
      ...column,
      coefficient: model.weights[index],
      meanSigned: mean(effects),
      meanAbsolute: mean(effects.map(Math.abs)),
    };
  });

const stages = ['training', 'calibration', 'selection'];
const rawInputs = (row) => row.market.features;
const sameFit = (stored, refit) =>
  Object.keys(refit).every((key) => JSON.stringify(stored[key]) === JSON.stringify(refit[key]));

export const prepareIndependenceStudy = (model, observations) => {
  if (
    model.origin !== 'reconstructed' ||
    model.algorithm !== 'logistic' ||
    !Number.isSafeInteger(model.asOf) ||
    model.asOf <= 0 ||
    !Number.isSafeInteger(model.publishedAt) ||
    model.asOf > model.publishedAt ||
    JSON.stringify(model.hyperparameters) !== JSON.stringify(TRAINING_POLICY)
  )
    throw new Error('This study requires the matching historical logistic training policy.');
  const { examples } = collectExamples(observations, model.asOf);
  const fold = walkForward(examples).at(-1);
  if (
    examples.length !== observations.length ||
    !fold?.usable ||
    fold.training.length !== model.trainingExamples ||
    fold.training.at(-1).decisionAt !== model.trainingEnd ||
    fold.training[0].decisionAt !== model.trainingStart ||
    fold.periods.test.availableAt !== model.validationEnd
  )
    throw new Error('The original chronological split could not be reproduced.');
  const refit = fit(fold, measurements);
  if (!sameFit(model, refit))
    throw new Error(
      'The decision-free refit differs from the stored artifact. Check model provenance.',
    );
  // Missing hourly receipts never shift fold boundaries. Also refit the
  // measurement model on exactly the dates used to fit the raw model.
  const common = Object.fromEntries(
    stages.map((stage) => [stage, fold[stage].filter((row) => row.market)]),
  );
  const counts = Object.fromEntries(stages.map((stage) => [stage, common[stage].length]));
  const supported = stages.every(
    (stage) =>
      common[stage].length >= 0.75 * fold[stage].length &&
      ['UP', 'DOWN'].every(
        (side) =>
          common[stage].filter((row) => row.outcome === side).length >=
          TRAINING_POLICY.minimumClassCount,
      ),
  );
  const raw = supported ? fit(common, rawInputs) : null;
  const matched = supported ? fit(common, measurements) : null;
  const trainingUp = fold.training.filter((row) => row.outcome === 'UP').length;
  const firstTest = fold.test[0].startsAt;
  const lastTest = fold.test.at(-1).startsAt;
  const partition = new Map(
    stages.flatMap((stage) => fold[stage].map((row) => [row.startsAt, stage])),
  );
  const reconstruct = (row) => {
    const probabilityUp = probability(model, row.features);
    return { ...row, probabilityUp, direction: probabilityUp >= 0.5 ? 'UP' : 'DOWN' };
  };
  const history = examples.map((row) => {
    const stage =
      row.startsAt > lastTest
        ? 'unusedTail'
        : row.startsAt >= firstTest
          ? 'test'
          : (partition.get(row.startsAt) ?? 'purged');
    return reconstruct({ ...row, stage });
  });
  const score = (row) => {
    const predictions = {
      incumbent: row.v2Direction,
      A: row.probabilityUp,
      B: probability(refit, measurements(row)),
      C: raw && row.market ? probability(raw, rawInputs(row)) : null,
      D: row.market?.momentum ?? null,
      E: row.market?.reversion ?? null,
      matchedRefit: matched && row.market ? probability(matched, measurements(row)) : null,
      even: 0.5,
      prevalence: trainingUp / fold.training.length,
    };
    if (predictions.A !== predictions.B)
      throw new Error('Unexpected live or historical score mismatch.');
    return { ...row, predictions };
  };
  return {
    history,
    reconstruct,
    score,
    metadata: {
      periods: fold.periods,
      purged: fold.purged,
      trainingUp,
      trainingDown: fold.training.length - trainingUp,
      trainingUpRate: trainingUp / fold.training.length,
      decisionFreeRefitExact: true,
      commonCounts: counts,
      raw,
      matched,
    },
  };
};

const side = (value) => (isProbability(value) ? (value >= 0.5 ? 'UP' : 'DOWN') : value);
const rank = (value) => (isProbability(value) ? value : Number(value === 'UP'));
const experiments = ['A', 'B', 'C', 'D', 'E'];
const modelNames = ['incumbent', ...experiments, 'matchedRefit'];
const compareShadows = (rows) => {
  const methods = Object.fromEntries(
    modelNames.map((name) => {
      const prediction = (row) => row.predictions[name];
      const { calibration, ...scores } = scoreMethod(rows, name);
      const calls = rows.map((row) => ({ ...row, direction: side(prediction(row)) }));
      return [
        name,
        {
          ...scores,
          up: calls.filter((row) => row.direction === 'UP').length,
          vsIncumbent: compareMethod(rows, 'incumbent', name),
          vsA: compareMethod(rows, 'A', name),
          conditionalRanking: conditionalRanking(rows, (row) => rank(prediction(row))),
        },
      ];
    }),
  );
  const pairwise = {};
  for (const [i, name] of modelNames.entries())
    for (const other of modelNames.slice(i + 1)) {
      const pairs = rows.map((row) => ({
        ...row,
        v2Direction: side(row.predictions[name]),
        direction: side(row.predictions[other]),
      }));
      const { identical, agreement, kappa } = measureAgreement(pairs);
      pairwise[name + '/' + other] = { identical, agreement, kappa };
    }
  return {
    paired: rows.length,
    methods,
    pairwise,
    brierVsEven: compareMethod(rows, 'even', 'A').brierReduction,
    brierVsPrevalence: compareMethod(rows, 'prevalence', 'A').brierReduction,
    rawVsMatched: compareMethod(rows, 'matchedRefit', 'C'),
  };
};

export const evaluateShadows = (rows) => {
  const allFive = rows.filter(
    (row) =>
      hasSide(row.outcome) && experiments.every((name) => hasSide(side(row.predictions[name]))),
  );
  const complete = rows.filter((row) =>
    modelNames.every((name) => hasSide(side(row.predictions[name]))),
  );
  const settled = complete.filter((row) => hasSide(row.outcome));
  return {
    considered: rows.length,
    includingIncumbentSkips: Object.fromEntries(
      experiments.map((name) => {
        const { correct, scored, accuracy, brier } = scoreMethod(allFive, name);
        return [name, { correct, scored, accuracy, brier }];
      }),
    ),
    unavailable: rows.length - complete.length,
    unscored: complete.length - settled.length,
    ...compareShadows(settled),
    byIncumbent: groupMetrics(settled, (row) => row.v2Version, compareShadows),
  };
};
