import {
  getKalshiContract,
  KALSHI_OUTCOME_DEFINITION,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { isOpeningReferenceKnown } from './roundOpeningTiming.utils';
import { getOpeningRound } from './roundSchedule.utils';

/** Read the verified contract attached to the original forecast as of the assessment. */
export const getOpeningRoundContract = (opening, at) => {
  if (!isOpeningReferenceKnown(opening, at)) return null;
  return getStoredRoundContract(opening.round, opening.decision.reference, at);
};

export const getStoredRoundContract = (schedule, reference, at) => {
  const round = getOpeningRound(schedule?.startsAt);
  if (
    !round ||
    round.key !== schedule.key ||
    round.expiresAt !== schedule.expiresAt ||
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(reference?.availableAt) ||
    !Number.isSafeInteger(reference?.receivedAt) ||
    !Number.isSafeInteger(reference?.marketReceivedAt) ||
    reference.receivedAt > reference.marketReceivedAt ||
    reference.marketReceivedAt > reference.availableAt ||
    reference.availableAt > at ||
    reference?.version !== 'kalshi-market-spec-v1' ||
    reference.referenceSource?.id !== 'cf-brti' ||
    reference.closingWindow?.endAt !== round.expiresAt ||
    parseDecimalUnits(reference.targetValue, 2) !== parseDecimalUnits(String(reference.target), 2)
  )
    return null;
  return getKalshiContract({
    ...reference,
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
    rulesVerified: true,
  });
};
