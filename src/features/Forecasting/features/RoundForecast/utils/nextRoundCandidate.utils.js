import { getOpeningFeedsAtCutoff } from './openingPriceFeeds.utils';
import { createLiveChartSession } from '../../LiveEstimates/utils/liveChartForecast.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import { regimeCandleCount } from '../../TechnicalForecast/utils/structureRegimes.utils';
import { ZONE_DETECTION } from '../../TechnicalForecast/zoneDetection.config';
import {
  createResearchRoundTechnical,
  isNextRoundCutoff,
  projectedTrend,
  readObservedTrend,
} from './nextRoundTrend.utils';
import { openingRoundDurationMs } from './roundSchedule.utils';

const minute = 60_000;
const outlookSide = (outlook) => ({ bullish: 'UP', bearish: 'DOWN' })[outlook] ?? null;

// The bucket ending at the upcoming open is still forming. Start at the first
// of seven closed buckets and round the REST retention up to a whole minute.
export const getNextRoundLookbackMs = (round, observedAt) => {
  if (!isNextRoundCutoff(round, observedAt)) return null;
  const lastClose = round.startsAt - openingRoundDurationMs;
  const firstStart = lastClose - regimeCandleCount * openingRoundDurationMs;
  return Math.ceil((observedAt - firstStart) / minute) * minute;
};

export const selectNextRoundCandidate = ({
  outlook,
  longerTrend,
  shortTermDirection,
  observedFallback,
}) => {
  const side = outlookSide(outlook);
  if (side) return { side, rule: 'directional_round_outlook' };
  if (shortTermDirection && shortTermDirection === outlookSide(longerTrend))
    return { side: shortTermDirection, rule: 'trend_supported_path' };
  return observedFallback ? { side: observedFallback.side, rule: observedFallback.method } : null;
};

const readCandidateTrend = (issue, round, paths, horizon, observations) => {
  const latestClose = round.startsAt - openingRoundDurationMs;
  const frame = issue.timeframes.find(
    (entry) =>
      entry.intervalSeconds * 1000 === openingRoundDurationMs &&
      entry.endAt === latestClose &&
      entry.availableAt >= latestClose &&
      entry.availableAt <= issue.decisionAt,
  );
  const usableCandleCount = frame?.consecutiveBars ?? 0;
  const longerTrend =
    usableCandleCount >= regimeCandleCount ? (frame.regime ?? 'uncertain') : 'uncertain';
  const outlook = horizon?.status === 'issued' ? horizon.outlook : 'uncertain';
  const primary = paths.paths.find((path) => path.id === paths.primaryPathId);
  const path =
    primary &&
    projectedTrend('primary_path_trend', primary.points, round.startsAt - issue.decisionAt);
  const shortTermDirection = path?.side ?? null;
  const observedFallback = readObservedTrend(observations);
  const { side, rule } = selectNextRoundCandidate({
    outlook,
    longerTrend,
    shortTermDirection,
    observedFallback,
  });
  return {
    side,
    method: rule,
    outlook,
    longerTrend,
    usableCandleCount,
    shortTermDirection,
    lastCandleEndAt: frame?.endAt ?? null,
    candlesAvailableAt: frame?.availableAt ?? null,
    observedFallback: { side: observedFallback.side, rule: observedFallback.method },
  };
};

// Both rules read one chart issue, one set of observations and one structure
// snapshot. The production prediction and its original one-hour inputs are separate.
export const createNextRoundComparison = (round, observedAt, evidence) => {
  const lookbackMs = getNextRoundLookbackMs(round, observedAt);
  if (!lookbackMs || !evidence?.marketData) return null;
  const marketData = getOpeningFeedsAtCutoff(evidence.marketData, observedAt);
  const chart = createLiveChartSession({
    lookbackMs,
    captureTrendPrices: true,
    sourceId: 'coinbase-btc-usd',
  });
  const sample = {
    ...chart({ ...evidence, marketData, now: observedAt }),
    spotTrades: marketData.spotTrades,
  };
  const prices = chart.getObservedPrices();
  const incumbent = createResearchRoundTechnical(round, sample, sample.structure, prices);
  if (!incumbent) return null;
  const candidate = createResearchRoundTechnical(
    round,
    sample,
    sample.structure,
    prices,
    readCandidateTrend,
  );
  const { trend } = candidate;
  return freezeEvidence({
    schemaVersion: 'next-round-comparison-v1',
    roundKey: round.key,
    decisionAt: observedAt,
    zoneDominancePoints: ZONE_DETECTION.dominancePoints,
    incumbent: {
      side: incumbent.trend.side,
      rule: incumbent.trend.method,
      sourceId: incumbent.series.sourceId,
    },
    candidate: {
      side: trend.side,
      rule: trend.method,
      decisionAt: observedAt,
      sourceId: candidate.series.sourceId,
      lookbackMs,
      outlook: trend.outlook,
      longerTrend: trend.longerTrend,
      usableCandleCount: trend.usableCandleCount,
      lastCandleEndAt: trend.lastCandleEndAt,
      candlesAvailableAt: trend.candlesAvailableAt,
      shortTermDirection: trend.shortTermDirection,
      primaryPathId: candidate.pricePaths.primaryPathId,
      observedFallback: trend.observedFallback,
    },
  });
};
