import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';

export const needsRoundReference = (record) =>
  record?.decision?.schemaVersion === 'round-opening-decision-v2' && !record.decision.reference;

export const readOpeningPriceInputs = (observedAt, evidence) => {
  const chart = createLiveChartSession({ captureTrendPrices: true, sourceId: 'coinbase-btc-usd' });
  const marketData = getOpeningFeedsAtCutoff(evidence.marketData, observedAt);
  const sample = chart({ ...evidence, marketData, now: observedAt });
  return { sample, observedPrices: chart.getObservedPrices() };
};

// Each observer retains its first usable candidate across write failures. The
// database arbitrates simultaneous workers and enforces the actual commit deadline.
export const createOpeningRoundObserver = (repository, readPressure = () => null) => {
  let upcoming = null;
  let lastView = null;
  let lastMarket = null;
  let checkedAt = 0;

  const predictNext = async (observedAt, readPrices, evidence) => {
    const current = getOpeningRound(observedAt);
    if (!current || current.expiresAt - observedAt > nextRoundLeadMs) return null;
    const round = getOpeningRound(current.expiresAt);
    if (upcoming?.round.key !== round.key)
      upcoming = { round, technical: null, record: null, writing: null };
    const attempt = upcoming;
    if (attempt.record) return attempt.record;
    if (attempt.writing) return attempt.writing;
    if (!attempt.technical) {
      const prices = readPrices();
      const { observedPrices } = prices;
      const sample = prices.sample && {
        ...prices.sample,
        spotTrades: evidence?.marketData?.spotTrades,
      };
      const technical = createNextRoundTechnical(round, sample, sample?.structure, observedPrices);
      if (technical?.series.sourceId === 'coinbase-btc-usd') {
        const available = (time) =>
          Number.isSafeInteger(time) && time > 0 && time <= observedAt ? time : null;
        const feeds = evidence?.marketData;
        const marketPressure = readPressure(observedAt) ?? evidence?.marketPressure;
        attempt.technical = {
          ...technical,
          ...(available(marketPressure?.capturedAt) && { marketPressure }),
          inputAvailability: {
            candlesAt: available(feeds?.candlesAvailableAt),
            spotTickerAt: available(feeds?.spotTickerAvailableAt),
            modelAt: available(evidence?.modelAvailableAt),
            spotStructureAt: available(feeds?.structureHistory?.['coinbase-btc-usd']?.availableAt),
          },
        };
      }
      // Retain the winning session's original snapshot, including its observation history.
      // The research comparisons run only after the immutable live call commits.
      attempt.comparisonEvidence = {
        ...evidence,
        sample,
        observedPrices,
        marketPressure: attempt.technical?.marketPressure ?? null,
      };
    }
    if (!attempt.technical) return null;
    const write = async () => {
      const existing = await repository.readOpeningRound?.(round, observedAt);
      if (existing?.technical) return existing;
      const record = await repository.observeOpeningRound({
        round,
        observedAt: attempt.technical.decisionAt,
        technical: attempt.technical,
        comparisonEvidence: attempt.comparisonEvidence,
      });
      if (!record?.technical)
        throw new Error('The next-round prediction did not issue before the open.');
      return record;
    };
    attempt.writing = write()
      .then((record) => (attempt.record = record))
      .finally(() => {
        attempt.writing = null;
      });
    return attempt.writing;
  };

  const observe = async ({ observedAt, markets = [], marketAvailableAt = null }) => {
    const round = getOpeningRound(observedAt);
    const market =
      markets.find(
        (item) =>
          isKalshiContract(item) &&
          item.startsAt === round.startsAt &&
          item.expiresAt === round.expiresAt &&
          ['open', 'active'].includes(item.status) &&
          item.receivedAt <= marketAvailableAt &&
          marketAvailableAt <= observedAt,
      ) ?? null;
    if (lastView?.round.key === round.key && lastMarket === market && observedAt >= checkedAt) {
      if (lastView.decision && !needsRoundReference(lastView)) return lastView;
      if (observedAt - checkedAt < 1000) return lastView;
    }
    const stored = await repository.readOpeningRound?.(round, observedAt);
    const view =
      stored &&
      (!market || !stored.technical || (lastMarket === market && !needsRoundReference(stored)))
        ? stored
        : await repository.observeOpeningRound({
            round,
            observedAt,
            market,
            marketAvailableAt,
            preRoundOnly: true,
          });
    if (observedAt >= checkedAt) {
      lastView = view;
      lastMarket = market;
      checkedAt = observedAt;
    }
    return view;
  };
  return { predictNext, observe };
};
