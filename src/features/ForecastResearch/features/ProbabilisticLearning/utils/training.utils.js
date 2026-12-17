import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { TRAINING_POLICY as policy } from './training.config.js';
import { collectExamples, walkForward } from './walkForward.utils.js';
import { evaluateExperiments, fitExperiments } from './experiments.utils.js';
import { compareMethod, scoreMethod } from './probabilityScores.utils.js';
import { priceBenchmarks, scorePrices } from './priceBenchmarks.utils.js';
import {
  familyAblations,
  featureCorrelations,
  permutationReview,
  pressureDiagnostics,
  summarizeImportance,
} from './featureDiagnostics.utils.js';

// This is a historical screening result for the frozen outer test samples.
// Neither a pass nor a failure controls access to shadow predictions.
const checkBenchmarks = (comparisons) => {
  const controls = {
    randomWalk: comparisons.randomWalk.brierReduction,
    rollingBaseRate: comparisons.rollingBaseRate.brierReduction,
    majority: comparisons.majority.accuracyGain,
    alwaysUp: comparisons.alwaysUp.accuracyGain,
    alwaysDown: comparisons.alwaysDown.accuracyGain,
  };
  const failed = Object.keys(controls).filter((name) => !(controls[name]?.interval?.[0] > 0));
  return { status: failed.length ? 'unsupported' : 'supported', failed, controls };
};

const scoreFolds = (rows) => {
  const names = new Set(rows.flatMap((row) => Object.keys(row.predictions)));
  const validation = Object.fromEntries([...names].map((name) => [name, scoreMethod(rows, name)]));
  const comparisons = Object.fromEntries(
    [...names]
      .filter((name) => name !== 'selected')
      .map((name) => [name, compareMethod(rows, name)]),
  );
  const incremental = {
    indicatorWarmup: compareMethod(rows, 'shortHistoryRaw', 'technicalRaw'),
    pressure: compareMethod(rows, 'technicalRaw', 'pressureRaw'),
    platt: compareMethod(rows, 'raw', 'platt'),
    boosting: compareMethod(rows, 'technical', 'boosted'),
  };
  return { validation, comparisons, incremental, benchmarkCheck: checkBenchmarks(comparisons) };
};

const makeArtifact = (fit, periods, validationMetrics, publishedAt) => {
  const { model } = fit.experiments[fit.selected];
  const rolling = fit.selected === 'rolling';
  return {
    modelVersion: 'bitcoin-probabilistic-v3',
    featureSchemaVersion: openingFeatureVersion,
    target: 'official_settlement_up',
    publishedAt,
    trainingStart: rolling ? fit.rollingStart : periods.training.first,
    trainingEnd: periods.training.last,
    trainingExamples: rolling ? policy.rollingRows : periods.training.count,
    calibrationExamples: periods.calibration.count,
    selectionExamples: periods.selection.count,
    validationExamples: periods.test.count,
    validationEnd: periods.test.availableAt,
    hyperparameters: { ...policy, variant: fit.selected },
    validationMetrics,
    ...model,
  };
};

// One nested chronological experiment. Selection and calibration are finished
// before opening the outer test. Every issued artifact is the exact last
// frozen fit, never a refit on its own test labels. All results here are
// historical diagnostics, independent of prospective promotion evidence.
export const trainCandidate = (rows, publishedAt) => {
  if (!Array.isArray(rows) || !Number.isSafeInteger(publishedAt) || publishedAt <= 0)
    throw new TypeError('Training requires rows and a valid publication cutoff.');
  const { examples, exclusions } = collectExamples(rows, publishedAt);
  const folds = walkForward(examples);
  const report = {
    policy,
    received: rows.length,
    eligible: examples.length,
    exclusions,
    required: policy.initialRows + 3 * policy.blockRows,
    folds: [],
    importance: [],
    validation: null,
    benchmarkCheck: { status: 'insufficient_history' },
  };
  const evaluated = [],
    prices = [],
    permutations = [];
  let artifact = null;
  for (const fold of folds) {
    const { periods, purged } = fold;
    const fit = fold.usable ? fitExperiments(fold) : null;
    if (!fit) {
      const reason = fold.usable
        ? 'no_varying_baseline_features'
        : 'insufficient_mature_examples_or_classes';
      report.folds.push({ periods, purged, reason });
      continue;
    }
    const test = evaluateExperiments(fold, fit);
    evaluated.push(...test);
    prices.push(...priceBenchmarks(fold));
    permutations.push(permutationReview(fit.experiments.pressure.model, test));
    const selectedMetrics = scoreMethod(test, 'selected');
    const selection = Object.fromEntries(
      Object.entries(fit.experiments).map(([name, experiment]) => [
        name,
        {
          rawBrier: experiment.rawBrier,
          plattBrier: experiment.plattBrier,
          calibration: experiment.model.calibrationMethod,
        },
      ]),
    );
    report.folds.push({
      periods,
      purged,
      selection,
      selected: fit.selected,
      boosting: fit.boosting,
      metrics: selectedMetrics,
    });
    if (fold === folds.at(-1)) {
      artifact = makeArtifact(fit, periods, selectedMetrics, publishedAt);
      artifact.benchmarkCheck = checkBenchmarks(
        Object.fromEntries(
          ['randomWalk', 'rollingBaseRate', 'majority', 'alwaysUp', 'alwaysDown'].map((name) => [
            name,
            compareMethod(test, name),
          ]),
        ),
      );
      report.correlations = featureCorrelations(fold.training, fit.encoded);
      report.ablation = familyAblations(fold, fit);
    }
  }
  if (evaluated.length) {
    Object.assign(report, scoreFolds(evaluated));
    report.importance = summarizeImportance(permutations);
    report.pressure = pressureDiagnostics(evaluated);
    report.priceBenchmarks = scorePrices(prices);
  }
  if (!artifact) report.reason = report.folds.at(-1)?.reason ?? 'insufficient_verified_history';
  return { status: artifact ? 'ready' : 'insufficient_data', artifact, report };
};
