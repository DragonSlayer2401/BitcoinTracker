import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { readRoundPressure, readRoundContextTape } from '@/services/coinbase/roundPressure.service';
import { readContextInputs } from '@/features/Forecasting/features/ContextualForecast/utils/contextInputs.utils';
import { analyzeMarketRegime } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';
import {
  assessRoundThesis,
  withPreviousRoundThesis,
} from '@/features/Forecasting/features/RoundForecast/utils/roundThesis.utils';
import { matchesOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundRecovery.utils';
import {
  assessLivePricePaths,
  createLiveChartSession,
} from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { createRecoveryCandleIndex } from '@/features/Forecasting/features/RoundForecast/utils/coinbaseRecoveryComparison.utils';
import {
  COINBASE_RECOVERY_HISTORY_HOURS,
  MINIMUM_RECOVERY_SAMPLES,
} from '@/features/Forecasting/features/RoundForecast/utils/recoveryHistory.config';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  readCoinbaseRecoveryHistory,
  refreshCoinbaseRecoveryHistory,
} from '@/services/coinbase/coinbaseRecoveryHistory.service';

export const coinbaseMonitorArchive = {
  read: readCoinbaseRecoveryHistory,
  refresh: refreshCoinbaseRecoveryHistory,
};

const createHistoryReader = (archive, tiers) => {
  let requestedHours = 12;
  let needsMore = false;
  const pending = new Map();
  const refresh = (hours, schedule) => {
    if (!archive) return null;
    if (pending.has(hours)) return pending.get(hours);
    const job = archive
      .refresh(hours)
      .catch(() => {})
      .finally(() => pending.delete(hours));
    pending.set(hours, job);
    schedule?.(() => job);
    return job;
  };
  const reset = () => {
    requestedHours = 12;
    needsMore = false;
  };
  const adapt = (sampleCount, history, insufficient, schedule) => {
    if (!history) {
      reset();
      return;
    }
    needsMore = insufficient;
    if (!insufficient && sampleCount >= MINIMUM_RECOVERY_SAMPLES)
      requestedHours = history.lookbackHours;
    // Fully checked hours can all be unpublished. Older windows may still
    // qualify; access denial, retries and rate limits remain source-owned.
    else if (insufficient && history.completedHours >= requestedHours) {
      const next = tiers[tiers.indexOf(requestedHours) + 1];
      if (next) {
        requestedHours = next;
        refresh(next, schedule);
      }
    }
  };
  const read = (at) => {
    const requested = archive?.read(at, requestedHours);
    const maximum = tiers.at(-1);
    if (!requested?.pages || requestedHours === maximum) return requested;
    // Synchronous cache lookup only. Preserve actual retrieval progress while
    // permitting a cold visitor to compare older, already available hours now.
    const cached = archive.read(at, maximum);
    const hour = 3_600_000;
    const end = Math.floor(at / hour) * hour;
    const depth = cached.pages.reduce(
      (oldest, page) => Math.max(oldest, (end - page.startsAt) / hour),
      requestedHours,
    );
    if (depth <= requestedHours) return requested;
    return {
      ...requested,
      pages: cached.pages,
      comparisonHours: tiers.find((hours) => hours >= depth) ?? maximum,
    };
  };
  return {
    reset,
    adapt,
    prepare: (schedule) => refresh(needsMore ? requestedHours : 12, schedule),
    read,
  };
};

export const createRoundMonitor = ({
  repository,
  loadMarket = null,
  now = Date.now,
  observeStructure,
  recoveryArchive = null,
}) => {
  let lastSettlementCheck = null;
  let beforeStart = null;
  let settlementJob = null;
  const chart = createLiveChartSession({ sourceId: 'coinbase-btc-usd', observeStructure });
  const candleIndex = createRecoveryCandleIndex();
  const historyReader = createHistoryReader(recoveryArchive, COINBASE_RECOVERY_HISTORY_HOURS);
  let activeRoundKey = null;
  let firstRequestHour = null;

  const prepareHistory = (schedule) => {
    if (!recoveryArchive) return null;
    const at = now();
    const key = getOpeningRound(at)?.key;
    if (activeRoundKey !== key) {
      activeRoundKey = key;
      historyReader.reset();
    }
    const job = historyReader.prepare(schedule);
    const hour = Math.floor(at / 3_600_000);
    if (firstRequestHour === hour) return null;
    firstRequestHour = hour;
    const history = historyReader.read(at);
    return history?.availableHours > 0 || history?.pages?.length ? null : job;
  };

  const record = async ({
    opening,
    observedAt,
    market,
    marketAvailableAt,
    sample = null,
    structure = null,
    observedPrices = null,
    marketData = null,
    spotHistory = null,
    spotTicker = null,
    spotTickerAvailableAt = null,
    spotTrades = null,
    schedule,
    outcome = null,
  }) => {
    if (opening?.technical && observedAt < opening.technicalIssuedAt) return null;
    const round = opening?.round ?? getOpeningRound(observedAt);
    const issue = sample?.issue;
    if (!outcome && observedAt >= round.expiresAt) return null;
    const marketKnown = Boolean(
      market &&
      Number.isSafeInteger(market.receivedAt) &&
      Number.isSafeInteger(marketAvailableAt) &&
      market.receivedAt <= marketAvailableAt &&
      marketAvailableAt <= observedAt,
    );
    const contract = marketKnown ? market : null;
    const live =
      issue?.decisionAt === observedAt
        ? assessLivePricePaths(sample, structure, contract, marketAvailableAt, !marketKnown)
        : null;
    const id = round.key + '/assessment/' + observedAt;
    const marketPressure = outcome
      ? readRoundPressure(observedAt, opening.round.startsAt, opening.round.expiresAt)
      : readRoundPressure(observedAt);
    const marketRegime =
      !outcome && issue?.decisionAt === observedAt
        ? analyzeMarketRegime({
            marketData,
            bars: marketData ? undefined : observedPrices?.snapshot?.bars?.[60],
            cutoff: observedAt,
            pressure: marketPressure,
          }).current
        : null;
    const context = {
      opening,
      marketRegime,
      observedAt,
      market: contract,
      marketAvailableAt,
      issue,
      structure,
      observedPrices,
      spotHistory,
      spotTicker,
      spotTickerAvailableAt,
      spotTrades,
      pricePaths: live?.pricePaths ?? null,
      outcome,
    };
    // Evaluate all trajectories outside the write transaction.
    const observedThesis = opening?.technical
      ? assessRoundThesis({ ...context, previous: null })
      : null;
    let recoveryEstimate = null;
    let contextual = null;
    if (!outcome && repository.recordRecoveryObservation) {
      let liveContext = null;
      const frozen = opening?.contextual;
      if (frozen && frozen.issuedAt <= observedAt && marketData) {
        try {
          liveContext = readContextInputs(
            {
              round,
              decisionAt: observedAt,
              observedPrices,
              sample: { issue, structure },
              marketData,
              marketRegime,
              marketPressure,
              tape: readRoundContextTape?.(observedAt),
              evidence: {
                support: frozen.technical.support.currentLevel,
                resistance: frozen.technical.resistance.currentLevel,
                supportAvailableAt: frozen.issuedAt,
                resistanceAvailableAt: frozen.issuedAt,
              },
            },
            { monitor: true },
          );
        } catch {
          // A malformed optional snapshot cannot interrupt legacy monitoring.
        }
      }
      try {
        const receipt = await repository.recordRecoveryObservation({
          ...context,
          round,
          thesis: observedThesis,
          marketPressure,
          liveContext,
          includeContext: Boolean(frozen),
        });
        recoveryEstimate = receipt?.estimate ?? receipt;
        contextual = receipt?.contextual ?? null;
      } catch {
        // Research failures must never suppress the existing assessment.
        recoveryEstimate = {
          status: 'Insufficient evidence',
          reason: 'recovery_recording_failed',
          observedAt,
        };
      }
    }
    if (!observedThesis) return null;
    if (!outcome && spotHistory) {
      const risk = observedThesis.settlementRisk;
      historyReader.adapt(
        risk.sampleCount,
        { ...spotHistory.history, lookbackHours: risk.lookbackHours },
        risk.reason === 'insufficient_comparable_coinbase_windows',
        schedule,
      );
    }
    return repository.appendRoundAssessment({
      opening,
      observedAt,
      assess: (previous, issuedAt) => {
        const thesis = withPreviousRoundThesis(observedThesis, previous?.thesis ?? null, issuedAt);
        return {
          schemaVersion: 'round-monitoring-v1',
          id,
          round: opening.round,
          openingIssuedAt: opening.technicalIssuedAt,
          openingDecisionAt: opening.decision?.issuedAt ?? null,
          previousAssessmentId: previous?.id ?? null,
          observedAt,
          issuedAt,
          thesis,
          ...(recoveryEstimate && { recoveryEstimate }),
          ...(contextual && { contextual }),
          ...(marketPressure && { marketPressure }),
          outcome,
        };
      },
    });
  };

  const observe = async ({
    sample,
    marketData = null,
    market,
    structure,
    observedPrices,
    spotHistory,
    spotTicker,
    spotTickerAvailableAt,
    spotTrades,
    marketAvailableAt,
    opening = null,
    observedAt = sample?.issue?.decisionAt,
  }) => {
    const round = getOpeningRound(observedAt);
    if (!round) return null;
    const original = opening ?? (await repository.readOpeningRound(round, observedAt));
    if (original?.round && original.round.key !== round.key) return null;
    if (!original?.technical && !(await repository.hasRecoveryOpening?.(round, observedAt)))
      return null;
    return record({
      opening: original,
      observedAt,
      sample,
      marketData,
      market,
      structure,
      observedPrices,
      spotHistory,
      spotTicker,
      spotTickerAvailableAt,
      spotTrades,
      marketAvailableAt,
    });
  };

  const observeFeeds = async ({
    observedAt,
    evidence,
    opening,
    market,
    marketAvailableAt,
    schedule,
  }) => {
    const round = getOpeningRound(observedAt);
    if (!round) return null;
    const original = opening ?? (await repository.readOpeningRound(round, observedAt));
    if (original?.round && original.round.key !== round.key) return null;
    if (!original?.technical && !(await repository.hasRecoveryOpening?.(round, observedAt)))
      return null;
    const marketData = getOpeningFeedsAtCutoff(evidence.marketData, observedAt);
    const archive = historyReader.read(observedAt);
    const spotHistory = candleIndex(marketData, observedAt, archive, !archive);
    const sample = chart({ ...evidence, now: observedAt, marketData });
    const observedPrices = chart.getObservedPrices();
    return record({
      observedAt,
      opening: original,
      sample,
      structure: sample?.structure,
      observedPrices,
      marketData,
      spotHistory,
      spotTicker: marketData.spotTicker,
      spotTickerAvailableAt: marketData.spotTickerAvailableAt,
      spotTrades: marketData.spotTrades,
      schedule,
      market,
      marketAvailableAt,
    });
  };

  const settle = async (market, availableAt) => {
    const observedAt = now();
    const outcome = getKalshiOutcome(market, observedAt);
    if (!outcome || availableAt > observedAt) return null;
    const round = getOpeningRound(market.startsAt);
    const opening = await repository.readOpeningRound(round, observedAt);
    if (!opening?.decision || !matchesOpeningReference(opening, market, availableAt, observedAt))
      return null;
    return record({ opening, observedAt, market, marketAvailableAt: availableAt, outcome });
  };
  const checkSettlement = async () => {
    const at = now();
    if (
      !loadMarket ||
      settlementJob ||
      (lastSettlementCheck !== null && at - lastSettlementCheck < 15_000)
    )
      return;
    lastSettlementCheck = at;
    settlementJob = (async () => {
      const round = await repository.nextRoundForSettlement(at, beforeStart);
      if (!round) return;
      beforeStart = round.startsAt;
      const opening = await repository.readOpeningRound(round, at);
      if (!opening?.decision?.reference?.ticker) return;
      const market = await loadMarket(opening.decision.reference.ticker);
      if (market?.startsAt === round.startsAt) await settle(market, now());
    })().finally(() => {
      settlementJob = null;
    });
    await settlementJob;
  };
  return { observe, observeFeeds, prepareHistory, settle, checkSettlement };
};
