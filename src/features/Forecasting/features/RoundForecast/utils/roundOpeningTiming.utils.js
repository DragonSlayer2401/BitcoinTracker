import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { nextRoundLeadMs } from './roundSchedule.utils';

export const isOpeningTechnicalKnown = (opening, asOf) => {
  const technical = opening?.technical;
  const round = opening?.round;
  const issued = opening?.technicalIssuedAt;
  if (
    !round ||
    !technical ||
    technical.roundKey !== round.key ||
    !isMarketTime(technical.decisionAt) ||
    !isMarketTime(issued) ||
    !isMarketTime(asOf) ||
    issued < technical.decisionAt ||
    issued > asOf
  )
    return false;
  if (technical.schemaVersion === 'round-opening-technical-v1')
    return technical.decisionAt === round.startsAt;
  return (
    ['round-opening-technical-v2', 'round-opening-technical-v3'].includes(
      technical.schemaVersion,
    ) &&
    technical.decisionAt >= round.startsAt - nextRoundLeadMs &&
    issued < round.startsAt
  );
};

export const isOpeningDecisionKnown = (opening, asOf) => {
  if (!isOpeningTechnicalKnown(opening, asOf)) return false;
  const { technical, decision, round, technicalIssuedAt } = opening;
  if (
    !decision ||
    decision.roundKey !== round.key ||
    decision.technicalDecisionAt !== technical.decisionAt ||
    !isMarketTime(decision.issuedAt) ||
    decision.issuedAt < technicalIssuedAt ||
    decision.issuedAt > asOf
  )
    return false;
  if (technical.schemaVersion === 'round-opening-technical-v1')
    return (
      decision.schemaVersion === 'round-opening-decision-v1' && decision.issuedAt < round.expiresAt
    );
  return (
    decision.schemaVersion ===
      (technical.schemaVersion === 'round-opening-technical-v3'
        ? 'round-opening-decision-v3'
        : 'round-opening-decision-v2') &&
    ['UP', 'DOWN'].includes(decision.side) &&
    decision.issuedAt === technicalIssuedAt &&
    decision.issuedAt < round.startsAt
  );
};

// Legacy calls included terms in the issue. A pre-round call learns them independently.
export const isOpeningReferenceKnown = (opening, asOf) => {
  const decision = opening?.decision;
  const reference = decision?.reference;
  if (!isOpeningDecisionKnown(opening, asOf) || !isMarketTime(reference?.availableAt)) return false;
  if (decision.schemaVersion === 'round-opening-decision-v1')
    return reference.availableAt <= decision.issuedAt;
  return (
    isMarketTime(reference.recordedAt) &&
    reference.availableAt <= reference.recordedAt &&
    decision.issuedAt <= reference.recordedAt &&
    reference.recordedAt <= asOf
  );
};
