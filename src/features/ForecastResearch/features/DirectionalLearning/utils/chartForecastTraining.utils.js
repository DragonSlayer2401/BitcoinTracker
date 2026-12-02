// @ts-check
import {
  chartForecastHorizons,
  chartModelCellKey,
  chartModelVersions,
  isChartModelProvenance,
  isChartModelSource,
  isChartModelTime,
} from '../../../../Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';
import { computeChartModelId } from '../../../../Forecasting/features/TechnicalForecast/utils/chartModel.utils.js';
import {
  describeRows,
  directionalSplitPolicy,
  separateDirectionalRows,
  splitDirectionalBlocks,
} from './directionalFolds.utils.js';
import {
  chartFitPolicy,
  describeChartBaselines,
  evaluateChartCell,
  getChartPrior,
  summarizeChartPatterns,
} from './chartForecastEvaluation.utils.js';

/** @typedef {import('../../../../Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js').ChartModelFeatureRow} ChartModelFeatureRow */
/** @typedef {import('../../../../Forecasting/features/TechnicalForecast/utils/chartModel.utils.js').ChartModelArtifact} ChartModelArtifact */
/** @typedef {Pick<ChartModelFeatureRow, 'sourceId'|'construction'|'provenance'|'lookbackMs'>} ChartTrainingCohort */
/** @typedef {ChartTrainingCohort & {decisionAt: number, horizonSeconds: number}} ChartSchedule */
/** labelAvailableAt is the earliest admissible label vintage. The terminal fractional return
 * remains null when the same-source endpoint or that vintage is unavailable.
 * @typedef {{targetAt: number, labelAvailableAt: number|null, realizedReturn: number|null}} ChartTerminalLabel */
/** An issued chart carries the exact shared features. A scheduled observation may carry
 * only its identity and clocks when the chart abstained. Both contribute to coverage.
 * @typedef {(ChartModelFeatureRow|ChartSchedule) & ChartTerminalLabel} ChartTrainingRow */
/** @typedef {ChartTrainingCohort & {rows: readonly ChartTrainingRow[], datasetId: string,
 * asOf?: number, publicationClock?: () => number}} ChartFitOptions */
/** @typedef {'development'|'calibration'|'validation'} ChartFitStage */
/** @typedef {{horizonSeconds: number, scheduled: number, omitted: Record<string,number>,
 * purged: number, stages: Record<ChartFitStage, ReturnType<typeof prepareStage>['coverage']>,
 * validationBaselines: ReturnType<typeof describeChartBaselines>, supportedCells: number,
 * probabilityCells: number, cells: ReturnType<typeof evaluateChartCell>['review'][],
 * patternReliability: ReturnType<typeof summarizeChartPatterns>}} ChartHorizonReview */
/** @typedef {{version: 'chart-fit-review-v1', status: 'supported'|'unsupported', reasons: string[],
 * datasetId: string, cohort: ChartTrainingCohort, asOf: number, availableAt: number|null,
 * receivedRows: number, scheduledRows: number, exclusions: Record<string,number>,
 * policy: typeof chartFitPolicy, split: typeof directionalSplitPolicy & {calibrationStart: number|null,
 * validationStart: number|null, purged: number}, cutoffs: Record<'trainedThrough'|'calibratedThrough'|'validatedThrough', number|null>,
 * supportedCells: number, probabilityCells: number, horizons: ChartHorizonReview[]}} ChartFitReport */
/** @typedef {{artifact: ChartModelArtifact|null, report: ChartFitReport}} ChartFitResult */

const countReason = (counts, reason) => {
  counts[reason] = (counts[reason] ?? 0) + 1;
};
const supervisedFields = new Set(['targetAt', 'labelAvailableAt', 'realizedReturn']);

// Strip only the three future outcomes before using the shared strict chart encoder.
// Unrecognized features never enter a model; immature returns never enter any metric.
const scheduleRows = (rows, cohort, asOf) => {
  const schedule = new Map();
  /** @type {Record<string,number>} */
  const exclusions = {};
  for (const row of rows) {
    if (
      !row ||
      typeof row !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(row)) ||
      Object.values(Object.getOwnPropertyDescriptors(row)).some((d) => !Object.hasOwn(d, 'value'))
    ) {
      countReason(exclusions, 'invalid_input_row');
      continue;
    }
    if (Object.entries(cohort).some(([field, value]) => row[field] !== value)) {
      countReason(exclusions, 'different_chart_cohort');
      continue;
    }
    const { decisionAt, horizonSeconds, targetAt, labelAvailableAt, realizedReturn } = row;
    if (
      !isChartModelTime(decisionAt) ||
      !chartForecastHorizons.includes(horizonSeconds) ||
      decisionAt > asOf
    ) {
      countReason(exclusions, 'invalid_or_future_decision');
      continue;
    }
    const clock = isChartModelTime(labelAvailableAt) ? Math.min(asOf, labelAvailableAt) : null;
    const descriptors = Object.getOwnPropertyDescriptors(row);
    for (const field of supervisedFields) delete descriptors[field];
    const features = Object.create(null, descriptors);
    const key = chartModelCellKey(features);
    let reason = null;
    if (!key) reason = 'incompatible_or_unavailable_chart_features';
    else if (
      targetAt !== decisionAt + horizonSeconds * 1000 ||
      !isChartModelTime(labelAvailableAt) ||
      labelAvailableAt < targetAt
    )
      reason = 'missing_or_invalid_terminal_label_clock';
    else if (labelAvailableAt > asOf) reason = 'label_unavailable_at_fit';
    else if (!Number.isFinite(realizedReturn) || realizedReturn <= -1)
      reason = 'missing_or_invalid_terminal_return';
    const admitted = {
      decisionAt,
      horizonSeconds,
      labelAvailableAt: clock,
      key,
      reason,
      realizedReturn: reason ? null : realizedReturn,
      anchorPrice: key ? features.anchorPrice : null,
      anchorEventAt: key ? features.anchorEventAt : null,
      anchorAvailableAt: key ? features.anchorAvailableAt : null,
      heuristicReturn: key ? features.heuristicReturn : null,
      patternType: key ? features.patternType : null,
      patternState: key ? features.patternState : null,
      outlook: key ? features.outlook : null,
    };
    const identity = decisionAt + '/' + horizonSeconds;
    const previous = schedule.get(identity);
    if (previous) {
      if (
        previous.reason !== 'conflicting_scheduled_decision' &&
        JSON.stringify(previous) === JSON.stringify(admitted)
      )
        countReason(exclusions, 'duplicate_scheduled_decision');
      else {
        countReason(exclusions, 'conflicting_duplicate');
        schedule.set(identity, {
          ...admitted,
          key: null,
          reason: 'conflicting_scheduled_decision',
          realizedReturn: null,
          labelAvailableAt: Math.max(previous.labelAvailableAt ?? 0, clock ?? 0) || null,
        });
      }
    } else schedule.set(identity, admitted);
  }
  const ordered = [...schedule.values()].sort(
    (a, b) => a.decisionAt - b.decisionAt || a.horizonSeconds - b.horizonSeconds,
  );
  return { ordered, exclusions };
};

const latestLabel = (cutoff, rows) =>
  rows.reduce((latest, row) => Math.max(latest, row.labelAvailableAt), cutoff);

// The horizon-wide sample estimates pooled baselines and descriptive coverage.
// Each cell gets its own nonoverlapping sample for fitting and paired evaluation.
const prepareStage = (rows, horizon) => {
  const scheduled = rows.filter((row) => row.horizonSeconds === horizon);
  const eligible = scheduled.filter((row) => !row.reason);
  const independent = separateDirectionalRows(eligible);
  const byKey = new Map();
  for (const row of eligible) {
    if (!byKey.has(row.key)) byKey.set(row.key, []);
    byKey.get(row.key).push(row);
  }
  let cellRows = 0;
  let latestUsedLabel = latestLabel(0, independent);
  for (const [key, candidates] of byKey) {
    const separated = separateDirectionalRows(candidates);
    byKey.set(key, separated);
    cellRows += separated.length;
    latestUsedLabel = latestLabel(latestUsedLabel, separated);
  }
  return {
    independent,
    byKey,
    latestUsedLabel,
    coverage: {
      scheduled: scheduled.length,
      eligible: eligible.length,
      excludedOverlap: eligible.length - independent.length,
      ...describeRows(independent),
      cellRows,
      excludedCellOverlap: eligible.length - cellRows,
    },
  };
};

/** Fit one source/construction/provenance/lookback vintage from flattened issue rows and
 * their separately received terminal labels. Validation selects the eligible cells.
 * Returns a serializable report even when every cohort has insufficient evidence.
 * The report records asOf (latest readable evidence) and availableAt (model
 * publication, or null when no cell qualifies). Replays use the fit cutoff as
 * their publication clock; live training supplies an actual completion clock.
 * @param {ChartFitOptions} input @returns {Promise<ChartFitResult>} */
export const fitChartForecastArtifact = async ({
  rows,
  asOf = Date.now(),
  publicationClock = () => asOf,
  datasetId,
  sourceId,
  construction,
  provenance,
  lookbackMs,
}) => {
  if (
    !Array.isArray(rows) ||
    !isChartModelTime(asOf) ||
    typeof publicationClock !== 'function' ||
    !isChartModelTime(lookbackMs) ||
    !isChartModelSource(sourceId, construction) ||
    !isChartModelProvenance(provenance) ||
    typeof datasetId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(datasetId)
  )
    throw new TypeError(
      'Provide chart training rows, a verified source cohort, the dataset SHA-256 and a positive fit cutoff.',
    );
  const cohort = { sourceId, construction, provenance, lookbackMs };
  const { ordered, exclusions } = scheduleRows(rows, cohort, asOf);
  const split = splitDirectionalBlocks(ordered);
  const cells = [];
  const horizons = [];
  const cutoffs = { trainedThrough: 0, calibratedThrough: 0, validatedThrough: 0 };
  for (const horizonSeconds of chartForecastHorizons) {
    const scheduled = ordered.filter((row) => row.horizonSeconds === horizonSeconds);
    const development = prepareStage(split.development, horizonSeconds);
    const calibration = prepareStage(split.calibration, horizonSeconds);
    const validation = prepareStage(split.test, horizonSeconds);
    const prior = getChartPrior(calibration.independent);
    const keys = [...new Set(scheduled.map((row) => row.key).filter(Boolean))].sort();
    const reviews = [];
    let supportedCells = 0,
      probabilityCells = 0;
    for (const key of keys) {
      const { cell, review } = evaluateChartCell(
        key,
        development.byKey.get(key) ?? [],
        calibration.byKey.get(key) ?? [],
        validation.byKey.get(key) ?? [],
        prior,
      );
      if (cell) {
        cells.push(cell);
        supportedCells++;
        probabilityCells += Number(Boolean(cell.probabilityCounts));
      }
      reviews.push(review);
    }
    /** @type {Record<string,number>} */
    const omitted = {};
    for (const row of scheduled) if (row.reason) countReason(omitted, row.reason);
    const stages = {
      development: development.coverage,
      calibration: calibration.coverage,
      validation: validation.coverage,
    };
    horizons.push({
      horizonSeconds,
      scheduled: scheduled.length,
      omitted,
      purged:
        scheduled.length - Object.values(stages).reduce((sum, stage) => sum + stage.scheduled, 0),
      stages,
      validationBaselines: describeChartBaselines(validation.independent),
      supportedCells,
      probabilityCells,
      cells: reviews,
      patternReliability: summarizeChartPatterns(validation.independent),
    });
    cutoffs.trainedThrough = Math.max(cutoffs.trainedThrough, development.latestUsedLabel);
    cutoffs.calibratedThrough = Math.max(cutoffs.calibratedThrough, calibration.latestUsedLabel);
    cutoffs.validatedThrough = Math.max(cutoffs.validatedThrough, validation.latestUsedLabel);
  }
  /** @type {ChartFitReport} */
  const report = {
    version: 'chart-fit-review-v1',
    status: cells.length ? 'supported' : 'unsupported',
    reasons: cells.length ? [] : ['no_validated_chart_cells'],
    datasetId,
    cohort,
    asOf,
    availableAt: null,
    receivedRows: rows.length,
    scheduledRows: ordered.length,
    exclusions,
    policy: chartFitPolicy,
    split: {
      ...directionalSplitPolicy,
      calibrationStart: split.calibrationStart,
      validationStart: split.testStart,
      purged: split.purged,
    },
    cutoffs: {
      trainedThrough: cutoffs.trainedThrough || null,
      calibratedThrough: cutoffs.calibratedThrough || null,
      validatedThrough: cutoffs.validatedThrough || null,
    },
    supportedCells: cells.length,
    probabilityCells: cells.filter((cell) => cell.probabilityCounts).length,
    horizons,
  };
  if (!cells.length) return { artifact: null, report };
  cells.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const availableAt = publicationClock();
  if (!isChartModelTime(availableAt) || availableAt < asOf)
    throw new RangeError('Chart model publication must be at or after the fit data cutoff.');
  report.availableAt = availableAt;
  const payload = {
    ...chartModelVersions,
    datasetId,
    ...cohort,
    ...cutoffs,
    availableAt,
    cells,
  };
  return { artifact: { ...payload, modelId: await computeChartModelId(payload) }, report };
};
