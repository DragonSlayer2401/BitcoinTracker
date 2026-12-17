import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { assessNextRoundOpening } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { NO_OPENING_PATTERN } from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import { analyzeMarketRegime } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';

export const needsRoundReference = (record) =>
  ['round-opening-decision-v2', 'round-opening-decision-v3'].includes(
    record?.decision?.schemaVersion,
  ) && !record.decision.reference;

export const readOpeningPriceInputs = (observedAt, evidence, session) => {
  // Keep the collector's restored history between ticks. The chart freezes a
  // given millisecond, so a second packet at that time needs a separate view.
  const previous = session?.getObservedPrices();
  const chart =
    previous && previous.decisionAt < observedAt
      ? session
      : createLiveChartSession({ captureTrendPrices: true, sourceId: 'coinbase-btc-usd' });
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

  const waitForInput = async (attempt, observedAt, reason, retry) => {
    if (reason === NO_OPENING_PATTERN) attempt.finishedAt = observedAt;
    if (retry) attempt.lastReason = reason;
    if (!repository.recordOpeningWait) return null;
    // Save a change of reason once, even if the scheduler, ticker and candle
    // reader all see the same incomplete packet.
    const state = { reason, retry: Boolean(attempt.lastReason) };
    if (attempt.wait?.reason === reason && attempt.wait.retry === state.retry) return null;
    attempt.wait = state;
    try {
      const saved = await repository.recordOpeningWait({
        round: attempt.round,
        firstCheckedAt: attempt.firstCheckedAt,
        observedAt,
        ...(attempt.packet && { evidence: attempt.packet }),
        ...state,
      });
      if (saved?.technical) attempt.record = saved;
      if (saved?.rowsAffected === 0) {
        const existing = await repository.readOpeningRound?.(attempt.round, observedAt);
        if (existing?.technical) attempt.record = existing;
      }
      if (reason === NO_OPENING_PATTERN) attempt.finished = true;
    } catch (error) {
      if (attempt.wait === state) attempt.wait = null;
      throw error;
    }
    return attempt.record;
  };

  const predictNext = async (observedAt, readPrices, evidence, { poll = true } = {}) => {
    const current = getOpeningRound(observedAt);
    if (!current || current.expiresAt - observedAt > nextRoundLeadMs) return null;
    const round = getOpeningRound(current.expiresAt);
    if (upcoming?.round.key !== round.key)
      upcoming = { round, firstCheckedAt: observedAt, lastReason: null, record: null };
    const attempt = upcoming;
    if (attempt.record) return attempt.record;
    if (attempt.finished) return null;
    if (attempt.writing) return attempt.writing;
    if (attempt.finishedAt)
      return waitForInput(attempt, attempt.finishedAt, NO_OPENING_PATTERN, false);
    if (!attempt.technical) {
      if (poll && attempt.wait && observedAt > attempt.firstCheckedAt)
        attempt.lastReason = attempt.wait.reason;
      const prices = readPrices();
      const { observedPrices } = prices;
      const sample = prices.sample && {
        ...prices.sample,
        spotTrades: evidence?.marketData?.spotTrades,
      };
      const feeds = evidence?.marketData;
      const closeAt = round.startsAt - nextRoundLeadMs;
      const hasClose = sample?.issue?.anchor?.eventAt === closeAt;
      const marketPressure = hasClose
        ? (readPressure(observedAt) ?? evidence?.marketPressure)
        : null;
      const regime =
        hasClose &&
        analyzeMarketRegime({
          marketData: feeds,
          cutoff: observedAt,
          pressure: marketPressure,
          retainMinutes: true,
        });
      if (hasClose) sample.marketRegime = regime.current;
      attempt.packet = { ...evidence, sample, observedPrices, marketPressure };
      const outage = feeds?.candlesFailedAt >= closeAt && feeds.candlesFailedAt <= observedAt;
      // A ticker alone cannot supply a chart, including during a candle outage.
      const { technical, reason: chartReason } =
        sample?.issue?.decisionAt === observedAt && hasClose
          ? assessNextRoundOpening(round, sample, sample.structure, observedPrices)
          : {};
      if (!technical) {
        if (chartReason)
          return waitForInput(attempt, observedAt, chartReason, chartReason !== NO_OPENING_PATTERN);
        const reason = outage
          ? 'candle_feed_unavailable'
          : observedPrices?.snapshot?.bars?.[60]?.length
            ? 'stale_completed_candle'
            : 'missing_completed_candle';
        const retry =
          outage ||
          (feeds?.candlesAvailableAt >= closeAt && feeds.candlesAvailableAt <= observedAt) ||
          Boolean(attempt.lastReason);
        return waitForInput(attempt, observedAt, reason, retry);
      }
      if (technical?.series.sourceId === 'coinbase-btc-usd') {
        const available = (time) =>
          Number.isSafeInteger(time) && time > 0 && time <= observedAt ? time : null;
        attempt.technical = {
          ...technical,
          readiness: { firstCheckedAt: attempt.firstCheckedAt, lastReason: attempt.lastReason },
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
        ...(attempt.technical?.marketRegime && { regimeMinutes: regime.regimeMinutes }),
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
      if (record?.finalReason === NO_OPENING_PATTERN) {
        attempt.technical = null;
        attempt.comparisonEvidence = null;
        attempt.finished = true;
        return null;
      }
      if (record?.waitingReason) {
        attempt.technical = null;
        attempt.comparisonEvidence = null;
        return waitForInput(attempt, observedAt, record.waitingReason, true);
      }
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
    const receipt = await repository.readOpeningRound?.(round, observedAt);
    // A research-only checkpoint cannot satisfy the incumbent recording obligation.
    const stored = receipt?.contextual && !receipt.technical && !receipt.missedAt ? null : receipt;
    if (!stored && upcoming?.round.key === round.key && upcoming.technical)
      await waitForInput(upcoming, upcoming.technical.decisionAt, 'opening_deadline', true);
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
  const isFinished = (startsAt) =>
    upcoming?.round.startsAt === startsAt && Boolean(upcoming.record || upcoming.finished);
  const hasSnapshot = (startsAt) =>
    isFinished(startsAt) ||
    (upcoming?.round.startsAt === startsAt && Boolean(upcoming.technical || upcoming.finishedAt));
  return { predictNext, observe, hasSnapshot, isFinished };
};
