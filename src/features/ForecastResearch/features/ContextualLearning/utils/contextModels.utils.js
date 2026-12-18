import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import { TRAINING_POLICY as policy } from '../../ProbabilisticLearning/utils/training.config';
import { walkForward } from '../../ProbabilisticLearning/utils/walkForward.utils';
import {
  contextModelVersion,
  contextFeatureSchemaVersion,
  CONTEXT_MODELS,
} from './contextModels.config';
import { checkpointRows, trainingExamples, validContextFeatures } from './contextRows.utils';
import { evaluateContextFit, fitContextFold } from './contextFit.utils';
import { fitEventModels, predictEventModels } from './contextEvents.utils';
import { predictExpandedModel } from '../../FeatureIntelligence/utils/expandedModel.utils';
import { contextFeaturesForFit } from '../../FeatureIntelligence/utils/featureRegistry.utils';

export {
  contextCheckpoints,
  contextModelVersion,
  contextFeatureSchemaVersion,
} from './contextModels.config';
export { compareContextModels } from './contextComparison.utils';

const required = policy.initialRows + 3 * policy.blockRows;
const maximumRows = 20 * policy.blockRows;
const target = 'official_settlement_up';

// Run the V3 folds independently at every checkpoint. A round can only
// contribute once to a given model's training or validation set.
const trainCheckpoint = (rows, publishedAt) => {
  const { examples, exclusions } = trainingExamples(rows, publishedAt);
  const end = examples.length - (examples.length % policy.blockRows);
  const window = examples.slice(Math.max(0, end - maximumRows), end);
  const folds = walkForward(window);
  const report = {
    eligible: examples.length,
    required,
    exclusions,
    reconstructed: examples.filter((row) => row.provenance === 'reconstructed').length,
    unusedTail: examples.length - end,
    folds: [],
    models: [],
    reason: 'insufficient_history',
  };
  let fit = null;
  for (const fold of folds) {
    const { periods, purged, usable } = fold;
    const { models, scores } = usable ? fitContextFold(fold) : { models: {}, scores: {} };
    report.folds.push({ periods, purged, usable, scores });
    if (fold !== folds.at(-1)) continue;
    report.models = Object.keys(models);
    report.reason = !usable
      ? 'insufficient_mature_examples_or_classes'
      : !report.models.length
        ? 'no_varying_inputs'
        : null;
    if (!report.reason)
      fit = {
        trainingStart: periods.training.first,
        trainingEnd: periods.training.last,
        trainingExamples: periods.training.count,
        validationEnd: periods.test.availableAt,
        models,
      };
  }
  const events = fitEventModels(examples, publishedAt, maximumRows);
  report.events = events.report;
  if (fit) fit.events = events.models;
  return { fit, report };
};

export const trainContextModels = (rows, publishedAt) => {
  if (!Array.isArray(rows) || !Number.isSafeInteger(publishedAt) || publishedAt <= 0)
    throw new TypeError('Context training needs an explicit publication cutoff.');
  const checkpoints = {};
  const report = { required, maximumRows, checkpoints: {} };
  for (const [name, group] of Object.entries(checkpointRows(rows))) {
    const checkpoint = trainCheckpoint(group, publishedAt);
    report.checkpoints[name] = checkpoint.report;
    if (checkpoint.fit) checkpoints[name] = checkpoint.fit;
  }
  const artifact = Object.keys(checkpoints).length
    ? {
        modelVersion: contextModelVersion,
        featureSchemaVersion: contextFeatureSchemaVersion,
        target,
        publishedAt,
        checkpoints,
        trainingPolicy: policy.version,
      }
    : null;
  return { status: artifact ? 'ready' : 'insufficient_data', artifact, report };
};

// The caller checks the artifact digest and records issuance after evaluation.
// No fallback to a different checkpoint, earlier version or future fit.
export const predictContextModels = (artifact, row, packet = null) => {
  const fit = artifact?.checkpoints?.[row?.checkpoint];
  if (
    !fit ||
    artifact.modelVersion !== contextModelVersion ||
    artifact.featureSchemaVersion !== contextFeatureSchemaVersion ||
    artifact.trainingPolicy !== policy.version ||
    artifact.target !== target ||
    !validContextFeatures(row) ||
    !validContextTiming({ ...row, issuedAt: row.issuedAt ?? row.decisionAt }) ||
    ![fit.trainingStart, fit.trainingEnd, fit.validationEnd, artifact.publishedAt].every(
      Number.isSafeInteger,
    ) ||
    !(
      fit.trainingStart > 0 &&
      fit.trainingStart < fit.trainingEnd &&
      fit.trainingEnd < fit.validationEnd &&
      fit.validationEnd <= artifact.publishedAt &&
      artifact.publishedAt <= row.decisionAt
    )
  )
    return {};
  const forecasts = {};
  for (const name of CONTEXT_MODELS) {
    const model = fit.models[name];
    if (!model) continue;
    const forecast = evaluateContextFit(name, model, row.features, name === 'G');
    if (forecast)
      forecasts[name] = {
        ...forecast,
        modelVersion: contextModelVersion,
        publishedAt: artifact.publishedAt,
      };
  }
  const events = predictEventModels(fit.events ?? {}, row, artifact.publishedAt);
  if (Object.keys(events).length) forecasts.events = events;
  if (
    fit.models.expanded &&
    packet?.decisionAt === row.decisionAt &&
    packet?.round?.startsAt === row.startsAt
  ) {
    const forecast = predictExpandedModel(fit.models.expanded, contextFeaturesForFit(row, packet));
    if (forecast)
      forecasts.expanded = {
        ...forecast,
        modelVersion: contextModelVersion,
        publishedAt: artifact.publishedAt,
      };
  }
  return forecasts;
};
