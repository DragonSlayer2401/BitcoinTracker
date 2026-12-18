import {
  applyPlatt,
  modelScore,
  sigmoid,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { BASELINE_FEATURES, TRAINING_POLICY as policy } from './training.config.js';
import { fitBoosted } from './boosting.utils.js';
import { encodeTraining, fitLogistic, fitPlatt } from './logistic.utils.js';
import { mean, squaredError } from './probabilityScores.utils.js';

const families = new Set([
  'momentum',
  'trend',
  'volatility',
  'efficiency',
  'volume',
  'structure',
  'pattern',
  'regime',
  'path',
  'conflict',
  'timing',
  'pressure',
]);
export const familyOf = (key) => key.split('_')[0];

// Registry diagnostics and candidate fitting must agree on which families
// enter each variant before support and variation checks.
export const acceptsOpeningInput = (variant, key) => {
  if (!families.has(familyOf(key))) return false;
  if (variant === 'pressure' || !variant) return true;
  if (familyOf(key) === 'pressure') return false;
  if (['logistic', 'rolling', 'recency'].includes(variant)) return BASELINE_FEATURES.includes(key);
  if (variant === 'regime')
    return (
      BASELINE_FEATURES.includes(key) || familyOf(key) === 'regime' || key.endsWith('Interaction')
    );
  return true;
};

// All variants use identical chronological windows except the explicitly
// named rolling and exponentially weighted training experiments.
const fitVariants = (training) => {
  const all = new Set();
  for (const row of training) for (const key of Object.keys(row.features)) all.add(key);
  const keys = [...all].filter((key) => acceptsOpeningInput('pressure', key)).sort();
  const encoded = encodeTraining(training, keys);
  const select = (variant) =>
    encoded.filter(({ column }) => acceptsOpeningInput(variant, column.key));
  const technical = select('technical');
  const baseline = select('logistic');
  const regime = select('regime');
  const variants = {
    logistic: fitLogistic(training, baseline),
    regime: fitLogistic(training, regime),
    technical: fitLogistic(training, technical),
    pressure: fitLogistic(training, encoded),
    boosted: fitBoosted(training, technical),
    recency: fitLogistic(training, baseline, true),
  };
  if (training.length > policy.rollingRows) {
    const rolling = training.slice(-policy.rollingRows);
    const columns = encodeTraining(rolling, BASELINE_FEATURES);
    const ups = rolling.filter((row) => row.outcome === 'UP').length;
    if (columns.length && Math.min(ups, rolling.length - ups) >= policy.minimumClassCount)
      variants.rolling = fitLogistic(rolling, columns);
  }
  if ([...all].some((key) => key.startsWith('short_'))) {
    const short = keys
      .filter((key) => acceptsOpeningInput('shortHistory', key))
      .map((key) => (all.has('short_' + key) ? 'short_' + key : key));
    variants.shortHistory = fitLogistic(training, encodeTraining(training, short));
  }
  return { encoded, variants };
};

// A single noisy split cannot displace the simple model on a marginal gain.
// This is a model-selection heuristic, never a significance or promotion test.
const improves = (losses, baseline, selection) => {
  const changes = losses.map((loss, i) => baseline[i] - loss);
  const average = mean(changes);
  const blocks = new Map();
  for (const [i, row] of selection.entries()) {
    const key = Math.floor(row.startsAt / 7_200_000);
    blocks.set(key, (blocks.get(key) ?? 0) + changes[i] - average);
  }
  if (blocks.size < 2) return false;
  const sumSquares = [...blocks.values()].reduce((sum, residual) => sum + residual ** 2, 0);
  const error = Math.sqrt((sumSquares * blocks.size) / (blocks.size - 1)) / changes.length;
  return average > error + Number.EPSILON;
};

export const selectCalibration = (model, calibration, selection) => {
  const platt = fitPlatt(model, calibration);
  const scores = selection.map((row) => modelScore(model, row.features));
  const errors = (method) =>
    scores.map((score, i) => squaredError(method(score), selection[i].outcome));
  const raw = errors(sigmoid);
  const adjusted = platt ? errors((score) => applyPlatt(score, platt)) : null;
  const calibrated = adjusted && improves(adjusted, raw, selection);
  return {
    model: { ...model, platt, calibrationMethod: calibrated ? 'platt' : 'none' },
    losses: calibrated ? adjusted : raw,
    rawBrier: mean(raw),
    plattBrier: adjusted ? mean(adjusted) : null,
  };
};

export const fitExperiments = ({ training, calibration, selection }) => {
  const { encoded, variants } = fitVariants(training);
  if (!variants.logistic.columns.length) return null;
  const experiments = Object.fromEntries(
    Object.entries(variants).map(([name, model]) => [
      name,
      selectCalibration(model, calibration, selection),
    ]),
  );
  // A complexity screen, not a power estimate. Grow the required training
  // support with the number of candidate histogram splits searched per node.
  const columns = variants.boosted.columns.length;
  const splits = columns * (policy.treeBins - 1);
  const required = policy.minimumLeaf * 2 ** policy.treeDepth * Math.ceil(Math.log2(1 + splits));
  const boosting = {
    columns,
    training: training.length,
    required,
    eligible:
      training.length >= required &&
      improves(experiments.boosted.losses, experiments.logistic.losses, selection) &&
      improves(experiments.boosted.losses, experiments.technical.losses, selection),
  };
  let selected = 'logistic';
  for (const [name, { losses }] of Object.entries(experiments)) {
    if (name === 'shortHistory' || !improves(losses, experiments.logistic.losses, selection))
      continue;
    if (name === 'boosted' && !boosting.eligible) continue;
    if (name === 'pressure' && !improves(losses, experiments.technical.losses, selection)) continue;
    if (mean(losses) < mean(experiments[selected].losses)) selected = name;
  }
  return {
    selected,
    encoded,
    experiments,
    boosting,
    rollingStart: training.at(-policy.rollingRows)?.decisionAt,
  };
};

const rate = (rows) => mean(rows.map((row) => Number(row.outcome === 'UP')));
export const evaluateExperiments = (fold, { selected, experiments }) => {
  const known = [...fold.training, ...fold.calibration, ...fold.selection];
  const majority = rate(known) >= 0.5 ? 'UP' : 'DOWN';
  const rollingBaseRate = rate(known.slice(-policy.blockRows));
  return fold.test.map(
    ({ features, outcome, startsAt, v2Direction, marketProbability, evidence }) => {
      const recent = features.momentum_return5;
      const momentum =
        Number.isFinite(recent) && recent !== 0 ? (recent > 0 ? 'UP' : 'DOWN') : null;
      const predictions = {
        alwaysUp: 'UP',
        alwaysDown: 'DOWN',
        majority,
        rollingBaseRate,
        // With unknown target and no directional drift the benchmark assigns
        // equal odds. It does not treat rounding ties as observed outcomes.
        randomWalk: 0.5,
        momentum,
        meanReversion: momentum ? (momentum === 'UP' ? 'DOWN' : 'UP') : null,
        v2: v2Direction,
        market: marketProbability,
      };
      for (const [name, { model }] of Object.entries(experiments)) {
        const score = modelScore(model, features);
        const raw = sigmoid(score);
        const platt = applyPlatt(score, model.platt);
        predictions[name] = model.calibrationMethod === 'platt' ? platt : raw;
        if (name === selected) {
          predictions.raw = raw;
          predictions.platt = platt;
          predictions.selected = predictions[name];
        }
        if (['pressure', 'technical', 'shortHistory'].includes(name))
          predictions[name + 'Raw'] = raw;
      }
      return {
        features,
        outcome,
        startsAt,
        predictions,
        primaryPath: evidence?.primaryPath,
        hypothesis: evidence?.hypothesis,
      };
    },
  );
};
