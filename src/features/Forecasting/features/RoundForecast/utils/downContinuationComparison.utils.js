import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { matchesOpeningGuardIncumbent } from './nextRoundTrend.utils';
import { DOWN_CONTINUATION_VERSION, LEGACY_DOWN_CONTINUATION_VERSION } from './openingModel.config';
import {
  evaluateDownContinuation,
  hasDownContinuationGap,
  isDownContinuationCall,
} from './openingSignalEvidence.utils';

const isPositivePrice = (value) => Number.isFinite(value) && value > 0;

const availableByCutoff = (eventAt, availableAt, cutoff) =>
  isMarketTime(eventAt) &&
  isMarketTime(availableAt) &&
  eventAt <= availableAt &&
  availableAt <= cutoff;

const matchesAnchor = (call, technical) =>
  call.construction === technical.series.construction &&
  call.anchor?.price === technical.anchor.price &&
  call.anchor.eventAt === technical.anchor.eventAt &&
  call.anchor.availableAt === technical.anchor.availableAt;

const matchesLatestPrice = (latestPrice, lastCandle, technical) => {
  if (!isPositivePrice(latestPrice?.price)) return false;
  if (
    technical.series.construction === 'native-minutes' &&
    lastCandle?.endAt === technical.anchor.eventAt &&
    lastCandle.close !== technical.anchor.price
  )
    return false;
  const { price, eventAt, availableAt, receivedAt, construction } = latestPrice;
  if (!availableByCutoff(eventAt, availableAt, technical.decisionAt)) return false;
  if (construction === 'trade-history')
    return (
      eventAt >= Math.max(technical.anchor.eventAt, lastCandle?.endAt ?? 0) &&
      availableByCutoff(eventAt, receivedAt, availableAt)
    );
  if (construction !== 'native-minutes') return false;
  if (lastCandle?.endAt > technical.anchor.eventAt)
    return (
      eventAt === lastCandle.endAt &&
      price === lastCandle.close &&
      availableAt === lastCandle.availableAt
    );
  return (
    technical.series.construction === 'native-minutes' &&
    eventAt === technical.anchor.eventAt &&
    price === technical.anchor.price &&
    availableAt === technical.anchor.availableAt
  );
};

// A failed check can still select DOWN. Verify the direction from the saved
// fallback observations instead of inferring that a failed check swaps sides.
const matchesFallback = (candidate, technical) => {
  const { rule, side, anchor, comparison } = candidate;
  const cutoff = technical.decisionAt;
  if (
    (!matchesAnchor(candidate, technical) &&
      !(candidate.preferredTie && candidate.construction === 'trade-history')) ||
    !isPositivePrice(anchor?.price) ||
    !availableByCutoff(anchor.eventAt, anchor.availableAt, cutoff)
  )
    return false;
  const matchesDirection = (start, end) =>
    isPositivePrice(start) &&
    isPositivePrice(end) &&
    start !== end &&
    side === (end > start ? 'UP' : 'DOWN');
  if (rule === 'chart_trend' || rule === 'trained_chart_trend')
    return (
      candidate.projectedEndpoint === technical.chart?.roundHorizon?.expectedPrice &&
      matchesDirection(candidate.projectedOpen, candidate.projectedEndpoint)
    );
  if (rule === 'single_observation_tie_up' || rule === 'flat_price_tie_up') return side === 'UP';
  if (
    !availableByCutoff(comparison?.eventAt, comparison?.availableAt, cutoff) ||
    comparison.eventAt > anchor.eventAt
  )
    return false;
  if (rule === 'observed_candle_body') return matchesDirection(comparison.open, comparison.close);
  return (
    (rule === 'observed_price_trend' || rule === 'recent_price_change') &&
    matchesDirection(comparison.price, anchor.price)
  );
};

// Recheck the stored verdict from its own cutoff receipts. An older guard row
// can still belong to the other experiments without supplying this comparison.
export const isDownContinuationComparison = (comparison, technical) => {
  const candidate = comparison?.downContinuation;
  const live = comparison?.live;
  if (
    !candidate ||
    !live ||
    !matchesOpeningGuardIncumbent(comparison, technical) ||
    !technical.modelVersion ||
    live.modelVersion !== technical.modelVersion ||
    !matchesAnchor(live, technical) ||
    live.side !== technical.trend.side ||
    live.rule !== technical.trend.method ||
    live.primaryPathId !== technical.pricePaths.primaryPathId ||
    live.scenario !== technical.thesis?.scenario ||
    live.sourceId !== 'coinbase-btc-usd' ||
    candidate.liveModelVersion !== live.modelVersion ||
    ![DOWN_CONTINUATION_VERSION, LEGACY_DOWN_CONTINUATION_VERSION].includes(
      candidate.modelVersion,
    ) ||
    candidate.sourceId !== live.sourceId
  )
    return false;
  const cutoff = technical.decisionAt;
  const { accepted, reason, closes, latestPrice } = candidate.confirmation ?? {};
  if (
    !Array.isArray(closes) ||
    closes.length > 2 ||
    !closes.every(
      (bar) =>
        isPositivePrice(bar?.close) &&
        bar.endAt % 60_000 === 0 &&
        availableByCutoff(bar.endAt, bar.availableAt, cutoff),
    ) ||
    (closes.length === 2 && closes[1].endAt - closes[0].endAt !== 60_000) ||
    !matchesLatestPrice(latestPrice, closes.at(-1), technical)
  )
    return false;
  const expected = evaluateDownContinuation(
    isDownContinuationCall(live),
    closes,
    latestPrice,
    cutoff,
    candidate.modelVersion,
  );
  if (accepted !== expected.accepted || reason !== expected.reason) return false;
  if (candidate.modelVersion === DOWN_CONTINUATION_VERSION && hasDownContinuationGap(expected))
    return candidate.side === null && candidate.rule === null;
  return accepted === false
    ? matchesFallback(candidate, technical)
    : candidate.side === live.side &&
        candidate.rule === live.rule &&
        matchesAnchor(candidate, technical);
};
