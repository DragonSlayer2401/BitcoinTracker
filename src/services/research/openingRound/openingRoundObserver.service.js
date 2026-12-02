import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';

export const needsRoundReference = (record) =>
  record?.decision?.schemaVersion === 'round-opening-decision-v2' && !record.decision.reference;

export const forecastNextFromFeeds = (round, observedAt, evidence) => {
  const chart = createLiveChartSession({ captureTrendPrices: true });
  const sample = chart({ now: observedAt, ...evidence });
  const prices = chart.getObservedPrices();
  const structure = createTechnicalStructureTracker().observe(
    prices,
    evidence.marketData.structureHistory,
  );
  return createNextRoundTechnical(round, sample, structure, prices);
};

// Each observer retains its first usable candidate across write failures. The
// database arbitrates simultaneous workers and enforces the actual commit deadline.
export const createOpeningRoundObserver = (repository) => {
  let upcoming = null;
  let lastView = null;
  let lastMarket = null;
  let checkedAt = 0;

  const predictNext = async (observedAt, buildTechnical) => {
    const current = getOpeningRound(observedAt);
    if (!current || current.expiresAt - observedAt > nextRoundLeadMs) return null;
    const round = getOpeningRound(current.expiresAt);
    if (upcoming?.round.key !== round.key)
      upcoming = { round, technical: null, record: null, writing: null };
    const attempt = upcoming;
    if (attempt.record) return attempt.record;
    if (attempt.writing) return attempt.writing;
    attempt.technical ??= buildTechnical(round);
    if (!attempt.technical) return null;
    const write = async () => {
      const existing = await repository.readOpeningRound?.(round, observedAt);
      if (existing?.technical) return existing;
      const record = await repository.observeOpeningRound({
        round,
        observedAt: attempt.technical.decisionAt,
        technical: attempt.technical,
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
