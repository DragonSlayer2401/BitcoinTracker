import {
  isCoinbaseMinuteSeries,
  matchesMarketIdentity,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { readFreshCoinbaseTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';
import { readLatestRoundTrade } from '../../RoundForecast/utils/roundTradeTrend.utils';
import { getOpeningFeedsAtCutoff } from '../../RoundForecast/utils/openingPriceFeeds.utils';
import { isNextRoundCutoff } from '../../RoundForecast/utils/nextRoundTrend.utils';
import { INDICATOR_HISTORY_MINUTES } from '../../TechnicalForecast/utils/indicatorHistory.config';
import { getIndicatorSnapshot } from '../../TechnicalForecast/utils/structureHistory.utils';
import { prepareStructureFrames } from '../../TechnicalForecast/utils/marketStructure.utils';
import { getIndicatorFeatures, getReturnFeatures } from './indicatorFeatures.utils';
import { getRegimeFeatures, getStructureFeatures } from './structureFeatures.utils';
import { getPressureFeatures } from './pressureFeatures.utils';
import { forecastTiming } from './forecastTiming.utils';

const unavailable = (reason) => ({ reason, features: {}, evidence: {}, anchor: null });

// A heartbeat confirms that a trade was the last one seen by the reference
// second. Its trade clock can precede that second and must remain distinct.
const getProxyTrades = (rows, cutoff, endAt) => {
  const slots = new Map();
  for (const row of rows ?? []) {
    if (
      !matchesMarketIdentity(row, 'coinbase-btc-usd') ||
      ![row.tradeAt, row.eventAt, row.receivedAt, row.availableAt].every(Number.isSafeInteger) ||
      row.eventAt <= endAt ||
      row.eventAt % 1000 ||
      row.tradeAt > row.eventAt ||
      row.eventAt - row.tradeAt > 5000 ||
      row.availableAt < row.eventAt ||
      !readFreshCoinbaseTrade({ ...row, time: row.tradeAt }, row.availableAt, cutoff)
    )
      continue;
    const prior = slots.get(row.eventAt);
    if (prior === null || (prior && (prior.price !== row.price || prior.time !== row.tradeAt))) {
      slots.set(row.eventAt, null);
    } else
      slots.set(row.eventAt, {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        price: row.price,
        time: row.tradeAt,
        receivedAt: row.receivedAt,
        availableAt: row.availableAt,
      });
  }
  return [...slots.values()].filter(Boolean);
};

const getAnchor = (feeds, cutoff, candle) => {
  const { spotTicker, spotTickerAvailableAt } = feeds;
  const tickerValid =
    spotTicker?.availableAt == null ||
    (spotTicker.receivedAt <= spotTicker.availableAt &&
      spotTicker.availableAt <= spotTickerAvailableAt);
  const trade = readLatestRoundTrade(
    tickerValid ? feeds : { spotTrades: feeds.spotTrades },
    cutoff,
    candle.endAt,
  );
  if (trade && readFreshCoinbaseTrade({ ...trade, time: trade.eventAt }, trade.availableAt, cutoff))
    return { ...trade, construction: 'trade-history' };
  return {
    eventAt: candle.endAt,
    availableAt: candle.barAvailableAt,
    price: candle.close,
    construction: 'native-minutes',
  };
};

// Consume exactly the observer's packet, including the V2 chart evidence
// when it had no qualifying pattern. No contract outcome enters this boundary.
export const extractForecastFeatures = ({
  round,
  decisionAt,
  marketData = {},
  marketPressure,
  sample,
  observedPrices,
  openingSamples,
  marketRegime,
  technical,
  historyMinutes = INDICATOR_HISTORY_MINUTES,
}) => {
  if (!isNextRoundCutoff(round, decisionAt)) return unavailable('invalid_decision_cutoff');
  const issue = sample?.issue;
  const snapshot = observedPrices?.snapshot;
  if (!snapshot || !issue?.anchor || !snapshot.bars?.[60]?.length)
    return unavailable('missing_completed_candle');
  if (
    issue.decisionAt !== decisionAt ||
    snapshot.decisionAt !== decisionAt ||
    observedPrices.decisionAt !== decisionAt ||
    !matchesObservedPriceSeries(marketData, 'coinbase-btc-usd', 'native-minutes') ||
    !isCoinbaseMinuteSeries(issue.series) ||
    !isCoinbaseMinuteSeries(observedPrices.series) ||
    issue.provenance !== 'original-recording' ||
    snapshot.provenance !== issue.provenance ||
    !forecastTiming(round, decisionAt, issue.anchor)
  )
    return unavailable('invalid_price_receipt');
  const feeds = getOpeningFeedsAtCutoff(marketData, decisionAt);
  const context = getIndicatorSnapshot(snapshot, feeds, historyMinutes);
  const { frames } = prepareStructureFrames(context, issue.series, null);
  const minute = frames.find((item) => item.frame.intervalSeconds === 60);
  const candle = minute.bars.at(-1);
  if (!candle || candle.endAt !== round.startsAt - 60_000)
    return unavailable('stale_completed_candle');
  if (candle.endAt !== issue.anchor.eventAt || candle.close !== issue.anchor.price)
    return unavailable('inconsistent_price_receipt');
  if (minute.bars.length < 2) return unavailable('insufficient_completed_candles');
  const proxy = getProxyTrades(openingSamples?.coinbase, decisionAt, candle.endAt);
  const anchor = getAnchor(
    { ...feeds, spotTrades: [...(feeds.spotTrades ?? []), ...proxy] },
    decisionAt,
    candle,
  );
  const timing = forecastTiming(round, decisionAt, anchor);
  const state =
    marketRegime?.endAt === candle.endAt &&
    marketRegime.price === candle.close &&
    marketRegime.availableAt >= candle.endAt &&
    marketRegime.availableAt <= decisionAt
      ? marketRegime
      : null;
  const one = getIndicatorFeatures(minute, decisionAt);
  const five = getIndicatorFeatures(
    frames.find((item) => item.frame.intervalSeconds === 300),
    decisionAt,
  );
  const features = {
    ...one.features,
    ...five.features,
    ...getReturnFeatures(minute.bars),
    ...getPressureFeatures(marketPressure, decisionAt),
    timing_observationAge: timing.observationAgeMs / 1000,
    timing_publicationDelay: (candle.barAvailableAt - candle.endAt) / 1000,
    timing_forecastLead: timing.leadMs / 1000,
    timing_observationHorizon: timing.observationHorizonMs / 1000,
    timing_candleCount: minute.bars.length,
    timing_proxySamples: proxy.length,
    momentum_sinceClose:
      anchor.construction === 'trade-history' ? Math.log(anchor.price / candle.close) : null,
  };
  const structure = getStructureFeatures({
    sample,
    technical,
    anchor,
    frame: minute.frame,
    features,
    horizonSeconds: timing.observationHorizonMs / 1000,
  });
  Object.assign(
    features,
    structure.features,
    getRegimeFeatures(state, { ...features, ...structure.features }),
  );
  for (const key of Object.keys(features))
    if (!Number.isFinite(features[key])) features[key] = null;
  return {
    decisionAt,
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    anchor,
    reason: null,
    features,
    evidence: {
      ...structure.evidence,
      anchor,
      regime: state?.regime ?? null,
      volatility: state?.volatility ?? null,
      crisis: state?.crisis ?? null,
      sudden: state?.sudden ?? null,
      indicators: { 60: one.evidence, 300: five.evidence },
    },
  };
};
