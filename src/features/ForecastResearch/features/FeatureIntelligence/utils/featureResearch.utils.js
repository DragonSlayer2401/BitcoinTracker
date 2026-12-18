import {
  applyPlatt,
  modelScore,
  openingFeatureVersion,
  sigmoid,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  CONTEXT_FAMILIES,
  contextCheckpoints,
  contextModelVersion,
} from '../../ContextualLearning/utils/contextModels.config';
import { checkpointRows, trainingExamples } from '../../ContextualLearning/utils/contextRows.utils';
import { selectCalibration } from '../../ProbabilisticLearning/utils/experiments.utils';
import { encodeTraining, fitLogistic } from '../../ProbabilisticLearning/utils/logistic.utils';
import { collectExamples, walkForward } from '../../ProbabilisticLearning/utils/walkForward.utils';
import { TRAINING_POLICY as policy } from '../../ProbabilisticLearning/utils/training.config';
import { requiredExamples } from '../../ProbabilisticLearning/utils/pretraining.utils';
import {
  archiveControlKeys,
  archiveResearchKeys,
  contextResearchKeys,
  featureGroups,
  v3ResearchKeys,
} from './featureRegistry.utils';
import { openingDefinitions } from './featureDefinitions.utils';
import { ABLATIONS, CONDITIONS, INTERACTIONS } from './featureResearch.config';
import {
  compareResearch,
  describeFeature,
  summarizeScores,
  summarizeSingle,
} from './researchScores.utils';

const dayMs = 86_400_000;
const warmupControls = Object.keys(openingDefinitions).filter(
  (key) => openingDefinitions[key].control,
);
const studyKeys = {
  context: contextResearchKeys,
  v3: v3ResearchKeys,
  archive: archiveResearchKeys,
};
const rawMarket = {
  context: CONTEXT_FAMILIES.H,
  v3: [
    'momentum_return1',
    'momentum_return15',
    'volatility_realizedVolatility30',
    'volume_relativeVolume5To30',
  ],
  archive: [],
};

// Spend once per completed quarter-hour. Replaying the same immutable cohort
// produces the same test, never another opportunity to select the best result.
const testAlpha = (asOf, keys) => {
  const day = Math.floor((asOf - Date.UTC(2026, 11, 16)) / dayMs) + 1;
  const comparisons =
    keys.length + CONDITIONS.length + INTERACTIONS.length + Object.keys(ABLATIONS).length;
  const populations = contextCheckpoints.length + 2;
  const looks = dayMs / openingRoundDurationMs;
  return day > 0 ? 0.05 / (populations * comparisons * looks * day * (day + 1)) : null;
};

const cohort = (rows, schema, checkpoint, asOf) => {
  if (schema === 'context') {
    const group = checkpointRows(rows)[checkpoint];
    if (!group) throw new TypeError('Unknown research checkpoint.');
    return trainingExamples(
      group.map((row) =>
        row.modelVersion === contextModelVersion ? row : { ...row, valid: false },
      ),
      asOf,
    );
  }
  return collectExamples(
    rows.filter((row) =>
      schema === 'archive'
        ? row?.category === 'reconstructed'
        : row?.schema === openingFeatureVersion,
    ),
    asOf,
  );
};

const prepareRow = (row, period, keys) => {
  const source = row.source ?? row;
  const features = {};
  for (const key of keys) {
    if (Number.isFinite(row.features[key])) features[key] = row.features[key];
  }
  for (const [name, keys, matches] of CONDITIONS) {
    const values = keys.map((key) => features[key]);
    features[name] = values.every(Number.isFinite) ? Number(matches(...values)) : null;
  }
  for (const [name, left, right] of INTERACTIONS) {
    const x = features[left],
      y = features[right];
    features[name] = [x, y, x * y].every(Number.isFinite) ? x * y : null;
  }
  return {
    ...row,
    features,
    period,
    regime: source.regime ?? source.evidence?.regime,
    volatility: source.volatility ?? source.evidence?.volatility,
    execution: source.execution,
  };
};

const probability = (model, features) => {
  if (!model.columns.some(({ key }) => Number.isFinite(features[key]))) return null;
  const score = modelScore(model, features);
  return model.calibrationMethod === 'platt' ? applyPlatt(score, model.platt) : sigmoid(score);
};

const fit = ({ training, calibration, selection }, inputs) =>
  selectCalibration(fitLogistic(training, inputs), calibration, selection).model;

const forecast = (row, period, probabilityUp, reference) => ({
  period,
  probabilityUp,
  reference,
  startsAt: row.startsAt,
  outcome: row.outcome,
  execution: row.execution,
  regime: row.regime,
  volatility: row.volatility,
});

const classSupport = (rows) => {
  const up = rows.filter((row) => row.outcome === 'UP').length;
  return Math.min(up, rows.length - up) >= policy.minimumClassCount;
};

// The main-effects control and product model are refit on identical complete
// pairs. A rare interaction, or a product that merely copies a main term,
// cannot pass the four-quadrant support requirement.
const interactionScores = (fold, period, [name, left, right]) => {
  const complete = (rows) => rows.filter((row) => Number.isFinite(row.features[name]));
  const training = complete(fold.training);
  const calibration = complete(fold.calibration);
  const selection = complete(fold.selection);
  if (
    !classSupport(training) ||
    !classSupport(calibration) ||
    selection.length < 2 * policy.minimumClassCount
  )
    return [];
  const encoded = encodeTraining(training, [left, right, name]);
  if (encoded.length !== 3) return [];
  const quadrants = [0, 0, 0, 0];
  for (let i = 0; i < training.length; i++) {
    quadrants[Number(encoded[0].values[i] > 0) + 2 * Number(encoded[1].values[i] > 0)]++;
  }
  if (Math.min(...quadrants) < policy.minimumClassCount) return [];
  const sample = { training, calibration, selection };
  const control = fit(sample, encoded.slice(0, 2));
  const both = fit(sample, encoded);
  return complete(fold.test).map((row) =>
    forecast(row, period, probability(both, row.features), probability(control, row.features)),
  );
};

// Single-feature diagnostics keep a fixed, uncalibrated ridge fit. The
// reference rate and standardization use only this purged training period.
const scoreSingles = (fold, period, encoded, singles) => {
  const rate = fold.training.filter((row) => row.outcome === 'UP').length / fold.training.length;
  const columns = new Map();
  for (const entry of encoded) {
    const { key } = entry.column;
    if (!columns.has(key)) columns.set(key, []);
    columns.get(key).push(entry);
  }
  for (const [key, inputs] of columns) {
    if (!inputs.some(({ column }) => !column.missingFlag)) continue;
    const model = fitLogistic(fold.training, inputs);
    const scores = singles.get(key) ?? [];
    for (const row of fold.test) {
      if (Number.isFinite(row.features[key]))
        scores.push(forecast(row, period, probability(model, row.features), rate));
    }
    singles.set(key, scores);
  }
};

const scoreFold = (fold, period, keys, schema, trials) => {
  const { periods, purged, usable } = fold;
  const report = { periods, purged, usable, selected: [], test: null };
  if (!usable) return report;
  const encoded = encodeTraining(fold.training, [...keys, ...CONDITIONS.map(([name]) => name)]);
  scoreSingles(fold, period, encoded, trials.singles);
  for (const interaction of INTERACTIONS) {
    trials.interactions[interaction[0]].push(...interactionScores(fold, period, interaction));
  }

  // Column scaling is independent per key, so subsetting the same fold's
  // encoder is exactly equivalent to encoding that reduced training matrix.
  const allowed = new Set(studyKeys[schema]);
  const selected = encoded.filter(({ column }) => !column.missingFlag && allowed.has(column.key));
  const groups = new Map(selected.map(({ column }) => [column.key, featureGroups(column.key)]));
  const complete = encoded.filter(({ column }) => groups.has(column.key));
  if (!complete.length) return report;
  const model = fit(fold, complete);
  const predicted = fold.test.map((row) => probability(model, row.features));
  for (const family of Object.keys(ABLATIONS)) {
    const control = complete.filter(({ column: { key } }) =>
      family === 'raw' ? rawMarket[schema].includes(key) : !groups.get(key).includes(family),
    );
    if (!control.length || control.length === complete.length) continue;
    const reduced = fit(fold, control);
    for (const [i, row] of fold.test.entries()) {
      trials.ablations[family].push(
        forecast(row, period, predicted[i], probability(reduced, row.features)),
      );
    }
  }
  return {
    ...report,
    selected: [...groups.keys()],
    missingFlags: complete
      .filter(({ column }) => column.missingFlag)
      .map(({ column }) => column.key),
    calibration: model.calibrationMethod,
    test: summarizeScores(
      fold.test.map((row, i) => ({ outcome: row.outcome, probabilityUp: predicted[i] })),
    ),
  };
};

const splitPoint = (rows, key) => {
  const sample = rows
    .slice(0, policy.initialRows)
    .map((row) => row.features[key])
    .filter(Number.isFinite);
  if (
    sample.every((value) => value === 0 || value === 1) ||
    (Math.min(...sample) < 0 && Math.max(...sample) > 0)
  )
    return 0;
  return sample.sort((a, b) => a - b)[Math.floor((sample.length - 1) / 2)];
};

// Offline research only. Nothing returned here is a deployment artifact.
export const researchFeatures = ({ rows, asOf, schema = 'context', checkpoint = 'T-60' }) => {
  if (
    !Array.isArray(rows) ||
    !Number.isSafeInteger(asOf) ||
    asOf <= 0 ||
    !Object.hasOwn(studyKeys, schema)
  )
    throw new TypeError('Feature research needs a verified dataset, schema and explicit cutoff.');
  const cutoff = Math.floor(asOf / openingRoundDurationMs) * openingRoundDurationMs;
  // Alternate warm-ups and the supplemental chart readings are available
  // for individual diagnostics only. Never widen the archive's four inputs.
  const controls = schema === 'archive' ? archiveControlKeys : warmupControls;
  const keys = [...new Set([...studyKeys[schema], ...controls])].sort();
  const alpha = testAlpha(cutoff, keys);
  const { examples, exclusions } = cohort(rows, schema, checkpoint, cutoff);
  const history = examples
    .slice(-20 * policy.blockRows)
    .map((row, i, all) =>
      prepareRow(row, ['Early', 'Middle', 'Late'][Math.floor((3 * i) / all.length)], keys),
    );
  const tail = examples.length % policy.blockRows;
  const end = history.length - tail;
  const windowSize = requiredExamples + (policy.maximumFolds - 1) * policy.blockRows;
  const window = history.slice(Math.max(0, end - windowSize), end);
  const trials = {
    singles: new Map(),
    ablations: Object.fromEntries(Object.keys(ABLATIONS).map((family) => [family, []])),
    interactions: Object.fromEntries(INTERACTIONS.map(([name]) => [name, []])),
  };
  const folds = walkForward(window).map((fold, i) => scoreFold(fold, i + 1, keys, schema, trials));
  const describe = (key, threshold, event) => {
    const summary = describeFeature(history, key, threshold, event, cutoff);
    if (!summary) return null;
    const heldOut = summarizeSingle(trials.singles.get(key) ?? [], alpha);
    return {
      ...summary,
      heldOut,
      assessment: heldOut?.assessment ?? 'Descriptive only · insufficient held-out evidence',
    };
  };
  const effectiveness = {};
  for (const key of keys) {
    const summary = describe(key, splitPoint(history, key));
    if (summary) effectiveness[key] = summary;
  }
  const conditions = CONDITIONS.flatMap(([name, , , event]) => {
    const summary = describe(name, 0, event);
    return summary ? [{ name, ...summary }] : [];
  });
  const selected = new Set(folds.flatMap((fold) => fold.selected));
  const unavailable = (family) => {
    if (!selected.size) return 'No usable full fit';
    const inGroup = (key) =>
      family === 'raw' ? rawMarket[schema].includes(key) : featureGroups(key).includes(family);
    return [...selected].some(inGroup)
      ? 'No distinct reduced fit'
      : 'No fitted inputs from this family';
  };
  return {
    schema,
    checkpoint: schema === 'context' ? checkpoint : null,
    asOf: cutoff,
    eligible: examples.length,
    required: requiredExamples,
    exclusions,
    described: history.length,
    window: window.length,
    unusedTail: tail,
    folds,
    effectiveness,
    conditions,
    ablations: Object.entries(trials.ablations).map(([key, pairs]) =>
      compareResearch(ABLATIONS[key], pairs, alpha, unavailable(key)),
    ),
    interactions: Object.entries(trials.interactions).map(([name, pairs]) =>
      compareResearch(name, pairs, alpha, 'Insufficient complete pairs or variation'),
    ),
  };
};
