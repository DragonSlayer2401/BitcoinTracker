// @ts-check
import { createHash } from 'node:crypto';
import {
  directionalFeatureGroups as groups,
  directionalFeatureVersion,
  directionalHorizons,
  directionalLabelVersion,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import {
  directionalCalibrationVersion,
  directionalCoverageMask,
  directionalModelVersion,
  directionClasses,
  predictDirectionalHeads,
  scoreDirectionalModel,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js';
import { fitDirectionalStumps, predictDirectionalStumps } from './directionalBoosting.utils.js';
import {
  describeDirectionalEventFit,
  evaluateDirectionalEventHoldout,
} from './directionalEventEvaluation.utils.js';
import { fitDirectionalEventHeads } from './directionalEventModels.utils.js';
import {
  archiveFormationOutcomes,
  canIssue,
  hasTechnicalInputs,
  isLabeled,
  issuedDirectionalPrediction,
  scorePairedDirectionalRows,
  scoreMovementRows,
} from './directionalEvaluation.utils.js';
import {
  countDates,
  decisionBlock,
  describeRows,
  directionalSplitPolicy as policy,
  purgeDirectionalBlocks,
  separateDirectionalRows,
  splitDirectionalBlocks,
} from './directionalFolds.utils.js';
import {
  fitConfirmationResiduals,
  fitDirectionalCalibration,
  fitDirectionalHead,
} from './directionalModels.utils.js';

export {
  evaluateDirectionalHoldout,
  verifyDirectionalArtifactDigest,
} from './directionalEvaluation.utils.js';
export {
  evaluateDirectionalEventHoldout,
  verifyDirectionalEventArtifactDigest,
} from './directionalEventEvaluation.utils.js';

export const directionalTrainingVersion = 'directional-forward-fit-v2';

const chartNames = [...groups.structure, ...groups.pattern];
const confirmationNames = [...groups.indicators, ...groups.pressure];
const candidates = [
  { name: 'chartOnly', base: chartNames },
  { name: 'indicatorsAndPressure', base: confirmationNames },
  { name: 'pressureOnly', base: groups.pressure },
  { name: 'combined', base: chartNames, adjustment: confirmationNames },
  { name: 'withoutStructure', base: groups.pattern, adjustment: confirmationNames },
  { name: 'withoutPatterns', base: groups.structure, adjustment: confirmationNames },
  { name: 'withoutIndicators', base: chartNames, adjustment: groups.pressure },
  { name: 'withoutPressure', base: chartNames, adjustment: groups.indicators },
  ...groups.pattern
    .filter((name) => name.endsWith('Bias'))
    .map((family) => ({
      name: 'without-' + family,
      base: chartNames.filter((name) => name !== family && name !== 'patternAgeSeconds'),
      adjustment: confirmationNames,
    })),
];
const sha256 = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const observes = (row, names) => names.some((name) => Number.isFinite(row.featureValues?.[name]));
const trainingRows = (rows, names, eligible = hasTechnicalInputs) =>
  separateDirectionalRows(
    rows.filter((row) => isLabeled(row) && eligible(row) && observes(row, names)),
  );
const coverageFor = (names, train, meta) => {
  const byMask = {};
  const count = (rows, role) => {
    for (const row of rows) {
      const mask = directionalCoverageMask(row.featureValues, names);
      const counts = byMask[mask] ?? { training: 0, confirmation: 0 };
      counts[role]++;
      byMask[mask] = counts;
    }
  };
  count(train, 'training');
  if (meta) count(meta, 'confirmation');
  return {
    names,
    byMask: Object.fromEntries(
      Object.entries(byMask).filter(
        ([, counts]) => counts.training >= 4 && (!meta || counts.confirmation >= 4),
      ),
    ),
  };
};
const hasFoldSupport = (rows) =>
  rows.length >= policy.minimumFoldRows && countDates(rows) >= policy.minimumFoldDates;
const latestLabel = (rows) =>
  rows.reduce(
    (latest, row) =>
      Number.isSafeInteger(row.labelAvailableAt) ? Math.max(latest, row.labelAvailableAt) : latest,
    0,
  );
const supportsDevelopment = (rows) =>
  rows.length >= policy.minimumDevelopmentRows &&
  countDates(rows) >= policy.minimumDevelopmentDates;

const trainChartFolds = (scheduled, names) => {
  const blocks = [...new Set(scheduled.map(decisionBlock))];
  const folds = [],
    predictions = [];
  for (let fold = 1; fold <= 3 && blocks.length >= 4; fold++) {
    const startAt = blocks[Math.floor((blocks.length * fold) / 4)];
    const endBefore = blocks[Math.floor((blocks.length * (fold + 1)) / 4)] ?? Infinity;
    const before = scheduled.filter((row) => decisionBlock(row) < startAt);
    const retained = purgeDirectionalBlocks(before, startAt);
    const train = trainingRows(retained, names);
    const base = hasFoldSupport(train) ? fitDirectionalHead(train, names) : null;
    const coverage = coverageFor(names, train);
    const validation = scheduled.filter(
      (row) => decisionBlock(row) >= startAt && decisionBlock(row) < endBefore,
    );
    // Each downstream fit selects its own separated examples after checking its
    // required inputs, conflicts and baseline availability at these issue times.
    const validationRows = validation.filter(
      (row) => isLabeled(row) && hasTechnicalInputs(row) && observes(row, names),
    );
    let issued = 0;
    if (base) {
      for (const row of validationRows) {
        const chart = predictDirectionalHeads({ base, coverage }, row.featureValues);
        if (chart) {
          predictions.push({ ...row, chart });
          issued++;
        }
      }
    }
    folds.push({
      startAt,
      endBefore: Number.isFinite(endBefore) ? endBefore : null,
      purged: before.length - retained.length,
      training: describeRows(train),
      trainingCutoff: latestLabel(train) || null,
      scheduled: describeRows(validation),
      validation: describeRows(validationRows),
      issued,
    });
  }
  return { predictions, folds };
};

const fitCandidate = (candidate, split, foldCache) => {
  const { base: names, adjustment } = candidate;
  const train = trainingRows(split.development, names);
  const support = { training: describeRows(train), confirmation: null, folds: [] };
  const eligible = candidate.name === 'combined' ? canIssue : hasTechnicalInputs;
  if (!supportsDevelopment(train))
    return { reason: 'insufficient-separated-development-rows-or-dates', support };
  const base = fitDirectionalHead(train, names);
  if (!base) return { reason: 'insufficient-observed-training-columns', support };
  const model = { base, adjustment: null };
  let meta = [];
  if (adjustment) {
    const key = names.join('|');
    if (!foldCache.has(key)) foldCache.set(key, trainChartFolds(split.development, names));
    const chart = foldCache.get(key);
    meta = trainingRows(chart.predictions, adjustment, eligible);
    support.folds = chart.folds;
    support.confirmation = describeRows(meta);
    if (
      chart.folds.filter(
        (fold) =>
          fold.issued > 0 &&
          meta.some(
            (row) =>
              row.decisionAt >= fold.startAt &&
              (fold.endBefore === null || row.decisionAt < fold.endBefore),
          ),
      ).length < 2 ||
      !hasFoldSupport(meta)
    )
      return { reason: 'insufficient-out-of-fold-confirmation-support', support };
    model.adjustment = fitConfirmationResiduals(meta, adjustment);
    if (!model.adjustment) return { reason: 'insufficient-observed-confirmation-columns', support };
  }
  model.coverage = coverageFor([...names, ...(adjustment ?? [])], train, adjustment ? meta : null);
  if (!Object.keys(model.coverage.byMask).length)
    return { reason: 'insufficient-matching-feature-coverage', support };
  const calibrationRows = separateDirectionalRows(
    split.calibration.filter(
      (row) => isLabeled(row) && eligible(row) && predictDirectionalHeads(model, row.featureValues),
    ),
  );
  const calibration = fitDirectionalCalibration(model, calibrationRows);
  const pack = (rows) =>
    rows.map((row) => [
      row.decisionAt,
      row.labelAvailableAt,
      row.displacement,
      ...[...names, ...(adjustment ?? [])].map((name) =>
        Number.isFinite(row.featureValues[name]) ? row.featureValues[name] : null,
      ),
    ]);
  const fitDataId = sha256({
    development: pack(train),
    confirmation: pack(meta),
    calibration: pack(calibrationRows),
  });
  return {
    model,
    calibration,
    support,
    reason: null,
    trainingCutoff: Math.max(latestLabel(train), latestLabel(meta)),
    fitDataId,
    eligible,
  };
};

const trainBoostingComparator = (split, chartFolds) => {
  const names = [...chartNames, ...confirmationNames];
  const train = trainingRows(split.development, names);
  if (train.length < 48 || countDates(train) < 6)
    return { reason: 'requires-48-separated-examples-and-six-development-dates' };
  const matched = separateDirectionalRows(
    (chartFolds?.predictions ?? []).filter((row) => Number.isFinite(row.momentumDisplacement)),
  );
  if (!hasFoldSupport(matched)) return { reason: 'insufficient-paired-development-predictions' };
  const absError = (getPrediction) =>
    matched.reduce((sum, row) => sum + Math.abs(getPrediction(row) - row.displacement), 0) /
    matched.length;
  const development = {
    rows: matched.length,
    chartMaeUsd: absError((row) => row.chart.location),
    momentumMaeUsd: absError((row) => row.momentumDisplacement),
  };
  if (development.chartMaeUsd < development.momentumMaeUsd)
    return { reason: 'prespecified-simpler-model-limitation-absent', development };
  const model = fitDirectionalStumps(train, names);
  return { model, reason: model ? null : 'no-supported-tree-split', development };
};

const createArtifact = (cohort, fit, testStart) => {
  if (!fit.model) return null;
  const { calibration, support } = fit;
  const payload = {
    ...cohort,
    status: 'research',
    trainingVersion: directionalTrainingVersion,
    modelVersion: directionalModelVersion,
    calibrationVersion: directionalCalibrationVersion,
    datasetId: fit.fitDataId,
    splitVersion: policy.version,
    trainingCutoff: fit.trainingCutoff,
    calibrationCutoff: calibration.cutoff,
    availableAt: testStart - 1,
    model: fit.model,
    calibration: calibration.calibration,
    calibrationStatus: calibration.calibration ? 'calibrated' : 'unsupported',
    support: {
      trainingRows: support.training.rows,
      trainingDates: support.training.dates,
      confirmationRows: support.confirmation.rows,
      confirmationDates: support.confirmation.dates,
      calibrationRows: calibration.rows,
      calibrationDates: calibration.dates,
      calibrationClassCounts: Object.fromEntries(
        directionClasses.map((name, index) => [name, calibration.counts[index]]),
      ),
      calibrationByMask: calibration.support,
    },
  };
  return { ...payload, id: sha256(payload) };
};

const matchesCohort = (row, cohort) =>
  Object.keys(cohort).every((key) => row?.[key] === cohort[key]);

const orderCohortRows = (rows, cohort) => {
  const sorted = [...rows].sort((left, right) => left.decisionAt - right.decisionAt);
  for (const [index, row] of sorted.entries()) {
    if (
      !Number.isSafeInteger(row.decisionAt) ||
      row.decisionAt <= 0 ||
      row.decisionAt === sorted[index - 1]?.decisionAt ||
      !matchesCohort(row, cohort)
    )
      throw new Error('Duplicate, invalid or mismatched scheduled directional decision.');
  }
  return sorted;
};

const evaluateFit = (rows, fit, predict) => ({
  reason: fit.reason,
  evaluation: fit.model ? scorePairedDirectionalRows(rows, predict, null) : null,
});

/** Fit one predefined market source/horizon/provenance. Supply its complete UTC
 * schedule, including censored rows. The final block only scores frozen candidates.
 * The caller owns verified source manifests and the separately matured label join. */
export const trainDirectionalCohort = ({
  rows,
  sourceId,
  instrument,
  currency,
  horizonSeconds,
  provenance,
  featureVersion,
  labelVersion,
  datasetId,
}) => {
  const cohort = {
    sourceId,
    instrument,
    currency,
    horizonSeconds,
    provenance,
    featureVersion,
    labelVersion,
  };
  if (
    sourceId !== 'cf-brti' ||
    instrument !== 'BRTI' ||
    currency !== 'USD' ||
    !directionalHorizons.includes(horizonSeconds) ||
    featureVersion !== directionalFeatureVersion ||
    labelVersion !== directionalLabelVersion ||
    !['synthetic-fixture', 'original-recording'].includes(provenance) ||
    typeof datasetId !== 'string' ||
    !datasetId.length
  )
    throw new Error('Unsupported directional training cohort or schema.');
  const sorted = orderCohortRows(rows, cohort);
  const split = splitDirectionalBlocks(sorted);
  const eventModel = fitDirectionalEventHeads({
    development: split.development,
    calibration: split.calibration,
  });
  const eventPayload = {
    ...cohort,
    status: 'research',
    datasetId: eventModel.fitDataId,
    splitVersion: policy.version,
    availableAt: split.testStart - 1,
    eventModel,
  };
  const eventArtifact = eventModel.hasIssuableHead
    ? { ...eventPayload, id: sha256(eventPayload) }
    : null;
  const cache = new Map(),
    fits = new Map();
  for (const candidate of candidates)
    fits.set(candidate.name, fitCandidate(candidate, split, cache));
  const boosting = trainBoostingComparator(split, cache.get(chartNames.join('|')));
  const artifact = createArtifact(cohort, fits.get('combined'), split.testStart);
  const combinedPrediction = (row) => issuedDirectionalPrediction(row, artifact);
  const forecast = (name) => {
    if (name === 'combined') return combinedPrediction;
    const fit = fits.get(name);
    return (row) =>
      fit.model && fit.eligible(row)
        ? scoreDirectionalModel(fit.model, fit.calibration.calibration, row.featureValues)
        : null;
  };
  const boostedForecast = (row) =>
    boosting.model && canIssue(row)
      ? predictDirectionalStumps(boosting.model, row.featureValues)
      : null;
  const predictors = Object.fromEntries(candidates.map(({ name }) => [name, forecast(name)]));
  const chartForecast = predictors.chartOnly;
  const variants = Object.fromEntries(
    candidates.map(({ name }) => {
      const fit = fits.get(name);
      const predict = predictors[name];
      const matched =
        name !== 'combined' && fit.model && artifact
          ? split.test.filter((row) => isLabeled(row) && combinedPrediction(row) && predict(row))
          : [];
      return [
        name,
        {
          reason: fit.reason,
          support: fit.support,
          fitDataId: fit.fitDataId ?? null,
          calibrationByMask: fit.calibration?.support ?? {},
          pairedWithCombined: matched.length
            ? {
                rows: matched.length,
                candidate: scoreMovementRows(matched, predict),
                combined: scoreMovementRows(matched, combinedPrediction),
              }
            : null,
          evaluation: fit.model
            ? scorePairedDirectionalRows(split.test, predict, chartForecast)
            : null,
        },
      ];
    }),
  );
  const lastDecisionAt = sorted.at(-1)?.decisionAt;
  const protectedUntil =
    lastDecisionAt == null
      ? 0
      : Math.max(
          lastDecisionAt + policy.maximumHorizonMs + policy.revisionWaitMs,
          latestLabel(sorted),
        ) + policy.embargoMs;
  const checkHoldoutTime = (decisionAt) => {
    if (!Number.isSafeInteger(decisionAt) || decisionAt <= protectedUntil)
      throw new Error('External holdout must follow all development-panel labels and the embargo.');
  };
  const { labelVersion: _labelVersion, ...featureCohort } = cohort;
  const issueFields = new Set([
    ...Object.keys(featureCohort),
    'decisionAt',
    'snapshotId',
    'construction',
    'intervalSeconds',
    'lookbackMs',
    'anchor',
    'anchorReason',
    'inputReason',
    'featureValues',
    'conflictReasons',
    'objectives',
    'invalidations',
    'evidence',
    'eventOpportunities',
  ]);
  const predictHoldout = (features) => {
    if (
      !matchesCohort(features, featureCohort) ||
      Object.keys(features).some((key) => !issueFields.has(key))
    )
      throw new Error('Holdout predictions require issue-time features from the fitted cohort.');
    checkHoldoutTime(features.decisionAt);
    return {
      variants: Object.fromEntries(
        candidates.map(({ name }) => [name, predictors[name](features)]),
      ),
      boosting: boostedForecast(features),
    };
  };
  // These predictors keep the development fits and calibrators. A later panel can
  // score each one against its own paired baselines even if the combined fit failed.
  const evaluateHoldout = (holdoutRows) => {
    const ordered = orderCohortRows(holdoutRows, cohort);
    if (ordered.length) checkHoldoutTime(ordered[0].decisionAt);
    return {
      variants: Object.fromEntries(
        candidates.map(({ name }) => [
          name,
          evaluateFit(ordered, fits.get(name), predictors[name]),
        ]),
      ),
      boosting: evaluateFit(ordered, boosting, boostedForecast),
      events: evaluateDirectionalEventHoldout({ rows: ordered, eventArtifact }),
    };
  };
  return {
    artifact,
    eventArtifact,
    predictHoldout,
    evaluateHoldout,
    report: {
      datasetId,
      trainingVersion: directionalTrainingVersion,
      policy,
      seed: null,
      scheduled: describeRows(sorted),
      eligible: sorted.filter(canIssue).length,
      labeled: sorted.filter(isLabeled).length,
      split: {
        development: describeRows(split.development),
        calibration: describeRows(split.calibration),
        test: describeRows(split.test),
        purged: split.purged,
        calibrationStart: split.calibrationStart,
        testStart: split.testStart,
      },
      reason: fits.get('combined').reason,
      variants,
      boosting: {
        reason: boosting.reason,
        development: boosting.development ?? null,
        evaluation: boosting.model
          ? scorePairedDirectionalRows(split.test, boostedForecast, chartForecast)
          : null,
      },
      heldOut: scorePairedDirectionalRows(split.test, combinedPrediction, chartForecast),
      events: {
        ...describeDirectionalEventFit(eventModel),
        heldOut: evaluateDirectionalEventHoldout({ rows: split.test, eventArtifact }),
      },
      formations: archiveFormationOutcomes(sorted),
    },
  };
};
