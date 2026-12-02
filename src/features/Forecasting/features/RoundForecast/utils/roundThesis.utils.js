import { isVerifiedKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import { getOpeningRound } from './roundSchedule.utils';
import { isOpeningDecisionKnown, isOpeningTechnicalKnown } from './roundOpeningTiming.utils';
import { assessOriginalStructure, sameMonitoringSeries } from './roundStructureAssessment.utils';
import {
  assessRoundRecovery,
  matchesOpeningReference,
  unavailableRecovery,
} from './roundRecovery.utils';

// Bind each observation to the exact price prefix and the original, already-issued thesis.
const assessCurrentThesis = ({
  opening,
  issue,
  structure,
  pricePaths,
  pathSettlement,
  observedPrices,
  market,
  marketAvailableAt,
  observedAt,
  outcome = null,
}) => {
  const round = getOpeningRound(opening?.round?.startsAt);
  const exact =
    round &&
    round.key === opening.round.key &&
    round.startsAt === opening.round.startsAt &&
    round.expiresAt === opening.round.expiresAt &&
    Number.isSafeInteger(observedAt);
  const active = exact && observedAt >= round.startsAt && observedAt < round.expiresAt;
  const original = opening?.technical;
  const decision = opening?.decision;
  const technicalKnown =
    exact &&
    isOpeningTechnicalKnown(opening, observedAt) &&
    original.provenance === 'original-recording';
  const decisionKnown = technicalKnown && isOpeningDecisionKnown(opening, observedAt);
  const base = {
    schemaVersion: 'round-thesis-v1',
    roundKey: round?.key ?? null,
    observedAt: observedAt ?? null,
    technicalDecisionAt: technicalKnown ? original.decisionAt : null,
    openingDecisionAt: decisionKnown ? decision.issuedAt : null,
    side: decisionKnown ? decision.side : null,
    sourceId: technicalKnown ? (original.series?.sourceId ?? null) : null,
    technicalDirection: technicalKnown ? (original.thesis?.outlook ?? null) : null,
    status: 'unavailable',
    reason: null,
    regime: null,
    strongFailure: false,
    evidence: null,
    previousStatus: null,
    probability: null,
  };
  const remainingMs =
    exact && observedAt >= round.startsAt ? Math.max(0, round.expiresAt - observedAt) : null;
  const unavailable = (reason) => ({
    ...base,
    reason,
    recovery: unavailableRecovery(remainingMs, reason),
  });
  if (!active)
    return unavailable(
      decisionKnown &&
        isVerifiedKalshiOutcome(outcome, market, observedAt) &&
        matchesOpeningReference(opening, market, marketAvailableAt, observedAt)
        ? 'round_settled'
        : 'outside_original_round',
    );
  if (!technicalKnown) return unavailable('opening_technical_unavailable_at_cutoff');
  if (
    issue?.decisionAt !== observedAt ||
    issue.provenance !== original.provenance ||
    !sameMonitoringSeries(issue.series, original.series)
  )
    return unavailable('opening_price_series_or_cutoff_mismatch');
  const current = getPricePathEvidence(issue, structure);
  if (current.reason && current.reason !== 'unavailable_movement_scale')
    return unavailable(current.reason);
  const seed = original.pricePaths?.evidence ?? original.observedStructure;
  if (!seed?.observedRange || !Array.isArray(seed.boundaries) || !original.thesis)
    return unavailable('opening_structure_unavailable');
  if (
    pricePaths?.schemaVersion !== 'technical-price-paths-v1' ||
    pricePaths.decisionAt !== observedAt ||
    pricePaths.provenance !== issue.provenance ||
    !['sourceId', 'instrument', 'currency', 'construction'].every(
      (key) => pricePaths.series?.[key] === issue.series[key],
    ) ||
    !['price', 'eventAt', 'availableAt'].every(
      (key) => pricePaths.anchor?.[key] === issue.anchor[key],
    ) ||
    (pricePaths.status === 'available' && pricePaths.structureAt !== structure.decisionAt)
  )
    return unavailable('current_price_paths_mismatch');
  const { status, reason, regime, technicalDirection, invalidated, evidence } =
    assessOriginalStructure({
      opening,
      issue,
      structure,
      pricePaths,
      observedPrices,
      current,
    });
  const recovery = decisionKnown
    ? assessRoundRecovery(opening, issue, pricePaths, pathSettlement, market, marketAvailableAt)
    : unavailableRecovery(remainingMs, 'no_original_contract_side');
  const aligned =
    (technicalDirection === 'bullish' && base.side === 'UP') ||
    (technicalDirection === 'bearish' && base.side === 'DOWN');
  return {
    ...base,
    status,
    reason,
    regime,
    technicalDirection,
    evidence,
    recovery,
    strongFailure: Boolean(
      invalidated && aligned && ['adverse', 'locked-loss', 'possible'].includes(recovery.status),
    ),
  };
};

/** Link the preceding committed assessment without recalculating the price paths or structure. */
export const withPreviousRoundThesis = (thesis, previous) => {
  const round = getOpeningRound(thesis.observedAt);
  const eligible =
    round &&
    round.key === thesis.roundKey &&
    thesis.observedAt >= round.startsAt &&
    thesis.observedAt < round.expiresAt &&
    previous?.schemaVersion === thesis.schemaVersion &&
    previous.roundKey === thesis.roundKey &&
    previous.technicalDecisionAt === thesis.technicalDecisionAt &&
    previous.openingDecisionAt === thesis.openingDecisionAt &&
    previous.observedAt >= round.startsAt &&
    previous.observedAt < thesis.observedAt;
  const previousStatus = eligible ? previous.status : null;
  return thesis.previousStatus === previousStatus ? thesis : { ...thesis, previousStatus };
};

export const assessRoundThesis = (input) =>
  withPreviousRoundThesis(assessCurrentThesis(input), input.previous);
