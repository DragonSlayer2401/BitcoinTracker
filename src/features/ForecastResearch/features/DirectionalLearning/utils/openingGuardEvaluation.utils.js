import { evaluateOpeningChartMove } from '@/features/Forecasting/features/RoundForecast/utils/openingSignalEvidence.utils';
import { getJournalScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';

export const guardVariants = ['midpointOnly', 'flatOnly', 'combined'];

const observedRules = new Set([
  'observed_price_trend',
  'recent_price_change',
  'observed_candle_body',
  'flat_price_tie_up',
  'single_observation_tie_up',
]);

// An unrecorded close or unused fallback is unknown retrospectively. At issuance
// the guard can inspect the full packet and distinguish missing from unavailable here.
export const replayOpeningGuards = (technical) => {
  const { trend, chart, pricePaths, anchor } = technical;
  const horizon = chart.roundHorizon;
  const chartWasSelected = ['chart_trend', 'trained_chart_trend'].includes(trend.method);
  const primaryWasSelected = trend.method === 'primary_path_trend';
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  const knownRule = chartWasSelected || primaryWasSelected || observedRules.has(trend.method);
  const midpointWasSelected =
    primaryWasSelected && ['range_reversion', 'return_to_range'].includes(primary?.kind);
  // A trained chart can precede a selected path even when its old endpoint
  // equaled its estimated open. Rejecting it now would go directly to observations.
  const chartCanPrecedeSelection =
    chartWasSelected || (primaryWasSelected && horizon?.mode === 'trained');
  const chartEvidence =
    chartCanPrecedeSelection &&
    horizon?.status === 'issued' &&
    Number.isFinite(horizon.expectedPrice) &&
    horizon.expectedPrice > 0
      ? evaluateOpeningChartMove(
          anchor.price,
          horizon,
          pricePaths.evidence ?? technical.observedStructure,
        )
      : null;
  const flatRuleRejects = chartEvidence?.accepted === false;
  const missingEvidence = [];
  if (!knownRule) missingEvidence.push('unrecognized_recorded_rule');
  if (primaryWasSelected && !primary?.kind) missingEvidence.push('missing_primary_scenario');
  if (midpointWasSelected) missingEvidence.push('completed_minute_closes_not_archived');
  if (chartWasSelected && !chartEvidence) missingEvidence.push('missing_chart_endpoint');
  if (flatRuleRejects) missingEvidence.push('unused_observed_fallback_not_archived');
  const midpointOnly =
    !knownRule || (primaryWasSelected && !primary?.kind) || midpointWasSelected ? null : trend.side;
  const flatOnly =
    !knownRule || flatRuleRejects || (chartWasSelected && !chartEvidence) ? null : trend.side;

  return {
    incumbent: trend.side,
    midpointOnly,
    flatOnly,
    combined: midpointOnly && flatOnly ? trend.side : null,
    midpointWasSelected,
    chartEvidence,
    missingEvidence,
    exactFlatChartSelected: chartWasSelected && trend.projectedEndpoint === anchor.price,
    openingGap: chartWasSelected ? Math.abs(trend.projectedEndpoint - trend.projectedOpen) : null,
  };
};

const scoreSide = (row, side, target) => {
  if (target === 'journal85c') return getJournalScore(side, row.outcome, row.prices).status;
  if (!row.outcome) return 'pending';
  return side === row.outcome ? 'correct' : 'incorrect';
};

const summarizeDiagnosis = (rows) => {
  const summarize = (subset, target) => {
    const scores = subset.map((row) => scoreSide(row, row.recordedSide, target));
    return {
      correct: scores.filter((score) => score === 'correct').length,
      missed: scores.filter((score) => score === 'incorrect').length,
      pending: scores.filter((score) => score === 'pending').length,
    };
  };
  const describe = (subset) => ({
    calls: subset.length,
    official: summarize(subset, 'official'),
    journal85c: summarize(subset, 'journal85c'),
  });
  const flat = rows.filter((row) => row.guardReplay?.exactFlatChartSelected);
  const gaps = flat.map((row) => row.guardReplay.openingGap);
  return {
    allRecorded: describe(rows),
    midpointSelected: describe(rows.filter((row) => row.guardReplay?.midpointWasSelected)),
    exactFlatChartSelected: {
      ...describe(flat),
      minimumEstimatedOpenGap: gaps.length ? Math.min(...gaps) : null,
      maximumEstimatedOpenGap: gaps.length ? Math.max(...gaps) : null,
    },
    nearFlatChartSelected: describe(
      rows.filter(
        (row) =>
          ['chart_trend', 'trained_chart_trend'].includes(row.rule) &&
          row.guardReplay?.chartEvidence?.reason === 'near_flat_endpoint',
      ),
    ),
  };
};

export const evaluateOpeningGuards = (rows, { allowReplay = false } = {}) => {
  const captured = rows.filter((row) => row.guardComparison);
  const eligible = rows.map((row) => {
    const decisions = Object.fromEntries(
      guardVariants.map((name) => [
        name,
        row.guardComparison?.[name].side ?? (allowReplay ? row.guardReplay?.[name] : null),
      ]),
    );
    return { ...row, ...decisions };
  });
  const matched = eligible.filter((row) => guardVariants.every((name) => row[name]));
  const scoreTarget = (target) => {
    const panel = matched.filter((row) =>
      [row.recordedSide, ...guardVariants.map((name) => row[name])].every(
        (side) => scoreSide(row, side, target) !== 'pending',
      ),
    );
    const correct = (side, row) => scoreSide(row, side, target) === 'correct';
    const summarize = (name) => ({
      changed: panel.length ? panel.filter((row) => row[name] !== row.recordedSide).length : null,
      correct: panel.length ? panel.filter((row) => correct(row[name], row)).length : null,
      corrected: panel.length
        ? panel.filter((row) => !correct(row.recordedSide, row) && correct(row[name], row)).length
        : null,
      lost: panel.length
        ? panel.filter((row) => correct(row.recordedSide, row) && !correct(row[name], row)).length
        : null,
    });
    return {
      scored: panel.length,
      pending: matched.length - panel.length,
      incumbentCorrect: panel.length
        ? panel.filter((row) => correct(row.recordedSide, row)).length
        : null,
      ...Object.fromEntries(guardVariants.map((name) => [name, summarize(name)])),
    };
  };
  return {
    coverage: {
      issued: rows.length,
      preOpenGuardComparisons: captured.length,
      missingPreOpenComparisons: rows.length - captured.length,
      knownByVariant: Object.fromEntries(
        guardVariants.map((name) => [name, eligible.filter((row) => row[name]).length]),
      ),
      commonRounds: matched.length,
      unknownDecisions: eligible.length - matched.length,
    },
    changedOnCommonRounds: Object.fromEntries(
      guardVariants.map((name) => [
        name,
        matched.length ? matched.filter((row) => row[name] !== row.recordedSide).length : null,
      ]),
    ),
    official: scoreTarget('official'),
    journal85c: scoreTarget('journal85c'),
    ...(allowReplay && { originalRuleDiagnosis: summarizeDiagnosis(rows) }),
  };
};
