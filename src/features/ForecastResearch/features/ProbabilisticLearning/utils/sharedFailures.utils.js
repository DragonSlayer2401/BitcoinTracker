import { MARKET_REGIME_DEFAULTS } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.config';
import { analyzeMarketRegime } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';
import { getPressureFeatures } from '@/features/Forecasting/features/ProbabilisticForecast/utils/pressureFeatures.utils';
import { reconstructChart } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import { nextRoundLeadMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { isKnownBoundary } from '@/features/Forecasting/features/TechnicalForecast/utils/boundaryCloseEvents.utils';
import { zoneDistance } from '@/features/Forecasting/features/TechnicalForecast/utils/zonePrediction.utils';
import { hasSide } from './predictionAgreement.utils';

const { structurePeriod, changePeriod, levelToleranceAtr } = MARKET_REGIME_DEFAULTS;
const definitions = {
  exhaustion: 'The path frame flagged exhaustion of a prior directional leg.',
  slowingEma: 'The five-minute EMA9 slope follows the call but its acceleration opposes it.',
  failedBreak:
    'A selected path zone recorded a failed breakout or breakdown. Both zones must report reactions or explicit nulls.',
  rangeReentry: `A minute closed outside the previous ${structurePeriod}-minute high/low during the last ${changePeriod} completed minutes and the last close was back inside.`,
  possibleReversal: 'The path frame flagged a possible reversal before issuance.',
  nearSupport: `The anchor was within ${levelToleranceAtr} ATR of the selected support zone.`,
  nearResistance: `The anchor was within ${levelToleranceAtr} ATR of the selected resistance zone.`,
  opposingParent:
    'The directional parent timeframe pointed against the call. Neutral and uncertain parents are excluded.',
  expansion:
    'The path frame flagged a true range expansion between its prior and recent three-bar legs.',
  regimeConflict:
    'The path classifier found opposing structural or close-path signals. The true regime is unknown.',
  pendingRegime: 'The recorded market regime had a pending change at the cutoff.',
  followingMove: 'The call followed the net move of the last three path-frame bars.',
  continuation:
    'The selected V2 projection was a trend path or a trend-continuation chart hypothesis.',
  opposingSpot: 'The latest eligible Coinbase 15-second trade imbalance opposed the call.',
  opposingFutures: 'The eligible Bybit 60-second trade imbalance opposed the call.',
};

const byCutoff = (at, cutoff) => Number.isSafeInteger(at) && at > 0 && at <= cutoff;
const missing = Object.fromEntries(Object.keys(definitions).map((name) => [name, null]));

// Retain only a contiguous, undisputed minute history from this opening.
// Freeze the high and low before looking at any of the five test closes.
const rangeReentry = (bars, cutoff) => {
  if (!Array.isArray(bars)) return null;
  const { regimeMinutes } = analyzeMarketRegime({
    bars: bars.filter(
      (bar) => bar?.revisionCutoff === cutoff && bar.state === 'complete' && !bar.reason,
    ),
    cutoff,
    retainMinutes: true,
  });
  const count = structurePeriod + changePeriod;
  if (!regimeMinutes || regimeMinutes.length < count) return null;
  const prior = regimeMinutes.slice(-count, -changePeriod);
  const floor = Math.min(...prior.map(([, , , , low]) => low));
  const ceiling = Math.max(...prior.map(([, , , high]) => high));
  const outside = ([, , , , , close]) => close < floor || close > ceiling;
  return !outside(regimeMinutes.at(-1)) && regimeMinutes.slice(-changePeriod).some(outside);
};

const usesContinuation = ({ trend, thesis, chart }) => {
  if (trend.method === 'primary_path_trend' && thesis?.scenario)
    return ['trend_up', 'trend_down'].includes(thesis.scenario);
  if (trend.method === 'chart_trend' && chart?.roundHorizon?.hypothesis)
    return chart.roundHorizon.hypothesis === 'trend-continuation';
  return null;
};

// Callers supply digest-checked original technical packets. The outcome, target,
// recovery observations and post-opening path are deliberately outside this interface.
export const readSharedSignals = ({
  technical,
  decisionAt,
  startsAt,
  v2Direction,
  direction,
  bars,
}) => {
  const anchor = technical?.anchor;
  if (
    !hasSide(direction) ||
    direction !== v2Direction ||
    !Number.isSafeInteger(startsAt) ||
    !byCutoff(decisionAt, startsAt - 1) ||
    decisionAt < startsAt - nextRoundLeadMs ||
    technical?.decisionAt !== decisionAt ||
    technical.trend?.side !== direction ||
    technical.trend.targetStartsAt !== startsAt ||
    !byCutoff(anchor?.availableAt, decisionAt) ||
    !byCutoff(anchor.eventAt, anchor.availableAt) ||
    !Number.isFinite(anchor.price) ||
    anchor.price <= 0
  )
    return { ...missing };
  const sign = direction === 'UP' ? 1 : -1;
  const opposes = (value) => (Number.isFinite(value) ? sign * value < 0 : null);
  const chart = reconstructChart(technical, decisionAt);
  const pressure = getPressureFeatures(technical.marketPressure, decisionAt);
  const state = technical.marketRegime;
  const paths = technical.pricePaths;
  const frame = paths?.decisionAt === decisionAt ? paths.evidence : null;
  const current =
    byCutoff(frame?.frameAvailableAt, decisionAt) &&
    byCutoff(frame.frameEndAt, frame.frameAvailableAt)
      ? frame
      : null;
  const has = (name) => current?.descriptors?.includes(name) ?? null;
  const zone = (role) =>
    current?.boundaries?.find(
      (item) => item.kind === 'zone' && item.role === role && isKnownBoundary(item, decisionAt),
    );
  const support = zone('support');
  const resistance = zone('resistance');
  const near = (item) =>
    Number.isFinite(item?.atr) && item.atr > 0
      ? zoneDistance(item, anchor.price) <= levelToleranceAtr * item.atr
      : null;
  const reactions = [support?.reaction, resistance?.reaction];
  return {
    exhaustion: has('exhaustion'),
    slowingEma: chart
      ? sign * chart.chart_ema9Change > 0 && opposes(chart.chart_ema9Acceleration)
      : null,
    failedBreak: reactions.includes(undefined)
      ? null
      : reactions.some((reaction) => ['failed-breakout', 'failed-breakdown'].includes(reaction)),
    rangeReentry: rangeReentry(bars, decisionAt),
    possibleReversal: has('possible-reversal'),
    nearSupport: near(support),
    nearResistance: near(resistance),
    opposingParent: ['bullish', 'bearish'].includes(current?.parentRegime)
      ? current.parentRegime !== (sign > 0 ? 'bullish' : 'bearish')
      : null,
    expansion: has('expansion'),
    regimeConflict: has('conflicting'),
    pendingRegime:
      state?.endAt === anchor.eventAt &&
      state.price === anchor.price &&
      byCutoff(state.availableAt, decisionAt) &&
      state.availableAt >= state.endAt &&
      state.pending !== undefined
        ? state.pending !== null
        : null,
    followingMove: Number.isFinite(current?.recentMove) ? sign * current.recentMove > 0 : null,
    continuation:
      technical.trend.method === 'primary_path_trend' && !current
        ? null
        : usesContinuation(technical),
    opposingSpot: opposes(pressure.pressure_spot),
    opposingFutures: opposes(pressure.pressure_futures),
  };
};

const summarize = (rows, name) => {
  const observed = rows.filter((row) => typeof row[name] === 'boolean').length;
  const count = rows.filter((row) => row[name] === true).length;
  return {
    count,
    observed,
    missing: rows.length - observed,
    rate: observed ? count / observed : null,
  };
};

// Compare prevalence within each outcome group. Never pool different cohorts
// or turn a missing diagnostic into evidence that a warning was absent.
export const compareSharedFailures = (rows) => {
  const misses = [];
  const wins = [];
  for (const row of rows) {
    if (!hasSide(row.direction) || row.direction !== row.v2Direction || !hasSide(row.outcome))
      continue;
    const signals = readSharedSignals(row);
    (row.outcome === row.direction ? wins : misses).push(signals);
  }
  const signals = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const bothIncorrect = summarize(misses, name);
    const bothCorrect = summarize(wins, name);
    const rateDifference =
      bothIncorrect.observed && bothCorrect.observed ? bothIncorrect.rate - bothCorrect.rate : null;
    signals[name] = { definition, bothIncorrect, bothCorrect, rateDifference };
  }
  return { bothIncorrect: misses.length, bothCorrect: wins.length, signals };
};
