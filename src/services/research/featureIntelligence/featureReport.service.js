import 'server-only';
import {
  contextCheckpoints,
  CONTEXT_MODELS,
  contextModelVersion,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config';
import {
  checkpointRows,
  trainingExamples,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextRows.utils';
import { readContextCall } from '@/features/ForecastResearch/features/ContextualLearning/utils/contextScores.utils';
import { getFeatureRegistry } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureRegistry.utils';
import {
  comparePredictions,
  reviewDrift,
} from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureMonitoring.utils';
import { summarizeSensitivity } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/predictionExplanation.utils';
import { summarizeFailures } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/settlementReview.utils';
import { researchFeatures } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureResearch.utils';
import { hasSide } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/predictionAgreement.utils';
import { mean } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/probabilityScores.utils';
import { modelVersion } from '../probabilistic/forecast.service';
import { contextId, predictionLabel, readPredictions } from './featurePredictions.service';

const validationWarnings = {
  excess_up: 'The model called UP more often than the observed UP rate.',
  excess_down: 'The model called DOWN more often than the observed DOWN rate.',
  worse_than_always_up: 'Always predicting UP was more accurate.',
  worse_than_always_down: 'Always predicting DOWN was more accurate.',
  worse_than_coin: 'A constant 50% probability had a lower Brier score.',
  worse_than_training_rate: 'The training UP rate had a lower Brier score.',
};

// Do not infer a training exclusion from today's population. Check membership
// against the frozen fit's manifest, including label revisions and the purge.
const trainingRows = (artifact, fit, rows, checkpoint) => {
  const manifest = artifact?.manifest;
  if (!manifest || !fit) return [];
  const membership = new Map();
  for (const entry of manifest) {
    if (checkpoint && entry[0] !== checkpoint) continue;
    const [start, source, label] = checkpoint ? entry.slice(1) : entry;
    membership.set(start, { source, label });
  }
  const verified = rows.filter((row) => {
    const ref = membership.get(row.startsAt);
    return (
      row.valid &&
      row.decisionAt >= fit.trainingStart &&
      row.decisionAt <= fit.trainingEnd &&
      ref &&
      ref.source === (row.receiptHash ?? row.sourceHash) &&
      ref.label === row.settlementHash
    );
  });
  return verified.length === fit.trainingExamples ? verified : [];
};

const predictionItem = ({
  id,
  modelId,
  artifactId,
  startsAt,
  issuedAt,
  decisionAt,
  probabilityUp,
  direction,
  outcome,
}) => ({
  id,
  modelId,
  artifactId,
  startsAt,
  issuedAt,
  decisionAt,
  probabilityUp,
  direction,
  outcome,
});

const modelViews = (evidence, calls) => {
  const { archive, openings, context, artifacts, asOf } = evidence;
  const versions = [...artifacts.values()];
  const groups = Object.groupBy(calls, (row) => row.modelId);
  const prospective = checkpointRows(context, true);
  const models = [];
  const pages = new Map();
  const research = new Map();
  const add = ({
    kind,
    id = kind,
    name,
    checkpoint = null,
    version = modelVersion,
    rows = [],
    eligible,
  }) => {
    const rules = kind === 'rules';
    const recorded = groups[id] ?? [];
    // Only explanation and drift work is limited to the detailed call window.
    // Score all original checkpoint calls using the prospective report's gates.
    const scored = checkpoint
      ? prospective[checkpoint]
          .map((row) => readContextCall(row, name, asOf))
          .filter((call) => hasSide(call?.outcome))
      : recorded.filter((row) => hasSide(row.outcome));
    const candidates = versions.filter(
      (item) =>
        item.kind === kind && (!checkpoint || item.model.checkpoints[checkpoint]?.models[name]),
    );
    const artifact = checkpoint
      ? candidates.find((item) => item.id === evidence.currentContext)
      : candidates.at(-1);
    const attempt = evidence.attempts?.[checkpoint];
    const blocked = name === 'expanded' ? attempt?.expanded : null;
    const trainingReason = blocked?.reason ?? attempt?.reason;
    const trainingMessage =
      trainingReason && trainingReason !== 'insufficient_history'
        ? 'Last training result — ' +
          trainingReason.replaceAll('_', ' ') +
          (blocked?.required
            ? ' (' + blocked.required + ' training rows required after purging)'
            : '') +
          '.'
        : null;
    const head = artifact?.model;
    const metadata = checkpoint ? head?.checkpoints[checkpoint] : head;
    const fit = checkpoint ? metadata?.models[name] : head;
    const training =
      kind === 'archive' ? evidence.training : trainingRows(artifact, metadata, rows, checkpoint);
    const last = rows.findLast((row) => row.valid && row.features);
    const example = recorded.at(-1);
    // Do not display an earlier direction as a contribution to a later observation.
    const current =
      example && example.issuedAt === last?.issuedAt && example.artifactId === artifact?.id
        ? example
        : null;
    const features = kind === 'archive' ? { ...last?.features, ...last?.chart } : last?.features;
    const registry = rules
      ? null
      : getFeatureRegistry({
          name,
          receipt: last,
          eligibleExamples: eligible,
          trainingMessage,
          issued: Boolean(current),
          archive: kind === 'archive',
          model: fit,
          features,
          decisionAt: last?.decisionAt,
          training,
          contributions: current?.explanation?.terms,
        });
    const model = {
      id,
      name,
      label: predictionLabel(kind, version, checkpoint, name),
      version,
      checkpoint,
      artifactId: artifact?.id ?? null,
      trainedAt: head?.asOf ?? null,
      publishedAt: head?.publishedAt ?? null,
      algorithm: rules ? 'rules' : (fit?.algorithm ?? null),
      training: metadata?.trainingExamples ?? null,
      validation:
        head?.validationExamples ??
        head?.validationMetrics?.scored ??
        (metadata && checkpoint ? (artifact.validation?.[checkpoint]?.[name] ?? null) : null),
      eligible,
      trainingMessage,
      calibration: fit?.calibrationMethod ?? null,
      accuracy: mean(scored.map((row) => Number(row.direction === row.outcome))),
      scored: scored.length,
      counts: registry?.counts ?? null,
    };
    models.push(model);
    const key = rules ? null : (checkpoint ?? kind);
    if (key && !research.has(key))
      research.set(
        key,
        researchFeatures({
          rows: kind === 'archive' ? archive : rows,
          asOf,
          checkpoint,
          schema: kind,
        }),
      );
    const fits = candidates.map((item) =>
      checkpoint ? item.model.checkpoints[checkpoint].models[name] : item.model,
    );
    // Multiple publications of one unchanged fit count only once.
    const distinct = fits.filter(
      (item, i) =>
        !i || (item !== fits[i - 1] && JSON.stringify(item) !== JSON.stringify(fits[i - 1])),
    );
    const drift = rules ? null : reviewDrift(recorded, distinct);
    if (fit && checkpoint) {
      for (const code of attempt?.heldOut?.[name] ?? []) {
        if (validationWarnings[code])
          drift.warnings.push('Latest held-out block — ' + validationWarnings[code]);
      }
    }
    pages.set(id, {
      model,
      observedAt: last?.decisionAt ?? null,
      registry,
      researchKey: key,
      drift,
      sensitivity: summarizeSensitivity(recorded),
      predictions: recorded.map(predictionItem).reverse(),
    });
  };
  if (versions.some((item) => item.kind === 'archive'))
    add({ kind: 'archive', rows: openings, eligible: archive.length });
  add({
    kind: 'v3',
    rows: openings,
    eligible: openings.filter((row) => row.valid && hasSide(row.outcome)).length,
  });
  for (const version of new Set(
    calls.filter((row) => row.kind === 'rules').map((row) => row.version),
  ))
    add({ kind: 'rules', id: 'v2-' + version, version, eligible: null });
  for (const checkpoint of contextCheckpoints) {
    const rows = context.filter((row) => row.checkpoint === checkpoint);
    const eligible = trainingExamples(rows, asOf).examples.length;
    for (const name of [...CONTEXT_MODELS, 'expanded'])
      add({
        kind: 'context',
        id: contextId(checkpoint, name),
        version: contextModelVersion,
        name,
        checkpoint,
        rows,
        eligible,
      });
  }
  return { models, pages, research };
};

export const buildFeatureReport = (evidence) => {
  const { calls, timing } = readPredictions(evidence);
  const { models, pages, research } = modelViews(evidence, calls);
  const summary = {
    asOf: evidence.asOf,
    models,
    damaged: evidence.damaged,
    contextComparisonStart: evidence.detailSince,
    independence: comparePredictions(calls),
    failures: summarizeFailures(calls),
  };
  return {
    summary,
    pages,
    research,
    calls,
    timing,
    audit: evidence.audit,
    projections: evidence.projections,
  };
};
