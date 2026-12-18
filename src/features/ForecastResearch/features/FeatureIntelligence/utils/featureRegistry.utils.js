import {
  modelScore,
  openingFeatureVersion,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { reconstructedSchema } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import { TRAINING_POLICY as policy } from '../../ProbabilisticLearning/utils/training.config';
import { acceptsOpeningInput } from '../../ProbabilisticLearning/utils/experiments.utils';
import { trainingColumns } from '../../ProbabilisticLearning/utils/logistic.utils';
import { requiredExamples } from '../../ProbabilisticLearning/utils/pretraining.utils';
import {
  contextFeatureSchemaVersion,
  contextModelVersion,
  CONTEXT_FAMILIES,
  CONTEXT_MODELS,
} from '../../ContextualLearning/utils/contextModels.config';
import { allowedContextKeys } from '../../ContextualLearning/utils/contextFit.utils';
import { openingDefinitions, referenceRows } from './featureDefinitions.utils';
import { MATERIAL_LOG_ODDS } from './featureThresholds.config';
import {
  contextDefinitions,
  projectContext,
  researchFeatureVersion,
} from './contextMeasurements.utils';

const v3 = 'bitcoin-probabilistic-v3';
const definitions = { ...openingDefinitions, ...contextDefinitions };
const keys = Object.keys(definitions).sort();
const native = Object.keys(openingDefinitions)
  .filter((key) => !definitions[key].archive)
  .sort();
export const archiveResearchKeys = Object.freeze(
  keys.filter((key) => definitions[key].archive && !definitions[key].archiveControl),
);
export const archiveControlKeys = Object.freeze(
  keys.filter((key) => definitions[key].archiveControl),
);
export const v3ResearchKeys = Object.freeze(native.filter((key) => !definitions[key].control));
const onlyOpening = new Set([
  'timing_candleCount',
  'timing_proxySamples',
  'timing_referenceSamples',
  'timing_referenceDistance',
  'timing_observationHorizon',
]);
const context = keys.filter((key) => !onlyOpening.has(key) && !definitions[key].archive);
export const contextResearchKeys = Object.freeze(
  context.filter((key) => !definitions[key].control),
);
export const contextFeaturesForFit = (row, packet) => projectContext(row, packet, context);

// A feature can belong to multiple sensitivity groups. A derived product is
// removed with either constituent. No group membership implies selection.
const rules = {
  momentum: /^momentum_|^context_(rsi|momentum|effort)|^conflict_structureMomentum/,
  patterns: /^pattern_|^context_pattern/,
  structure:
    /^structure_(?!body|upperWick|lowerWick)|^conflict_(structure|higher|approaching|breakout)|^context_(break|support|resistance|protected|failedContinuation|developingReversal|upperBreach)|^(boundaryResponse|breakAcceptance|structuralRisk|opposingVelocity)$/,
  regime:
    /^regime_|Interaction$|^volatility_(atrExpansion|atrPercentile|bandwidthPercentile)|^trend_supertrend|^efficiency_|^conflict_trendExhaustion|^context_(regime|volatility|efficiency|persistence)/,
  lifecycle:
    /^context_(trend|impulse|correction|developingReversal|failedContinuation|momentumDeterioration|effort)|^(trendAge|trendEfficiency|legProgress|correctionDepth|structuralRisk|opposingVelocity|conflict_trendExhaustion)$/,
  deterioration:
    /^context_(correction|protected|failedContinuation|developingReversal|momentumDeterioration|trendDeceleration|trendExhausted)|^(structuralRisk|opposingVelocity|correctionDepth|boundaryResponse)$/,
  timeframes:
    /5m$|^context_(upperBreach|opposingFrames)|^(frameTransition|higherPersistence|frameCompression|shortImpulse|conflict_timeframes|conflict_higherTimeframe|structure_higherTimeframe|pattern_alignment|caseConflict)$/,
  analogs:
    /^analog|^context_(consolidation|contraction|nearOpen|breakProbability|patternProbability|breakoutProbability|(bullish|bearish)(Strength|InvalidatedFirst))/,
  scenarios:
    /^context_(bullish|bearish|consolidation|contraction|nearOpen)|^(objectiveBalance|invalidationBalance|velocityBudget|caseConflict)$/,
  pressure:
    /^pressure_|^(spotResponse|absorptionRisk|futuresDivergence)$|^context_(buyAbsorption|sellAbsorption|pressure)/,
  projections:
    /^path_|^conflict_projection|^pattern_(objective|invalidation)|^context_(bullish|bearish)|^(objectiveBalance|invalidationBalance)$/,
  ema: /_ema|^conflict_timeframes/i,
  trend: /^trend_|^chart_ema/,
  recentPrice:
    /^momentum_(return|acceleration|sinceClose)|^chart_recentMove|^trend_directional|^structure_(body|upperWick|lowerWick)|^conflict_approaching|^(rawReturn|rawDrift|shortImpulse|velocityBudget)$/,
  volume:
    /^volume_|^chart_(vwap|obv)|^conflict_(weakVolume|breakoutVolume)|^(rawVolumeChange|context_breakoutVolume|context_effortRatio)$/,
  volatility: /^volatility_|^(rawVolatility|frameCompression|context_volatilityRatio)$/,
  timing: /^timing_|^context_remainingSeconds|^chart_anchorAgeSeconds/,
  reference: /^opening|^targetDistance$|^timing_reference/,
};
export const featureGroups = (key) => {
  const inputs = [key.replace(/^short_/, ''), ...(definitions[key]?.dependencies ?? [])];
  return Object.keys(rules).filter((group) => inputs.some((input) => rules[group].test(input)));
};

const nameOf = (key) => {
  const words = key
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/(5m)$/, ' $1')
    .replace(/\b(ema|rsi|obv|vwap|atr|macd|adx|kst|er|di|ewma)(?=\d|\b)/gi, (abbreviation) =>
      abbreviation.toUpperCase(),
    );
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const redundancy = [
  ['chart_ema9Change', 'chart_ema9Acceleration'],
  ['trend_ema9', 'trend_ema21', 'trend_emaSpread'],
  ['momentum_histogram', 'momentum_macd', 'momentum_signal'],
  ['momentum_kst', 'momentum_kstSignal', 'momentum_kstSpread'],
  ['momentum_return1', 'rawReturn'],
  ['momentum_return15', 'rawDrift'],
  ['context_remainingSeconds', 'timing_forecastLead'],
  ['trendAge', 'context_trendMature'],
  ['legProgress', 'context_impulseRatio'],
  ['structuralRisk', 'context_protectedDistance', 'context_impulseRatio'],
  ['velocityBudget', 'momentum_return5'],
  ['futuresDivergence', 'pressure_spotFuturesGap'],
  ['analogContinuation', 'analogReversal'],
  ...['Objective', 'Invalidation'].map((metric) => [
    metric.toLowerCase() + 'Balance',
    'context_bullish' + metric,
    'context_bearish' + metric,
  ]),
];
const related = (key) => {
  const matches = redundancy.filter((group) => group.includes(key)).flat();
  if (definitions['short_' + key]) matches.push('short_' + key);
  if (definitions[key].control) matches.push(key.slice(6));
  return [...new Set(matches.filter((other) => other !== key))];
};
const eligibleContext = Object.fromEntries(
  CONTEXT_MODELS.map((name) => [name, new Set(allowedContextKeys(name))]),
);
const contextualModels = (key) => CONTEXT_MODELS.filter((name) => eligibleContext[name].has(key));
const describeMeasurement = (key, isContext) => {
  const spec = definitions[key];
  if (!spec)
    return { key, name: nameOf(key), category: 'Unrecognized', models: [], family: 'Unknown' };
  const models = [];
  if (spec.archiveControl) models.push('Chart confirmation · offline');
  else if (spec.archive) models.push(v3 + ' · ' + reconstructedSchema);
  if (native.includes(key)) models.push(v3 + (spec.control ? ' · short-history control' : ''));
  const candidates = contextualModels(key);
  if (candidates.length) models.push(contextModelVersion + ' · ' + candidates.join(', '));
  if (contextResearchKeys.includes(key))
    models.push(contextModelVersion + ' · expanded shadow (' + researchFeatureVersion + ')');
  const extra = isContext && !candidates.length && !spec.control;
  const category = spec.category.charAt(0).toUpperCase() + spec.category.slice(1);
  return {
    ...spec,
    key,
    name: nameOf(key),
    category,
    family: featureGroups(key)[0] ?? category,
    models,
    description: category + ' from ' + spec.source + ' (' + spec.timeframe + ').',
    dataType:
      spec.units === 'flag'
        ? 'Binary (0 or 1)'
        : spec.units === 'direction'
          ? 'Signed (−1, 0, 1)'
          : ['count', 'ordinal', 'bars'].includes(spec.units)
            ? 'Integer'
            : 'Number',
    warmup: spec.history,
    featureSchemaVersion: spec.archiveControl
      ? 'archive-control-v1'
      : spec.archive
        ? reconstructedSchema
        : isContext
          ? extra
            ? researchFeatureVersion
            : contextFeatureSchemaVersion
          : openingFeatureVersion,
    normalization: 'Subtract the fitted mean and divide by the population standard deviation.',
    missingPolicy:
      'Keep null. A missing value has z = 0. A fitted absence flag is standardized separately.',
    redundancy: related(key),
  };
};

// Each checkpoint shares the same static definitions. Store the observation
// and the decision about inclusion once per model, then resolve definitions
// only for the requested page. A new format needs its own decoder.
const registryFormat = 'feature-registry-v1';
const catalogs = new Map();
const catalogFor = (isContext) => {
  if (!catalogs.has(isContext)) {
    const measurements = isContext
      ? context
      : [...native, ...archiveResearchKeys, ...archiveControlKeys];
    const catalog = new Map(measurements.map((key) => [key, describeMeasurement(key, isContext)]));
    for (const reference of referenceRows(null, isContext, null)) {
      catalog.set(reference.key, {
        ...reference,
        description: reference.category + ' from ' + reference.source + '.',
        family: reference.category,
        warmup: reference.history,
        normalization: 'None',
        missingPolicy: 'Unavailable if absent.',
      });
    }
    catalogs.set(isContext, catalog);
  }
  return catalogs.get(isContext);
};

export const compactFeatureRegistry = (registry) => {
  if (!registry?.rows || registry.format) return registry;
  const isContext = registry.rows.some(
    (row) => row.featureSchemaVersion === contextFeatureSchemaVersion,
  );
  const catalog = catalogFor(isContext);
  const rows = registry.rows.map((row) => {
    const template = catalog.get(row.key);
    if (!template) return row;
    const saved = { key: row.key };
    for (const field of Object.keys(row)) {
      if (!Object.hasOwn(template, field) || row[field] !== template[field])
        saved[field] = row[field];
    }
    return saved;
  });
  return { ...registry, format: registryFormat, isContext, rows };
};

export const restoreFeatureRegistry = (registry) => {
  if (!registry?.format) return registry;
  const { format, isContext, rows, ...summary } = registry;
  if (format !== registryFormat)
    throw new TypeError('Unsupported stored feature registry version.');
  const catalog = catalogFor(isContext);
  return { ...summary, rows: rows.map((row) => ({ ...catalog.get(row.key), ...row })) };
};

const eligibility = (key, { isArchive, isContext, name, variant }) => {
  if (isArchive) return archiveResearchKeys.includes(key);
  if (isContext)
    return name === 'expanded'
      ? contextResearchKeys.includes(key)
      : (eligibleContext[name]?.has(key) ?? false);
  if (variant === 'shortHistory') {
    const base = key.replace(/^short_/, '');
    return (
      v3ResearchKeys.includes(base) &&
      acceptsOpeningInput(variant, base) &&
      (key !== base || !definitions['short_' + base])
    );
  }
  return v3ResearchKeys.includes(key) && acceptsOpeningInput(variant, key);
};

const explainStatus = (
  {
    key,
    selected,
    active,
    available,
    trainingEligible,
    trainingCount,
    material,
    importance,
    missingOnly,
    splitUsed,
    hasMissingFlag,
  },
  audit,
) => {
  const { incompatible, isArchive, isContext, name, variant, model, training, varying, boosted } =
    audit;
  if (incompatible || !definitions[key] || (selected && !trainingEligible))
    return [
      'incompatible_feature_version',
      'Column, model or receipt does not match the declared input schema.',
    ];
  if (selected) {
    if (boosted && !splitUsed) return ['unused_by_trees', 'No fitted split uses this column.'];
    if (!audit.issued) return ['selected', 'No prediction from this fit at the selected cutoff.'];
    if (!active && boosted)
      return ['selected', 'No split on this feature was visited by this observation.'];
    if (!available && !active)
      return [
        'unavailable_at_inference',
        'No finite observation. The value column receives its training mean.',
      ];
    if (!active) return ['selected', 'The fitted coefficient is zero.'];
    const reason = missingOnly
      ? 'Only the absence indicator was fitted.'
      : !available && hasMissingFlag
        ? 'The raw value is missing. The model uses its absence indicator.'
        : !available
          ? 'The fitted split evaluated a missing value at its training mean.'
          : null;
    if (importance === null) return ['selected', reason];
    return [material ? 'material_contribution' : 'negligible_contribution', reason];
  }
  if (!trainingEligible) {
    if (definitions[key].archiveControl)
      return [
        'research_only',
        'Stored chart evidence outside the four-input reconstruction mapping.',
      ];
    if (isArchive)
      return [
        'excluded',
        'The archived chart reconstruction supplies only the four shared confirmations.',
      ];
    if (definitions[key].control && variant !== 'shortHistory')
      return ['research_only', 'Short initialization control excluded from publication.'];
    if (isContext && !contextualModels(key).length)
      return [
        'excluded',
        'The expanded candidate can use this measurement. It is outside the ' +
          name +
          ' input list.',
      ];
    return ['excluded', 'Outside the ' + (isContext ? name : variant) + ' input list.'];
  }
  if (!model) {
    if (audit.trainingMessage) return ['training_unavailable', audit.trainingMessage];
    if (Number.isInteger(audit.eligibleExamples) && audit.eligibleExamples < requiredExamples)
      return [
        'insufficient_history',
        audit.eligibleExamples + ' eligible rows. The first split needs ' + requiredExamples + '.',
      ];
    return ['pending_initial_training', 'No fitted artifact for this candidate.'];
  }
  if (trainingCount !== null) {
    if (trainingCount < policy.minimumClassCount)
      return [
        'insufficient_coverage',
        trainingCount + ' finite observations. Fitting requires ' + policy.minimumClassCount + '.',
      ];
    if (!varying.has(key))
      return [
        'insufficient_variation',
        'No positive finite standard deviation on the training fold.',
      ];
    if (name === 'expanded' && model.projection === researchFeatureVersion)
      return [
        'feature_selection',
        'The training value varied, but no fitted tree split selected this measurement.',
      ];
    if (isContext && name !== 'expanded') {
      const budget = Math.max(2, Math.floor(training.length / policy.blockRows));
      for (const [family, order] of Object.entries(CONTEXT_FAMILIES)) {
        if (
          family !== 'H' &&
          order.filter((candidate) => varying.has(candidate)).indexOf(key) >= budget
        )
          return [
            'feature_selection',
            'Family ' +
              family +
              ' takes its first ' +
              budget +
              ' varying inputs in declared order.',
          ];
      }
    }
  }
  return ['excluded', 'Absent from the fitted artifact. No more specific reason is verified.'];
};

export const getFeatureRegistry = ({
  model = null,
  name,
  archive = false,
  modelVersion = model?.modelVersion,
  features = {},
  featureSchemaVersion = model?.featureSchemaVersion,
  training = [],
  decisionAt,
  receipt,
  eligibleExamples,
  trainingMessage,
  issued = true,
  contributions = [],
} = {}) => {
  const isArchive = archive || model?.origin === 'reconstructed';
  // 'boosted' and 'pressure' are experiment names in both generations.
  const isContext =
    !isArchive &&
    modelVersion !== v3 &&
    (Object.hasOwn(eligibleContext, name) ||
      name === 'expanded' ||
      modelVersion === contextModelVersion ||
      featureSchemaVersion === contextFeatureSchemaVersion);
  name ??= isContext ? 'G' : undefined;
  const variant = model?.hyperparameters?.variant ?? name;
  const expected = isContext ? contextFeatureSchemaVersion : openingFeatureVersion;
  const incompatible = !!(
    (featureSchemaVersion &&
      featureSchemaVersion !== expected &&
      !(isArchive && featureSchemaVersion === reconstructedSchema) &&
      !(name === 'expanded' && featureSchemaVersion === researchFeatureVersion)) ||
    (modelVersion && modelVersion !== (isContext ? contextModelVersion : v3)) ||
    (isArchive &&
      model?.reconstructedSchema &&
      model.reconstructedSchema !== reconstructedSchema) ||
    (name === 'expanded' && model && model.projection !== researchFeatureVersion)
  );
  const columns = model?.columns ?? [];
  const eligible = isArchive
    ? [...native, ...archiveResearchKeys, ...archiveControlKeys]
    : isContext
      ? context
      : native;
  const all = [...new Set([...eligible, ...columns.map((column) => column.key)])].sort();
  const varying = training.length
    ? new Set(
        trainingColumns(
          training,
          eligible.filter((key) => eligibility(key, { isArchive, isContext, name, variant })),
        )
          .filter((column) => !column.missingFlag)
          .map((column) => column.key),
      )
    : null;
  const boosted = model?.algorithm === 'boosted';
  const audit = {
    isArchive,
    isContext,
    incompatible,
    name,
    variant,
    model,
    training,
    varying,
    boosted,
    issued,
    eligibleExamples,
    trainingMessage,
  };
  const traversed = new Set();
  const used = new Set();
  const visit = (node) => {
    if (node.index === undefined) return;
    used.add(node.index);
    visit(node.left);
    visit(node.right);
  };
  if (boosted && !incompatible) {
    model.trees.forEach(visit);
    modelScore(model, features, (index) => traversed.add(index));
  }
  const observed = new Map();
  for (const { key, effect } of contributions ?? [])
    if (Number.isFinite(effect)) observed.set(key, (observed.get(key) ?? 0) + effect);
  const catalog = catalogFor(isContext);
  const rows = all.map((key) => {
    const indices = columns.flatMap((column, index) => (column.key === key ? [index] : []));
    const selected = indices.length > 0;
    const value = Number.isFinite(features[key]) ? features[key] : null;
    const available = value !== null;
    const trainingEligible = !incompatible && eligibility(key, audit);
    const active =
      issued &&
      trainingEligible &&
      indices.some((index) =>
        boosted
          ? traversed.has(index)
          : model.weights[index] !== 0 && (available || columns[index].missingFlag),
      );
    const importance =
      issued && trainingEligible && selected && observed.has(key)
        ? Math.abs(observed.get(key))
        : null;
    const findWeight = (missing) =>
      model?.weights?.[indices.find((index) => columns[index].missingFlag === missing)] ?? null;
    const details = {
      ...(catalog.get(key) ?? describeMeasurement(key, isContext)),
      value,
      calculated: Object.hasOwn(features, key),
      available,
      availableAt: available ? (decisionAt ?? null) : null,
      selected,
      active,
      importance,
      material: active && importance >= MATERIAL_LOG_ODDS,
      coefficient: findWeight(false),
      missingCoefficient: findWeight(true),
      hasMissingFlag: indices.some((index) => columns[index].missingFlag),
      splitUsed: boosted ? indices.some((index) => used.has(index)) : null,
      missingOnly: selected && indices.every((index) => columns[index].missingFlag),
      trainingEligible,
      liveEligible: trainingEligible && variant !== 'shortHistory',
      trainingCount:
        training.length && trainingEligible
          ? training.reduce((sum, row) => sum + Number(Number.isFinite(row.features[key])), 0)
          : null,
    };
    const [status, reason] = explainStatus(details, audit);
    return {
      ...details,
      status,
      reason,
      excluded:
        !selected &&
        !['pending_initial_training', 'insufficient_history', 'training_unavailable'].includes(
          status,
        ),
    };
  });
  for (const reference of referenceRows(receipt, isContext, decisionAt)) {
    const available = reference.value !== null;
    rows.push({
      ...catalog.get(reference.key),
      value: reference.value,
      selected: false,
      active: false,
      material: false,
      trainingEligible: false,
      liveEligible: false,
      excluded: true,
      trainingCount: null,
      coefficient: null,
      importance: null,
      available,
      calculated: available,
      availableAt: available ? (decisionAt ?? null) : null,
    });
  }
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const counts = { registered: rows.length };
  for (const field of [
    'calculated',
    'available',
    'trainingEligible',
    'selected',
    'active',
    'material',
    'excluded',
  ])
    counts[field] = rows.filter((row) => row[field]).length;
  return { counts, rows };
};
