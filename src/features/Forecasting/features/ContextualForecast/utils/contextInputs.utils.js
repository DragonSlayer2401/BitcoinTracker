import {
  isCoinbaseMinuteSeries,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { getOpeningFeedsAtCutoff } from '../../RoundForecast/utils/openingPriceFeeds.utils';
import { readLatestRoundTrade } from '../../RoundForecast/utils/roundTradeTrend.utils';
import { getIndicatorSnapshot } from '../../TechnicalForecast/utils/structureHistory.utils';
import { prepareStructureFrames } from '../../TechnicalForecast/utils/marketStructure.utils';
import { analyzeMarketRegime } from '../../MarketRegime/utils/marketRegime.utils';
import { getPressureFeatures } from '../../ProbabilisticForecast/utils/pressureFeatures.utils';
import {
  getIndicatorFeatures,
  getReturnFeatures,
} from '../../ProbabilisticForecast/utils/indicatorFeatures.utils';
import {
  getRegimeFeatures,
  getStructureFeatures,
} from '../../ProbabilisticForecast/utils/structureFeatures.utils';
import { analyzeTechnicalContext } from './technical/technicalContext.utils';

const finite = Number.isFinite;
const minute = 60000;
const rawFeatures = (bars) => {
  const last = bars.at(-1);
  const changes = bars.slice(-16).map((bar) => Math.log(bar.close / bar.open));
  const volumes = bars.slice(-16, -1).map((bar) => bar.volume);
  const total = volumes.reduce((sum, v) => sum + v, 0);
  return {
    rawReturn: changes.at(-1),
    rawDrift: bars.length >= 15 ? Math.log(last.close / bars.at(-15).open) : null,
    rawVolatility:
      changes.length >= 15
        ? Math.sqrt(changes.reduce((sum, r) => sum + r * r, 0) / changes.length)
        : null,
    rawVolumeChange:
      total > 0 && volumes.every(finite) && finite(last.volume)
        ? (last.volume * volumes.length) / total - 1
        : null,
  };
};

const tapeAt = (tape, cutoff) => {
  if (
    !tape ||
    ![tape.completeSince, tape.confirmedThrough, tape.availableAt].every(Number.isSafeInteger) ||
    tape.confirmedThrough > tape.availableAt ||
    tape.availableAt > cutoff ||
    cutoff - tape.availableAt > 5000
  )
    return {};
  const frames = {};
  for (const seconds of [5, 15, 30]) {
    const bars = tape.frames?.[seconds] ?? [];
    const width = seconds * 1000;
    if (
      bars.length &&
      bars.every(
        (bar, i) =>
          bar.endAt === bar.startAt + width &&
          bar.startAt >= tape.completeSince &&
          bar.startAt % width === 0 &&
          bar.availableAt === tape.availableAt &&
          bar.endAt <= tape.confirmedThrough &&
          (i === 0 || bars[i - 1].endAt === bar.startAt) &&
          [bar.open, bar.close, bar.low, bar.high, bar.volume].every((x) => finite(x) && x > 0) &&
          bar.low <= Math.min(bar.open, bar.close) &&
          bar.high >= Math.max(bar.open, bar.close),
      ) &&
      cutoff - bars.at(-1).endAt < width + 10000
    )
      frames[seconds] = bars;
  }
  return { frames, trade: tape.trade };
};

export const readContextInputs = (packet, { monitor = false } = {}) => {
  const { round, decisionAt: cutoff, observedPrices, sample, marketData, marketPressure } = packet;
  const snapshot = observedPrices?.snapshot;
  const issue = sample?.issue;
  if (
    !issue ||
    issue.decisionAt !== cutoff ||
    observedPrices?.decisionAt !== cutoff ||
    snapshot?.decisionAt !== cutoff ||
    snapshot.provenance !== 'original-recording' ||
    issue.provenance !== snapshot.provenance ||
    !isCoinbaseMinuteSeries(issue.series) ||
    !isCoinbaseMinuteSeries(observedPrices.series) ||
    !marketData ||
    !matchesObservedPriceSeries(marketData, 'coinbase-btc-usd', 'native-minutes') ||
    !Array.isArray(snapshot.bars?.[60])
  )
    return null;
  const feeds = getOpeningFeedsAtCutoff(marketData, cutoff);
  const view = getIndicatorSnapshot(
    snapshot,
    feeds,
    packet.historyMinutes ?? 360,
    packet.previousMinutes,
  );
  const { frames } = prepareStructureFrames(view, issue.series, null);
  const minuteFrame = frames.find((item) => item.frame.intervalSeconds === 60);
  const bars = minuteFrame.bars;
  const last = bars.at(-1);
  if (
    bars.length < 2 ||
    last.endAt !== issue.anchor?.eventAt ||
    last.close !== issue.anchor.price ||
    !(last.endAt <= issue.anchor.availableAt && issue.anchor.availableAt <= cutoff)
  )
    return null;
  const tape = tapeAt(packet.tape, cutoff);
  const ticker = feeds.spotTicker;
  const validTicker =
    ticker?.availableAt == null ||
    (ticker.receivedAt <= ticker.availableAt && ticker.availableAt <= feeds.spotTickerAvailableAt);
  const trade = readLatestRoundTrade(
    {
      ...feeds,
      spotTicker: validTicker ? ticker : null,
      spotTrades: [...(feeds.spotTrades ?? []), tape.trade],
    },
    cutoff,
    Math.max(last.endAt, cutoff - 20000),
  );
  // A just-expired bucket can still be awaiting publication. In that case an
  // actual recent execution is required to describe the opening price.
  if (
    (!trade && cutoff - last.endAt >= minute) ||
    (cutoff < round.startsAt && last.endAt !== round.startsAt - minute)
  )
    return null;
  const anchor = trade
    ? { ...trade, construction: 'trade-history' }
    : {
        price: last.close,
        eventAt: last.endAt,
        availableAt: last.barAvailableAt,
        construction: 'native-minutes',
      };
  const barsBySeconds = Object.fromEntries(
    frames.map(({ frame, bars }) => [frame.intervalSeconds, bars]),
  );
  Object.assign(barsBySeconds, tape.frames);
  const pressure = marketPressure?.capturedAt <= cutoff ? marketPressure : null;
  const regime =
    packet.marketRegime?.endAt === last.endAt &&
    packet.marketRegime.price === last.close &&
    packet.marketRegime.availableAt >= last.endAt &&
    packet.marketRegime.availableAt <= cutoff
      ? packet.marketRegime
      : analyzeMarketRegime({ bars, cutoff, pressure, allowPreviousClose: true }).current;
  const features = {
    ...rawFeatures(bars),
    ...getReturnFeatures(bars),
    ...getPressureFeatures(pressure, cutoff),
    ...getIndicatorFeatures(minuteFrame, cutoff).features,
    timing_observationAge: (cutoff - anchor.eventAt) / 1000,
    timing_forecastLead: (round.startsAt - cutoff) / 1000,
    timing_publicationDelay: (last.barAvailableAt - last.endAt) / 1000,
    momentum_sinceClose: trade ? Math.log(trade.price / last.close) : null,
  };
  const structure = monitor
    ? { evidence: packet.evidence ?? {} }
    : getStructureFeatures({
        sample,
        technical: packet.technical,
        anchor,
        frame: minuteFrame.frame,
        features,
        horizonSeconds: (round.expiresAt - anchor.eventAt) / 1000,
      });
  Object.assign(features, structure.features, getRegimeFeatures(regime, features));
  for (const key of Object.keys(features)) if (!finite(features[key])) features[key] = null;
  const technical = analyzeTechnicalContext({
    barsBySeconds,
    price: anchor.price,
    cutoff,
    features,
    evidence: structure.evidence,
    marketPressure: pressure,
    regime,
    swings: minuteFrame.frame.swings,
  });
  const clocks = Object.fromEntries(
    Object.entries(barsBySeconds).map(([seconds, series]) => [
      seconds,
      series.length
        ? {
            endAt: series.at(-1).endAt,
            availableAt: series.at(-1).availableAt,
            count: series.length,
          }
        : null,
    ]),
  );
  return {
    anchor,
    technical,
    features,
    clocks,
    evidence: structure.evidence,
    regime: regime?.regime ?? null,
    volatility: regime?.volatility ?? null,
  };
};
