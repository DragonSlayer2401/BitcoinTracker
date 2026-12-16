import { readFreshCoinbaseTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';
import { hasCurrentClose } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { DOWN_CONTINUATION_VERSION, LEGACY_DOWN_CONTINUATION_VERSION } from './openingModel.config';

// Fixed before the diagnostic and prospective comparisons. The chart's horizon
// scale measures recent volatility in log-price units over the same 900 seconds.
const minimumHorizonFraction = 0.25;
const positive = (value) => Number.isFinite(value) && value > 0;

export const evaluateOpeningChartMove = (anchorPrice, chartHorizon, pathEvidence) => {
  const endpoint = chartHorizon?.expectedPrice;
  const chartScale = chartHorizon?.uncertainty?.horizonLogScale;
  let horizonLogScale = null;
  let scaleSource = null;
  if (positive(chartScale)) {
    horizonLogScale = chartScale;
    scaleSource = 'chart_horizon_log_scale';
  } else if (
    chartHorizon?.mode === 'trained' &&
    positive(pathEvidence?.scale) &&
    positive(pathEvidence.frameIntervalSeconds) &&
    positive(anchorPrice)
  ) {
    horizonLogScale =
      Math.log1p(pathEvidence.scale / anchorPrice) *
      Math.sqrt(900 / pathEvidence.frameIntervalSeconds);
    scaleSource = 'price_path_horizon_log_scale';
  }
  const absoluteLogMove =
    positive(anchorPrice) && positive(endpoint) ? Math.abs(Math.log(endpoint / anchorPrice)) : null;
  const cutoffLogMove = horizonLogScale === null ? null : minimumHorizonFraction * horizonLogScale;
  let reason = 'directional_endpoint';
  if (chartHorizon?.status !== 'issued' || absoluteLogMove === null)
    reason = 'unavailable_endpoint';
  else if (endpoint === anchorPrice) reason = 'flat_endpoint';
  else if (cutoffLogMove === null) reason = 'unavailable_volatility';
  else if (absoluteLogMove <= cutoffLogMove) reason = 'near_flat_endpoint';
  return {
    accepted: reason === 'directional_endpoint',
    reason,
    anchorPrice,
    endpoint: endpoint ?? null,
    absoluteLogMove,
    scaleSource,
    horizonLogScale,
    minimumHorizonFraction,
    cutoffLogMove,
  };
};

// Callers supply only consecutive, completed, same-feed minute closes that
// were already available. Keep the two observations used for the verdict.
export const evaluateMidpointApproach = (anchorPrice, midpoint, closes) => {
  const tail = closes
    .slice(-2)
    .map(({ close, endAt, availableAt }) => ({ close, endAt, availableAt }));
  const [previous, latest] = tail;
  let reason = 'insufficient_completed_closes';
  if (
    positive(midpoint) &&
    positive(anchorPrice) &&
    positive(previous?.close) &&
    positive(latest?.close)
  ) {
    const side = Math.sign(anchorPrice - midpoint);
    const previousDistance = Math.abs(previous.close - midpoint);
    const latestDistance = Math.abs(latest.close - midpoint);
    if (!side || !tail.every((bar) => Math.sign(bar.close - midpoint) === side))
      reason = 'crossed_midpoint';
    else if (latestDistance > previousDistance || Math.abs(anchorPrice - midpoint) > latestDistance)
      reason = 'moving_away';
    else if (latestDistance === previousDistance) reason = 'flat_closes';
    else reason = 'approaching_midpoint';
  }
  return {
    accepted: reason === 'approaching_midpoint',
    reason,
    midpoint,
    anchorPrice,
    closes: tail,
  };
};

export const isDownContinuationCall = (live) =>
  live.rule === 'primary_path_trend' && live.scenario === 'trend_down' && live.side === 'DOWN';

export const hasDownContinuationGap = (confirmation) =>
  ['insufficient_completed_closes', 'stale_completed_closes', 'stale_latest_price'].includes(
    confirmation?.reason,
  );

export const evaluateDownContinuation = (
  targeted,
  closes,
  latestPrice,
  decisionAt,
  version = DOWN_CONTINUATION_VERSION,
) => {
  const [first, second] = closes;
  // Replay v1 under its original chart grace period. A new comparison needs
  // the exact last completed minute, even at the start of the decision window.
  const legacy = version === LEGACY_DOWN_CONTINUATION_VERSION;
  const lastEndAt = closes.at(-1)?.endAt;
  const current = legacy
    ? hasCurrentClose(decisionAt, lastEndAt, 60_000)
    : lastEndAt === Math.floor(decisionAt / 60_000) * 60_000;
  let reason = 'selling_confirmed';
  if (!targeted) reason = 'not_down_continuation';
  else if (closes.length && !current) reason = 'stale_completed_closes';
  else if (!second || second.endAt - first.endAt !== 60_000)
    reason = 'insufficient_completed_closes';
  else if (
    !legacy &&
    latestPrice.construction === 'trade-history' &&
    !readFreshCoinbaseTrade(
      { ...latestPrice, time: latestPrice.eventAt },
      latestPrice.availableAt,
      decisionAt,
    )
  )
    reason = 'stale_latest_price';
  else if (second.close === first.close) reason = 'flat_closes';
  else if (second.close > first.close) reason = 'rising_closes';
  else if (latestPrice.price > second.close) reason = 'price_above_latest_close';
  const canEvaluate = targeted && (legacy || !hasDownContinuationGap({ reason }));
  return {
    accepted: canEvaluate ? reason === 'selling_confirmed' : null,
    reason,
    closes,
    latestPrice,
  };
};
