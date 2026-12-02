import { directionalFeatureGroups } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { checkDirectionalInputs } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import { backtestProtocol } from './backtestProtocol.utils.js';
import { estimatePairedGain } from './backtestUncertainty.utils.js';
import {
  decisionBlock,
  describeRows,
  directionalSplitPolicy,
  purgeDirectionalBlocks,
  separateDirectionalRows,
  splitDirectionalBlocks,
} from '../../DirectionalLearning/utils/directionalFolds.utils.js';

const tally = (counts, value) => {
  const key = value ?? 'unavailable';
  counts[key] = (counts[key] ?? 0) + 1;
};

// These are input counts on the scheduled market grid. A row can carry several
// descriptors or formation statuses. None of those statuses is a predicted event.
const summarizeInputs = (rows) => {
  const inputDisposition = {};
  const reasons = {};
  const frozenBaselines = { zeroChange: 0, momentum: 0, both: 0 };
  const variantInputOpportunities = {
    chartOnly: 0,
    indicatorsAndPressure: 0,
    pressureOnly: 0,
    combined: 0,
  };
  const observedFeatures = Object.fromEntries(
    Object.keys(directionalFeatureGroups).map((name) => [name, 0]),
  );
  const regime = {},
    descriptors = {},
    formationConfirmation = {},
    parentAlignment = {},
    venueAgreement = {};
  for (const row of rows) {
    const zero = Number.isFinite(row.zeroDisplacement);
    const momentum = Number.isFinite(row.momentumDisplacement);
    if (zero) frozenBaselines.zeroChange++;
    if (momentum) frozenBaselines.momentum++;
    if (zero && momentum) frozenBaselines.both++;
    const disposition = checkDirectionalInputs(row);
    tally(inputDisposition, disposition?.status ?? 'eligible-before-model');
    for (const reason of disposition?.reasons ?? []) tally(reasons, reason);
    const observed = Object.fromEntries(
      Object.entries(directionalFeatureGroups).map(([group, names]) => [
        group,
        names.some((name) => Number.isFinite(row.featureValues?.[name])),
      ]),
    );
    for (const [group, available] of Object.entries(observed))
      if (available) observedFeatures[group]++;
    const chart = observed.structure || observed.pattern;
    const confirmation = observed.indicators || observed.pressure;
    if (!checkDirectionalInputs(row, { includeConflict: false })) {
      if (chart) variantInputOpportunities.chartOnly++;
      if (confirmation) variantInputOpportunities.indicatorsAndPressure++;
      if (observed.pressure) variantInputOpportunities.pressureOnly++;
      if (!disposition && chart && confirmation) variantInputOpportunities.combined++;
    }
    const evidence = row.evidence;
    tally(regime, evidence?.regime?.direction);
    for (const descriptor of new Set(evidence?.regime?.descriptors ?? []))
      tally(descriptors, descriptor);
    const statuses = new Set(
      evidence?.hypotheses?.filter(({ kind }) => kind !== 'regime').map(({ status }) => status),
    );
    if (!statuses.size)
      tally(
        formationConfirmation,
        evidence?.timeframe?.status === 'observed' ? 'no-recorded-formation' : null,
      );
    for (const status of statuses) tally(formationConfirmation, status);
    tally(parentAlignment, evidence?.parent?.alignment);
    const agreement = row.featureValues?.crossVenueAgreement;
    tally(
      venueAgreement,
      agreement == null
        ? null
        : agreement > 0
          ? 'aligned'
          : agreement < 0
            ? 'divergent'
            : 'neutral',
    );
  }
  return {
    scheduled: describeRows(rows),
    frozenBaselines,
    inputDisposition,
    reasons,
    observedFeatures,
    variantInputOpportunities,
    regime,
    descriptors,
    formationConfirmation,
    parentAlignment,
    venueAgreement,
  };
};

// Replay the existing chronological roles, including blocks removed for crossing
// a later partition. Only earlier retained development can support a forward fit.
// Calibration outcomes never enter the training prefix and the historical test
// contributes only its schedule. A trained Phase 5 artifact postdates calibration.
export const auditHistoricalDirectionalCohort = (rows, archived) => {
  const split = splitDirectionalBlocks(rows);
  const byBlock = new Map();
  for (const row of rows) {
    const block = decisionBlock(row);
    if (!byBlock.has(block)) byBlock.set(block, []);
    byBlock.get(block).push(row);
  }
  const retained = new Set([...split.development, ...split.calibration]);
  const earlier = rows.filter(
    (row) => split.testStart !== null && decisionBlock(row) < split.testStart,
  );
  const validationAttempts = [];
  for (const [block, scheduled] of byBlock) {
    if (split.testStart === null || block === decisionBlock(rows[0]) || block >= split.testStart)
      continue;
    const prefix = split.development.filter((row) => decisionBlock(row) < block);
    const training = purgeDirectionalBlocks(prefix, block);
    const validation = scheduled.filter((row) => retained.has(row));
    const separated = separateDirectionalRows(training);
    const support = describeRows(separated);
    // This bounded diagnostic is for the already evaluated Phase 5 exports.
    // A newly viable fold needs its own fit and calibration before it can be scored.
    const reason = !validation.length
      ? 'validation-block-purged'
      : support.rows < directionalSplitPolicy.minimumDevelopmentRows ||
          support.dates < directionalSplitPolicy.minimumDevelopmentDates
        ? 'insufficient-separated-development-rows-or-dates'
        : 'requires-new-fold-specific-fit';
    validationAttempts.push({
      startAt: block,
      role: block < split.calibrationStart ? 'development' : 'calibration',
      scheduledValidationRows: scheduled.length,
      validationRows: validation.length,
      trainingPrefixRows: prefix.length,
      retainedTrainingRows: training.length,
      separatedTrainingUpperBound: support,
      reason,
    });
  }
  const historicalSplit = {
    development: describeRows(split.development),
    calibration: describeRows(split.calibration),
    test: describeRows(split.test),
    purged: split.purged,
    calibrationStart: split.calibrationStart,
    testStart: split.testStart,
  };
  const primary = backtestProtocol.directional.primary;
  let primaryValidationComparisons = null;
  if (archived.horizonSeconds === primary.horizonSeconds) {
    const attemptedBlocks = new Set(validationAttempts.map(({ startAt }) => startAt));
    const units = earlier
      .filter((row) => attemptedBlocks.has(decisionBlock(row)))
      .map((row) => ({
        id: String(row.decisionAt),
        startAt: row.decisionAt,
        endAt: row.decisionAt + row.horizonSeconds * 1000 + 1,
        candidateLoss: null,
        baselineLoss: null,
      }));
    primaryValidationComparisons = Object.fromEntries(
      primary.baselines.map((name) => [
        name,
        {
          reason: validationAttempts.some((fold) => fold.validationRows)
            ? 'no-fold-specific-fit'
            : 'no-retained-validation-rows',
          ...estimatePairedGain(units, { target: 'directional' }),
        },
      ]),
    );
  }
  return {
    horizonSeconds: archived.horizonSeconds,
    artifactId: archived.artifact?.id ?? null,
    scheduled: describeRows(rows),
    historicalSplit,
    validationAttempts,
    primaryValidationComparisons,
    inputCoverageBeforeHistoricalTest: summarizeInputs(earlier),
    archivedLabelCoverage: archived.labelCoverage,
    archivedVariants: Object.fromEntries(
      Object.entries(archived.training.variants).map(([name, variant]) => [
        name,
        {
          fitDataId: variant.fitDataId,
          reason: variant.reason,
          support: variant.support,
          historicalTestScheduled: split.test.length,
          historicalTestIssued: variant.evaluation?.candidate.issued ?? 0,
          historicalTestPaired: variant.evaluation?.paired.rows ?? 0,
          pairedWithCombined: variant.pairedWithCombined,
          historicalTestEvaluation: variant.evaluation,
        },
      ]),
    ),
    archivedBoosting: archived.training.boosting,
    previouslyScoredInternalTest: archived.training.heldOut,
    previouslyScoredHoldout: archived.holdout
      ? { ...archived.holdout, labelCoverage: archived.holdoutLabelCoverage }
      : null,
  };
};
