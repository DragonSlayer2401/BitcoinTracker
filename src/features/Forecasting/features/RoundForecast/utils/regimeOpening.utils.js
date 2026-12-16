import { samplePricePath } from '../../TechnicalForecast/utils/pricePaths.utils';
import { isPatternOpeningVersion } from './openingModel.config';
import { getOpeningPattern } from './openingPattern.utils';

const getFamily = (projection, scenario, horizon, category) => {
  const primary = projection.method === 'primary_path_trend';
  const kind = primary ? scenario : horizon?.hypothesis;
  if (category === 'reversal' || category === 'continuation') return category;
  if (category === 'consolidation') return 'breakout';
  if (
    ['rejection', 'repeated-rejection', 'rejection_up', 'rejection_down', 'retest'].includes(kind)
  )
    return 'rejection';
  if (
    [
      'range_reversion',
      'return_to_range',
      'failed-breakdown',
      'failed-breakout',
      'change-of-character',
      'reversal_after_up',
      'reversal_after_down',
    ].includes(kind)
  )
    return 'reversal';
  if (['breakout', 'breakdown', 'acceptance'].includes(kind)) return 'breakout';
  if (['trend_up', 'trend_down', 'trend-continuation'].includes(kind)) return 'continuation';
  return 'momentum';
};

// Score each eligible projection once. No independent vote, probability or
// projected price is manufactured from a regime or from market pressure.
const scoreProjection = (projection, paths, chart, context) => {
  const { method, side, projectedOpen, projectedEndpoint, endpointElapsedMs, pattern } = projection;
  const { weights, readings, regime, crisis, pressureDirection } = context;
  const primary = method === 'primary_path_trend';
  const scenario = paths.paths.find((path) => path.id === paths.primaryPathId)?.kind;
  const formation = paths.evidence?.formation;
  const chartPattern = chart.roundHorizon?.primaryPattern;
  const usesPath = formation && pattern?.id && pattern.id === formation.id;
  const usesChart =
    chartPattern &&
    ((pattern?.id && pattern.id === chartPattern.id) ||
      (!pattern && !primary && chart.roundHorizon.hypothesis === chartPattern.type));
  const category = usesChart
    ? chartPattern.category
    : usesPath
      ? chart.pathFormationCategory
      : null;
  const family = getFamily(projection, scenario, chart.roundHorizon, category);
  const confirmed =
    Boolean(
      (usesChart && chartPattern.state === 'confirmed') ||
      (usesPath && formation.state === 'confirmed'),
    ) ||
    (primary ? paths.evidence?.confirmation : chart.roundHorizon?.confirmationStatus) ===
      'supported' ||
    ['repeated-rejection', 'retest', 'confirmed-swings'].includes(pattern?.type);
  const direction = side === 'UP' ? 'bullish' : 'bearish';
  const trending = ['bullish', 'bearish'].includes(regime);
  const continuation = family === 'continuation' || family === 'momentum' || family === 'breakout';
  const relativeMove =
    readings.atr > 0 ? Math.abs(projectedEndpoint - projectedOpen) / readings.atr : null;
  const weakMove =
    relativeMove !== null &&
    Math.abs(projectedEndpoint - projectedOpen) <= context.invalidationBuffer;
  // Broader alignment is a small tie-breaker. An isolated Supertrend flip
  // never chooses an alternative without other supporting evidence.
  const aligned =
    readings.supertrendBars >= weights.supertrendMinimumBars &&
    direction === readings.supertrendSide;
  let score = weights[family];
  if (trending && direction !== regime && continuation) score = Math.min(score, weights.reversal);
  if (trending && direction === regime && continuation && aligned) score += weights.context;
  if (family === 'rejection' && regime === 'ranging' && confirmed) score += 2 * weights.context;
  if (!confirmed && (regime === 'choppy' || (family === 'breakout' && regime === 'ranging')))
    score *= weights.unconfirmed;
  if (weakMove) score *= weights.smallMove;
  if (crisis && direction === pressureDirection) score += weights.pressure;
  return {
    method,
    side,
    projectedOpen,
    projectedEndpoint,
    endpointElapsedMs,
    ...(pattern && { pattern }),
    family,
    aligned,
    confirmed,
    relativeMove,
    score,
  };
};

export const selectRegimeProjection = (projections, paths, chart, context) => {
  const [baseline, alternate] = projections;
  if (!context || !baseline) return baseline;
  const candidates = projections.map((projection) =>
    scoreProjection(projection, paths, chart, context),
  );
  const [first, second] = candidates;
  const stronger =
    second &&
    second.score > first.score + context.weights.selectionMargin &&
    (context.regime !== 'choppy' || second.confirmed || context.crisis);
  const selected = stronger ? alternate : baseline;
  return {
    ...selected,
    weighting: {
      version: context.schemaVersion,
      baseline: { side: baseline.side, method: baseline.method },
      candidates,
    },
  };
};

// Earlier archives kept the full primary path but sometimes only the 900 s
// chart endpoint. The straight chart segment below is for the separately
// labelled historical approximation only. Live issuance uses every knot.
export const replayRegimeOpening = (technical, current) => {
  const { trend, chart, pricePaths: paths, anchor, decisionAt } = technical;
  if (!current) return trend;
  if (
    current.price !== anchor?.price ||
    current.endAt !== anchor.eventAt ||
    current.availableAt > decisionAt
  )
    return null;
  const recorded = trend.weighting?.candidates;
  if (recorded?.length) return selectRegimeProjection(recorded, paths, chart, current);
  if (
    !chart ||
    !paths?.paths ||
    !['primary_path_trend', 'chart_trend', 'trained_chart_trend'].includes(trend.method)
  )
    return trend;
  const lead = trend.targetStartsAt - decisionAt;
  const horizon = chart.roundHorizon;
  const primary = trend.method !== 'primary_path_trend';
  const path = primary
    ? paths.paths.find((item) => item.id === paths.primaryPathId)
    : horizon?.status === 'issued' && {
        points: [
          { elapsedMs: 0, price: anchor.price },
          { elapsedMs: horizon.horizonSeconds * 1000, price: horizon.expectedPrice },
        ],
      };
  const projectedOpen = samplePricePath(path, lead);
  const last = path?.points?.at(-1);
  if (!(projectedOpen > 0 && last?.price > 0) || last.price === projectedOpen) return trend;
  const alternate = {
    method: primary
      ? 'primary_path_trend'
      : horizon.mode === 'trained'
        ? 'trained_chart_trend'
        : 'chart_trend',
    side: last.price > projectedOpen ? 'UP' : 'DOWN',
    projectedOpen,
    projectedEndpoint: last.price,
    endpointElapsedMs: last.elapsedMs,
  };
  if (isPatternOpeningVersion(technical.modelVersion)) {
    alternate.pattern = getOpeningPattern(alternate, paths, chart, decisionAt);
    if (!alternate.pattern || (primary && trend.observedSupport?.accepted === false)) return trend;
  }
  return selectRegimeProjection([trend, alternate], paths, chart, current);
};
