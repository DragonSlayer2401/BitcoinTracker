import { parseKalshiUtcTimestamp } from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import { verifySettlementRules } from '../../LiveEstimates/utils/kalshi/settlementRules.utils';
import { isOpeningReferenceKnown } from './roundOpeningTiming.utils';

const clock = (time) => Number.isSafeInteger(time) && time > 0;

// API document versions are provider update timestamps. A market status update
// can advance them while every verified term of the original contract still matches.
const matchesSource = (original, current) => {
  if (original?.id !== current.id || typeof original.documentVersion !== 'string') return false;
  if (original.documentVersion === current.documentVersion) return true;
  if (!['kalshi-market', 'kalshi-series'].includes(current.id)) return false;
  const before = parseKalshiUtcTimestamp(original.documentVersion);
  const after = parseKalshiUtcTimestamp(current.documentVersion);
  return before !== null && after !== null && before <= after;
};

export const matchesOpeningReference = (opening, market, availableAt, at) => {
  const reference = opening?.decision?.reference;
  const spec = market?.specification;
  if (
    !opening?.round ||
    !reference?.referenceSource ||
    !reference.closingWindow ||
    !Array.isArray(reference.sources) ||
    !isOpeningReferenceKnown(opening, at) ||
    !clock(reference.receivedAt) ||
    !(
      reference.receivedAt <= reference.marketReceivedAt &&
      reference.marketReceivedAt <= reference.availableAt
    ) ||
    !Number.isSafeInteger(availableAt) ||
    availableAt > at ||
    !Number.isSafeInteger(market?.receivedAt) ||
    market.receivedAt > availableAt ||
    market.startsAt !== opening.round.startsAt ||
    market.expiresAt !== opening.round.expiresAt ||
    verifySettlementRules({ contract: market, asOf: at }, { allowVerifiedFinal: true }).status !==
      'verified'
  )
    return false;
  return (
    ['ticker', 'eventTicker', 'seriesTicker', 'target', 'comparison', 'roundDigits'].every(
      (key) => market[key] === reference[key],
    ) &&
    spec.version === reference.version &&
    spec.target.value === reference.targetValue &&
    spec.rounding.halfway === reference.roundingHalfway &&
    Object.keys(spec.closingWindow).every(
      (key) => spec.closingWindow[key] === reference.closingWindow[key],
    ) &&
    Object.keys(spec.referenceSource).every(
      (key) => spec.referenceSource[key] === reference.referenceSource[key],
    ) &&
    spec.sources.length === reference.sources.length &&
    spec.sources.every((source) => reference.sources.some((row) => matchesSource(row, source)))
  );
};
