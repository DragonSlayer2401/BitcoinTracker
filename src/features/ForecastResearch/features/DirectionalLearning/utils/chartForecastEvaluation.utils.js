// @ts-check
import { countDates } from './directionalFolds.utils.js';
import { chartModelPolicy } from '../../../../Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';

const classes = ['down', 'neutral', 'up'];
const average = (values) =>
  values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
const outcome = (value) => (value < 0 ? 'down' : value > 0 ? 'up' : 'neutral');
const dates = (rows) => ({ count: rows.length, days: countDates(rows) });
const tally = (rows) => {
  const counts = { down: 0, neutral: 0, up: 0 };
  for (const row of rows) counts[outcome(row.realizedReturn)]++;
  return counts;
};
const probabilities = (counts) => {
  const n = counts.down + counts.neutral + counts.up;
  return n ? classes.map((name) => counts[name] / n) : null;
};
const brier = (forecast, observed) =>
  observed && forecast
    ? classes.reduce(
        (sum, _, index) =>
          sum + forecast[index] ** 2 - 2 * forecast[index] * observed[index] + observed[index],
        0,
      )
    : null;
const quantile = (ordered, level) => {
  const index = (ordered.length - 1) * level;
  const low = Math.floor(index);
  return ordered[low] + (ordered[Math.ceil(index)] - ordered[low]) * (index - low);
};

/** These are fixed evidence gates for this offline model generation. The
 * validation split selects eligible cells and is never advertised as an untouched test. */
export const chartFitPolicy = Object.freeze({
  minimumStageRows: chartModelPolicy.minimumRows,
  minimumStageDays: chartModelPolicy.minimumDays,
  intervalQuantiles: Object.freeze([0.1, 0.9]),
  minimumValidationCoverage: 0.65,
  minimumProbabilityRows: chartModelPolicy.minimumProbabilityRows,
  minimumCalibrationSide: 2,
  minimumCalibrationFlat: 1,
  maximumFrequencyError: 0.15,
});
const improves = (candidate, baseline) =>
  Number.isFinite(candidate) &&
  Number.isFinite(baseline) &&
  baseline - candidate > Number.EPSILON * Math.max(1, Math.abs(candidate), Math.abs(baseline));

export const getChartPrior = (rows) => probabilities(tally(rows));

export const describeChartBaselines = (rows) => ({
  count: rows.length,
  zeroMae: average(rows.map((row) => Math.abs(row.realizedReturn))),
  heuristicMae: average(rows.map((row) => Math.abs(row.heuristicReturn - row.realizedReturn))),
});

const reviewProbabilities = (calibration, validation, prior) => {
  const counts = tally(calibration);
  const observed = tally(validation);
  const forecast = probabilities(counts);
  const actual = probabilities(observed);
  const candidateBrier = brier(forecast, actual);
  const baseRateBrier = brier(prior, actual);
  const uniformBrier = brier([1 / 3, 1 / 3, 1 / 3], actual);
  const frequencyErrors =
    actual && forecast ? actual.map((frequency, i) => Math.abs(frequency - forecast[i])) : [];
  const maxFrequencyError = frequencyErrors.length ? Math.max(...frequencyErrors) : null;
  const reasons = [];
  if (
    calibration.length < chartFitPolicy.minimumProbabilityRows ||
    validation.length < chartFitPolicy.minimumProbabilityRows ||
    countDates(calibration) < chartFitPolicy.minimumStageDays ||
    countDates(validation) < chartFitPolicy.minimumStageDays
  )
    reasons.push('insufficient_probability_support');
  if (
    counts.down < chartFitPolicy.minimumCalibrationSide ||
    counts.up < chartFitPolicy.minimumCalibrationSide ||
    counts.neutral < chartFitPolicy.minimumCalibrationFlat ||
    classes.some((name) => observed[name] === 0)
  )
    reasons.push('insufficient_direction_class_support');
  if (!improves(candidateBrier, baseRateBrier) || !improves(candidateBrier, uniformBrier))
    reasons.push('no_paired_probability_skill');
  if (maxFrequencyError === null || maxFrequencyError > chartFitPolicy.maximumFrequencyError)
    reasons.push('unreliable_validation_frequencies');
  return {
    counts: reasons.length ? null : { ...counts, days: countDates(calibration) },
    review: {
      reasons,
      calibrationCounts: counts,
      validationCounts: observed,
      candidateBrier,
      baseRateBrier,
      uniformBrier,
      maxFrequencyError,
    },
  };
};

/** A cell's point is learned only on development returns. Calibration refines the
 * residual interval and sign frequencies. Held-out returns can only reject these estimates. */
export const evaluateChartCell = (key, development, calibration, validation, prior) => {
  const support = {
    development: dates(development),
    calibration: dates(calibration),
    validation: dates(validation),
  };
  const reasons = Object.entries(support).flatMap(([stage, { count, days }]) =>
    count < chartFitPolicy.minimumStageRows || days < chartFitPolicy.minimumStageDays
      ? ['insufficient_' + stage + '_support']
      : [],
  );
  if (reasons.length)
    return {
      cell: null,
      review: { key, support, reasons, point: null, range: null, probability: null },
    };
  const meanReturn = average(development.map((row) => row.realizedReturn));
  // Within one cell the point is constant. Quantiles of its residuals shifted
  // back to return space equal return quantiles, without subtract/add roundoff.
  const calibrationReturns = calibration.map((row) => row.realizedReturn).sort((a, b) => a - b);
  const [lowerReturn, upperReturn] = chartFitPolicy.intervalQuantiles.map((level) =>
    quantile(calibrationReturns, level),
  );
  const mae = (predict) =>
    average(validation.map((row) => Math.abs(predict(row) - row.realizedReturn)));
  const point = {
    candidateMae: mae(() => meanReturn),
    zeroMae: mae(() => 0),
    heuristicMae: mae((row) => row.heuristicReturn),
  };
  const covered = validation.filter(
    (row) => row.realizedReturn >= lowerReturn && row.realizedReturn <= upperReturn,
  ).length;
  const range = {
    lowerReturn,
    upperReturn,
    covered,
    count: validation.length,
    coverage: covered / validation.length,
  };
  if (
    ![meanReturn, lowerReturn, upperReturn].every((v) => Number.isFinite(v) && v > -1) ||
    lowerReturn > upperReturn
  )
    reasons.push('invalid_fitted_return_range');
  if (
    !improves(point.candidateMae, point.zeroMae) ||
    !improves(point.candidateMae, point.heuristicMae)
  )
    reasons.push('no_paired_point_skill');
  if (range.coverage < chartFitPolicy.minimumValidationCoverage)
    reasons.push('insufficient_validation_range_coverage');
  const probability = reviewProbabilities(calibration, validation, prior);
  const cell = reasons.length
    ? null
    : {
        key,
        count: support.development.count,
        days: support.development.days,
        calibrationCount: support.calibration.count,
        calibrationDays: support.calibration.days,
        validationCount: support.validation.count,
        validationDays: support.validation.days,
        meanReturn,
        lowerReturn,
        upperReturn,
        probabilityCounts: probability.counts,
      };
  return { cell, review: { key, support, reasons, point, range, probability: probability.review } };
};

/** Terminal direction agreement for nonoverlapping validation decisions with a
 * visible pattern. Counts describe issued hypotheses, not unique physical formations. */
export const summarizeChartPatterns = (rows) => {
  const totals = new Map();
  for (const row of rows) {
    if (row.patternType === 'none') continue;
    const key = JSON.stringify([row.patternType, row.patternState, row.outlook]);
    const entry = totals.get(key) ?? {
      patternType: row.patternType,
      patternState: row.patternState,
      outlook: row.outlook,
      count: 0,
      matching: 0,
      dates: new Set(),
    };
    entry.count++;
    entry.dates.add(Math.floor(row.decisionAt / 86_400_000));
    const side = { bearish: 'down', bullish: 'up', neutral: 'neutral' }[row.outlook];
    entry.matching += Number(side === outcome(row.realizedReturn));
    totals.set(key, entry);
  }
  return [...totals.values()].map(({ dates, ...entry }) => ({
    ...entry,
    days: dates.size,
    observedFraction: entry.matching / entry.count,
    status:
      entry.count >= chartFitPolicy.minimumStageRows &&
      dates.size >= chartFitPolicy.minimumStageDays
        ? 'observed'
        : 'sparse',
  }));
};
