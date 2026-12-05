import { readFreshCoinbaseTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';
import { getOpeningRoundContract } from './roundOpeningContract.utils';
import { matchesOpeningReference } from './roundRecovery.utils';
import { readRoundTradePrices } from './roundTradeTrend.utils';
import {
  COINBASE_RECOVERY_HISTORY_HOURS,
  MINIMUM_RECOVERY_SAMPLES,
  COINBASE_CLOSE_RISK,
} from './recoveryHistory.config';
import { getCoinbaseVolatility } from './coinbaseRecoveryComparison.utils';
import { getAdverseFrequencyLowerBound } from './roundCallStatus.utils';

const minute = 60_000;
const hour = 60 * minute;

const latestTrade = ({ spotTicker, spotTickerAvailableAt, spotTrades, observedAt }) => {
  const ticker = readFreshCoinbaseTrade(spotTicker, spotTickerAvailableAt, observedAt);
  const trades = ticker ? [...(spotTrades ?? []), ticker] : spotTrades;
  return readRoundTradePrices(trades, observedAt, observedAt - 20_000).at(-1);
};

// Each historical terminal price is a completed Coinbase one-minute candle close.
// At an intraminute cutoff the historical entry price is unknown. Its whole
// candle bounds the possible return; warnings count only unambiguous losses.
const historicalCloses = (history, anchor, expiresAt, side, target) => {
  const origin = Math.floor(anchor.eventAt / minute) * minute;
  const minutes = (expiresAt - origin) / minute;
  const fraction = (anchor.eventAt - origin) / minute;
  const closes = [];
  const stats = {
    lookbackHours: 12,
    oldestWindowAt: null,
    newestWindowEndAt: null,
    adverseCount: 0,
    definiteLosses: 0,
    possibleWins: 0,
  };
  const volatility = history && getCoinbaseVolatility(history.candles, origin);
  if (!volatility) return { closes, ...stats, reason: 'insufficient_recent_coinbase_volatility' };
  const adverse = (price) => (side === 'UP' ? price < target : price >= target);
  const step = (5 + minutes) * minute;
  let start = origin - step;
  for (const hours of COINBASE_RECOVERY_HISTORY_HOURS) {
    stats.lookbackHours = Math.min(hours, history.maximumHours);
    for (; start - 5 * minute >= origin - stats.lookbackHours * hour; start -= step) {
      const priorVolatility = getCoinbaseVolatility(history.candles, start);
      if (!priorVolatility || priorVolatility < volatility / 2 || priorVolatility > volatility * 2)
        continue;
      const entry = history.candles.get(start);
      const end = start + minutes * minute;
      let last;
      for (let at = start; at < end; at += minute) {
        last = history.candles.get(at);
        if (!last) break;
      }
      if (!last) continue;
      const entryEstimate = entry.open + fraction * (entry.close - entry.open);
      const close = (anchor.price * last.close) / entryEstimate;
      const low = (anchor.price * last.close) / (fraction ? entry.high : entry.open);
      const high = (anchor.price * last.close) / (fraction ? entry.low : entry.open);
      closes.push(close);
      stats.adverseCount += Number(adverse(close));
      const definiteLoss = adverse(low) && adverse(high);
      stats.definiteLosses += Number(definiteLoss);
      stats.possibleWins += Number(!definiteLoss);
      stats.oldestWindowAt = start - 5 * minute;
      stats.newestWindowEndAt ??= end;
    }
    if (closes.length >= MINIMUM_RECOVERY_SAMPLES || hours >= history.maximumHours) break;
  }
  return {
    closes,
    ...stats,
    reason:
      closes.length >= MINIMUM_RECOVERY_SAMPLES ? null : 'insufficient_comparable_coinbase_windows',
  };
};

export const assessCoinbaseCloseRisk = (input) => {
  const { opening, market, marketAvailableAt, observedAt, spotHistory, outcome } = input;
  const side = opening?.decision?.side;
  const expiresAt = opening?.round?.expiresAt;
  const risk = {
    version: COINBASE_CLOSE_RISK,
    sourceId: 'coinbase-btc-usd',
    side,
    observedAt,
    remainingMs: Math.max(0, expiresAt - observedAt),
    status: 'unavailable',
    sampleCount: 0,
    adverseProbability: null,
    adverseProbabilityLowerBound: null,
  };
  if (outcome || observedAt < opening?.round?.startsAt || observedAt >= expiresAt)
    return { ...risk, reason: 'outside_original_round' };
  if (
    opening?.technical?.provenance !== 'original-recording' ||
    !['UP', 'DOWN'].includes(side) ||
    !getOpeningRoundContract(opening, observedAt) ||
    (market && !matchesOpeningReference(opening, market, marketAvailableAt, observedAt))
  )
    return { ...risk, reason: 'opening_reference_unverified_or_changed' };
  const target = opening.decision.reference.target;
  const anchor = latestTrade(input);
  if (!anchor) return { ...risk, target, reason: 'fresh_coinbase_trade_required' };
  const panel = historicalCloses(spotHistory, anchor, expiresAt, side, target);
  const { closes, reason, ...stats } = panel;
  Object.assign(risk, stats, {
    target,
    anchorAt: anchor.eventAt,
    anchorAvailableAt: anchor.availableAt,
    currentPrice: anchor.price,
    sampleCount: closes.length,
    distanceFromTarget: anchor.price - target,
  });
  if (reason) return { ...risk, reason };
  closes.sort((a, b) => a - b);
  const quantile = (fraction) => closes[Math.ceil(closes.length * fraction) - 1];
  return {
    ...risk,
    status: 'available',
    reason: 'comparable_coinbase_closes',
    projectedClose: { p10: quantile(0.1), p50: quantile(0.5), p90: quantile(0.9) },
    adverseProbability: stats.adverseCount / closes.length,
    adverseProbabilityLowerBound: getAdverseFrequencyLowerBound(
      stats.definiteLosses,
      closes.length,
    ),
  };
};
