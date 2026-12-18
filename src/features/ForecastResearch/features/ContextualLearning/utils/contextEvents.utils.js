import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import {
  applyPlatt,
  modelScore,
  sigmoid,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { fitLogistic, encodeTraining } from '../../ProbabilisticLearning/utils/logistic.utils';
import { selectCalibration } from '../../ProbabilisticLearning/utils/experiments.utils';
import {
  isProbability,
  scoreProbabilities,
} from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { TRAINING_POLICY as policy } from '../../ProbabilisticLearning/utils/training.config';
import { walkForward } from '../../ProbabilisticLearning/utils/walkForward.utils';
import { knownOutcome } from './contextRows.utils';
import { contextFeatureSchemaVersion, contextModelVersion } from './contextModels.config';

const settlementEvents = ['continuation', 'reversal', 'nearOpen', 'insufficientMovement'];
const structuralEvents = ['structuralBreak', 'changeOfCharacter'];
const breakoutEvents = ['breakoutSuccess', 'breakoutFailure'];
const modeled = [
  'continuation',
  'reversal',
  ...structuralEvents,
  'failedContinuation',
  ...breakoutEvents,
];

const availableAt = (row, name) => {
  if (typeof row.events?.[name] !== 'boolean') return null;
  if (settlementEvents.includes(name)) return row.settledAt;
  if (!Number.isSafeInteger(row.pathAvailableAt) || row.pathAvailableAt < row.expiresAt)
    return null;
  return Math.max(row.settledAt, row.pathAvailableAt);
};

// Measure progress in the observed trend or breakout direction. Sign changes
// allow the two orientations to share evidence. Only original cutoff values
// enter these models, which never feed the settlement classifier.
const baseKeys = ['recent', 'efficiency', 'volatility', 'target', 'lead'];
const extraKeys = [
  'legProgress',
  'correctionDepth',
  'structuralRisk',
  'opposingVelocity',
  'boundaryResponse',
  'breakAcceptance',
  'frameTransition',
];
export const eventFeatures = (row, name) => {
  const side = breakoutEvents.includes(name) ? row.breakDirection : row.trendDirection;
  if (![1, -1].includes(side)) return null;
  if (structuralEvents.includes(name) && !(row.protectedLevel > 0)) return null;
  if (breakoutEvents.includes(name) || name === 'failedContinuation') {
    const boundary = side === 1 ? row.boundaries?.resistance : row.boundaries?.support;
    if (!(boundary > 0)) return null;
  }
  const { features } = row;
  const aligned = (key) => (Number.isFinite(features[key]) ? features[key] * side : null);
  return {
    recent: aligned('momentum_return5'),
    efficiency: features.efficiency_erSlow,
    volatility: features.volatility_realizedVolatility30,
    target: aligned('targetDistance'),
    lead: features.timing_forecastLead,
    ...Object.fromEntries(extraKeys.map((key) => [key, aligned(key)])),
  };
};

const probability = (fit, features) => {
  const score = modelScore(fit, features);
  return fit.calibrationMethod === 'platt' ? applyPlatt(score, fit.platt) : sigmoid(score);
};
const scores = (rows) => {
  const { scored, accuracy, brier, logLoss, ece } = scoreProbabilities(rows);
  return { scored, accuracy, brier, logLoss, ece };
};
const compare = (rows) => {
  const score = (key) =>
    scores(rows.map((row) => ({ outcome: row.outcome, probabilityUp: row[key] })));
  const base = score('baselineProbability');
  const ridge = score('probability');
  return { base, ridge, brierReduction: ridge.scored ? base.brier - ridge.brier : null };
};

const estimate = (fit, features) => {
  if (
    !fit.ridge.columns.some(({ key }) => extraKeys.includes(key) && Number.isFinite(features[key]))
  )
    return null;
  return {
    baselineProbability: probability(fit.base, features),
    probability: probability(fit.ridge, features),
  };
};

const fitEvent = ({ training, calibration, selection, test, periods }) => {
  const columns = encodeTraining(training, [...baseKeys, ...extraKeys]);
  const base = columns.filter(({ column }) => baseKeys.includes(column.key));
  if (!base.length || base.length === columns.length) return null;
  const train = (inputs) =>
    selectCalibration(fitLogistic(training, inputs), calibration, selection).model;
  const fit = {
    base: train(base),
    ridge: train(columns),
    trainingExamples: training.length,
    validationEnd: periods.test.availableAt,
  };
  const heldOut = [];
  for (const row of test) {
    const forecast = estimate(fit, row.features);
    if (forecast) heldOut.push({ ...forecast, outcome: row.outcome });
  }
  return { fit, scores: compare(heldOut) };
};

// Independent cutoff purges matter here. Coinbase path bars can arrive after
// the settlement label. A missing future path is never a negative example.
export const fitEventModels = (examples, cutoff, maximumRows) => {
  const models = {};
  const report = {};
  for (const name of modeled) {
    const labels = [];
    for (const row of examples) {
      const time = availableAt(row.source, name);
      if (!time || time > cutoff) continue;
      const features = eventFeatures(row.source, name);
      if (!features) continue;
      labels.push({
        ...row,
        features,
        settledAt: time,
        labelAvailableAt: time,
        outcome: row.source.events[name] ? 'UP' : 'DOWN',
      });
    }
    const end = labels.length - (labels.length % policy.blockRows);
    const folds = walkForward(labels.slice(Math.max(0, end - maximumRows), end));
    const performance = [];
    for (const fold of folds) {
      const run = fold.usable ? fitEvent(fold) : null;
      performance.push({ periods: fold.periods, purged: fold.purged, scores: run?.scores ?? null });
      if (run && fold === folds.at(-1)) models[name] = run.fit;
    }
    report[name] = { eligible: labels.length, ready: !!models[name], folds: performance };
  }
  return { models, report };
};

export const predictEventModels = (models, row, publishedAt) => {
  const events = {};
  for (const [name, fit] of Object.entries(models)) {
    if (!modeled.includes(name) || !(fit.validationEnd <= publishedAt)) continue;
    const features = eventFeatures(row, name);
    if (!features) continue;
    const forecast = estimate(fit, features);
    if (forecast) events[name] = { ...forecast, publishedAt, modelVersion: contextModelVersion };
  }
  return events;
};

// Binary event diagnostics use the same proper scores as V3. The positive
// class means "event occurred", regardless of the official settlement side.
export const compareEvents = (rows, asOf) => {
  const events = new Map();
  for (const row of rows) {
    if (
      row.valid === false ||
      row.featureSchemaVersion !== contextFeatureSchemaVersion ||
      !validContextTiming(row) ||
      !knownOutcome(row, asOf)
    )
      continue;
    for (const [name, observed] of Object.entries(row.events ?? {})) {
      const time = availableAt(row, name);
      if (!time || time > asOf) continue;
      if (!events.has(name)) events.set(name, { eligible: 0, analog: [], ridge: [] });
      const observations = events.get(name);
      observations.eligible++;
      const outcome = observed ? 'UP' : 'DOWN';
      const analog = row.probabilities?.[name];
      if (isProbability(analog)) observations.analog.push({ outcome, probabilityUp: analog });
      const estimate = row.predictions?.events?.[name];
      if (
        estimate?.modelVersion === contextModelVersion &&
        Number.isSafeInteger(estimate.publishedAt) &&
        estimate.publishedAt > 0 &&
        estimate.publishedAt <= row.decisionAt &&
        isProbability(estimate.baselineProbability) &&
        isProbability(estimate.probability)
      )
        observations.ridge.push({ ...estimate, outcome });
    }
  }
  return Object.fromEntries(
    [...events].map(([name, { eligible, analog, ridge }]) => [
      name,
      { eligible, analog: scores(analog), ...compare(ridge) },
    ]),
  );
};
