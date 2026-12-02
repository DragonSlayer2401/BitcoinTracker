import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  assessRoundThesis,
  withPreviousRoundThesis,
} from '@/features/Forecasting/features/RoundForecast/utils/roundThesis.utils';
import { matchesOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundRecovery.utils';
import {
  assessRoundPositions,
  getRoundPositionContract,
} from '@/features/Forecasting/features/RoundForecast/utils/roundPosition.utils';
import { assessLivePricePaths } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';

export const readRoundExitPolicy = (environment = process.env) => {
  const fields = {
    ROUND_EXIT_SLIPPAGE_PER_CONTRACT: 'slippagePerContract',
    ROUND_EXIT_UNCERTAINTY_PER_CONTRACT: 'uncertaintyReservePerContract',
    ROUND_EXIT_MINIMUM_ADVANTAGE_PER_CONTRACT: 'minimumExitAdvantage',
  };
  const policy = {};
  for (const [name, field] of Object.entries(fields)) {
    const value = environment[name];
    if (value !== undefined) {
      // An invalid configured value disables sale advice through the policy validator.
      policy[field] = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
    }
  }
  return policy;
};

/** All inputs are observations. This service has no order, intention or account-write dependency. */
export const createRoundMonitor = ({
  repository,
  loadBook = null,
  loadMarket = null,
  now = Date.now,
  policy = readRoundExitPolicy(),
}) => {
  let quote = null;
  let lastQuoteAttempt = null;
  let quoteJob = null;
  let lastSettlementCheck = null;
  let beforeStart = null;
  let settlementJob = null;

  const record = async ({
    opening,
    observedAt,
    market,
    marketAvailableAt,
    sample = null,
    structure = null,
    observedPrices = null,
    outcome = null,
  }) => {
    if (!opening?.technical || observedAt < opening.technicalIssuedAt) return null;
    const issue = sample?.issue;
    if (
      !outcome &&
      (!issue || issue.decisionAt !== observedAt || observedAt >= opening.round.expiresAt)
    )
      return null;
    const marketKnown = Boolean(
      market &&
      Number.isSafeInteger(market.receivedAt) &&
      Number.isSafeInteger(marketAvailableAt) &&
      market.receivedAt <= marketAvailableAt &&
      marketAvailableAt <= observedAt,
    );
    const contract = marketKnown ? market : null;
    const live = sample
      ? assessLivePricePaths(sample, structure, contract, marketAvailableAt, !marketKnown)
      : null;
    const ledgerContract = opening.decision
      ? getRoundPositionContract(opening, observedAt)
      : contract;
    const positionEvidence = ledgerContract
      ? await repository
          .readRoundPositionEvidence({ market: ledgerContract, observedAt })
          .catch(() => null)
      : null;
    const book = quote && quote.availableAt <= observedAt ? quote : null;
    const id = opening.round.key + '/assessment/' + observedAt;
    const context = {
      opening,
      observedAt,
      market: contract,
      marketAvailableAt,
      issue,
      structure,
      observedPrices,
      pricePaths: live?.pricePaths ?? null,
      pathSettlement: live?.pathSettlement ?? null,
      positionEvidence,
      book,
      policy,
      outcome,
    };
    // Evaluate all trajectories outside the write transaction shared with account storage.
    const observedThesis = assessRoundThesis({ ...context, previous: null });
    return repository.appendRoundAssessment({
      opening,
      observedAt,
      assess: (previous, issuedAt) => {
        const thesis = withPreviousRoundThesis(observedThesis, previous?.thesis ?? null);
        const positions = assessRoundPositions({ ...context, thesis, issuedAt }).map(
          (position, index) => ({
            ...position,
            recommendationId: id + '/recommendation/' + index,
          }),
        );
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
          positions,
          outcome,
        };
      },
    });
  };

  const observe = async ({
    sample,
    market,
    structure,
    observedPrices,
    marketAvailableAt,
    opening = null,
  }) => {
    const observedAt = sample?.issue?.decisionAt;
    const round = getOpeningRound(observedAt);
    if (!round) return null;
    const original = opening ?? (await repository.readOpeningRound(round, observedAt));
    if (!original?.technical || original.round.key !== round.key) return null;
    return record({
      opening: original,
      observedAt,
      sample,
      market,
      structure,
      observedPrices,
      marketAvailableAt,
    });
  };

  // A quote acquired after the analysis clock first qualifies at a subsequent
  // cutoff. A failed request cannot turn an older order book into a fresh one.
  const refreshExitBook = async (assessment, market) => {
    if (
      !loadBook ||
      !market ||
      !assessment ||
      assessment.outcome ||
      market.startsAt !== assessment.round.startsAt ||
      market.expiresAt <= now()
    )
      return;
    const needsQuote =
      assessment.thesis.strongFailure ||
      ['at-risk', 'invalidated'].includes(assessment.thesis.status) ||
      assessment.positions.some((position) => position.holdingStatus === 'held');
    if (
      !needsQuote ||
      quoteJob ||
      (lastQuoteAttempt?.ticker === market.ticker && now() - lastQuoteAttempt.at < 2000)
    )
      return;
    lastQuoteAttempt = { ticker: market.ticker, at: now() };
    quoteJob = Promise.resolve()
      .then(() => loadBook(market))
      .then((next) => {
        quote = next;
      })
      .catch(() => {
        quote = null;
      })
      .finally(() => {
        quoteJob = null;
      });
    await quoteJob;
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
  return { observe, refreshExitBook, settle, checkSettlement };
};
