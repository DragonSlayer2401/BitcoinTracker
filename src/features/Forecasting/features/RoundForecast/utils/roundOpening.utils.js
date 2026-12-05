import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { verifySettlementRules } from '../../LiveEstimates/utils/kalshi/settlementRules.utils';
import { getOpeningRound } from './roundSchedule.utils';

export { getOpeningRound, openingGraceMs, openingRoundDurationMs } from './roundSchedule.utils';

const isOpeningRound = (round) => {
  const scheduled = getOpeningRound(round?.startsAt);
  return (
    scheduled &&
    scheduled.key === round.key &&
    scheduled.startsAt === round.startsAt &&
    scheduled.expiresAt === round.expiresAt
  );
};

/** Bind only official terms for the scheduled contract at their actual receipt time. */
export const createOpeningReference = (round, market, marketAvailableAt, knownAt) => {
  if (
    !isOpeningRound(round) ||
    market?.startsAt !== round.startsAt ||
    market.expiresAt !== round.expiresAt ||
    !isMarketTime(knownAt) ||
    !isMarketTime(marketAvailableAt) ||
    !isMarketTime(market.receivedAt) ||
    market.receivedAt > marketAvailableAt ||
    marketAvailableAt > knownAt ||
    verifySettlementRules({ contract: market, asOf: knownAt }).status !== 'verified'
  )
    return null;
  const { specification } = market;
  const { target, closingWindow, rounding } = specification;
  return {
    ticker: market.ticker,
    eventTicker: market.eventTicker,
    seriesTicker: market.seriesTicker,
    target: market.target,
    targetValue: target.value,
    comparison: market.comparison,
    roundDigits: market.roundDigits,
    roundingHalfway: rounding.halfway,
    version: specification.version,
    receivedAt: specification.receivedAt,
    marketReceivedAt: market.receivedAt,
    availableAt: marketAvailableAt,
    referenceSource: { ...specification.referenceSource },
    closingWindow: { ...closingWindow },
    sources: specification.sources.map(({ id, documentVersion }) => ({ id, documentVersion })),
  };
};
