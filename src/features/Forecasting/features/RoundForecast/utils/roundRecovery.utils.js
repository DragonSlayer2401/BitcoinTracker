import {
  isKalshiYesLockedByKnownTotal,
  parseKalshiUtcTimestamp,
} from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { verifySettlementRules } from '../../LiveEstimates/utils/kalshi/settlementEvidence.utils';
import { isOpeningReferenceKnown } from './roundOpeningTiming.utils';

const clock = (time) => Number.isSafeInteger(time) && time > 0;

// Every second is either an exact received value, an elapsed gap, or a future
// reading. Recheck this partition before using it for a conditional payout.
const readClosingTotal = (settlement, market, at) => {
  const window = market?.specification?.closingWindow;
  if (
    window?.sampleCount !== 60 ||
    window.sampleIntervalMs !== 1000 ||
    window.endAt !== market.expiresAt ||
    window.startAt !== market.expiresAt - 60000 ||
    !clock(at) ||
    settlement?.schemaVersion !== 'price-path-settlement-v1' ||
    settlement.outcomeDefinition !== market.outcomeDefinition ||
    settlement.decisionAt !== at ||
    settlement.contractTicker !== market.ticker ||
    settlement.target !== market.target ||
    settlement.remainingMs !== market.expiresAt - at ||
    !Array.isArray(settlement.missingElapsedTimes) ||
    !Array.isArray(settlement.observedSlots) ||
    !Array.isArray(settlement.futureTimes)
  )
    return null;
  const times = [
    ...settlement.observedSlots.map((slot) => slot?.observedAt),
    ...settlement.missingElapsedTimes,
    ...settlement.futureTimes,
  ].sort((a, b) => a - b);
  if (
    times.length !== window.sampleCount ||
    times.some((time, i) => time !== window.startAt + (i + 1) * 1000) ||
    settlement.missingElapsedTimes.some((time) => time > at) ||
    settlement.futureTimes.some((time) => time <= at)
  )
    return null;
  let total = 0n;
  for (const slot of settlement.observedSlots) {
    const value = typeof slot?.value === 'string' ? parseDecimalUnits(slot.value, 18) : null;
    if (
      value === null ||
      value <= 0n ||
      !slot.revisionId ||
      !clock(slot.receivedAt) ||
      !clock(slot.availableAt) ||
      slot.observedAt > slot.receivedAt ||
      slot.receivedAt > slot.availableAt ||
      slot.availableAt > at
    )
      return null;
    total += value;
  }
  return total;
};

export const hasVerifiedPositiveBound = (settlement, market, at) => {
  const total = readClosingTotal(settlement, market, at);
  return (
    total !== null &&
    !settlement.missingElapsedTimes.length &&
    settlement.futureTimes.length > 0 &&
    settlement.localComparison === 'positive-remaining-price-bound' &&
    settlement.localResult === 'YES' &&
    isKalshiYesLockedByKnownTotal(total, market.specification.target.value)
  );
};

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

export const unavailableRecovery = (remainingMs, reason) => ({
  status: 'unavailable',
  reason,
  remainingMs,
  observedSlotCount: null,
  futureSlotCount: null,
  firstReturnRangeMs: null,
  probability: null,
});

/** An adverse result on every modeled path still leaves unmodeled routes possible. */
export const assessRoundRecovery = (
  opening,
  issue,
  paths,
  settlement,
  market,
  marketAvailableAt,
) => {
  const at = issue.decisionAt;
  const remainingMs = opening.round.expiresAt - at;
  const missing = (reason) => unavailableRecovery(remainingMs, reason);
  const side = opening.decision?.side;
  if (!['UP', 'DOWN'].includes(side)) return missing('no_original_contract_side');
  if (!matchesOpeningReference(opening, market, marketAvailableAt, at))
    return missing('opening_reference_unverified_or_changed');
  if (readClosingTotal(settlement, market, at) === null)
    return missing(
      settlement?.decisionAt === at
        ? (settlement.reason ?? 'settlement_evidence_mismatch')
        : 'settlement_evidence_mismatch',
    );
  const desired = side === 'UP' ? 'YES' : 'NO';
  const base = {
    ...missing(settlement.reason),
    target: market.target,
    distanceFromTarget: issue.anchor.price - market.target,
    observedSlotCount: settlement.observedSlots.length,
    futureSlotCount: settlement.futureTimes.length,
    missingElapsedSlotCount: settlement.missingElapsedTimes.length,
  };
  if (hasVerifiedPositiveBound(settlement, market, at))
    return {
      ...base,
      status: desired === 'YES' ? 'locked-win' : 'locked-loss',
      reason: settlement.localComparison,
    };
  if (
    !paths?.id ||
    settlement.pathIssueId !== paths.id ||
    settlement.resolutionMs !== paths.resolutionMs ||
    !['available', 'partial'].includes(settlement.status) ||
    !Array.isArray(settlement.scenarios) ||
    !paths.paths.every(
      (path) => settlement.scenarios.filter((row) => row.pathId === path.id).length === 1,
    ) ||
    settlement.scenarios.length !== paths.paths.length
  )
    return { ...base, reason: settlement.reason ?? 'unmatched_settlement_paths' };
  const recovery = settlement.conditionalRecovery?.[side.toLowerCase()];
  if (
    !recovery ||
    ![
      'adversePathIds',
      'unresolvedPathIds',
      'noReturnBeforeClosePathIds',
      'adverseAtClosePathIds',
    ].every((key) => Array.isArray(recovery[key]))
  )
    return { ...base, reason: 'missing_side_scenarios' };
  const winning = settlement.scenarios.filter((row) => row.conditionalResult === desired);
  const losing = settlement.scenarios.filter(
    (row) => row.conditionalResult && row.conditionalResult !== desired,
  );
  const unresolved =
    recovery.unresolvedPathIds.length ||
    winning.length + losing.length < settlement.scenarios.length ||
    settlement.status === 'partial' ||
    settlement.remainingBelowResolution;
  const status = unresolved
    ? 'unresolved'
    : !winning.length
      ? 'adverse'
      : !losing.length
        ? 'favorable'
        : 'possible';
  return {
    ...base,
    status,
    reason: unresolved
      ? (settlement.reason ?? 'recovery_resolution_limited')
      : 'unweighted_price_scenarios',
    pathIssueId: paths.id,
    resolutionMs: paths.resolutionMs,
    crossingPathCount: recovery.adversePathIds.length,
    returnedPathCount: recovery.adversePathIds.length - recovery.noReturnBeforeClosePathIds.length,
    noReturnPathCount: recovery.noReturnBeforeClosePathIds.length,
    adverseAtClosePathCount: recovery.adverseAtClosePathIds.length,
    firstReturnRangeMs: recovery.firstReturnRangeMs,
    recoveryDurationRangeMs: recovery.recoveryDurationRangeMs,
    winningPathCount: winning.length,
    losingPathCount: losing.length,
    primaryResult:
      settlement.scenarios.find((row) => row.pathId === paths.primaryPathId)?.conditionalResult ??
      null,
    scenarios: settlement.scenarios.map((row) => {
      const excursion = row.targetExcursions?.[side.toLowerCase()];
      return {
        kind: row.kind,
        firstAdverseMs: excursion?.firstBeyondMs ?? null,
        firstReturnMs: excursion?.firstReturnMs ?? null,
        endsBeyond: excursion?.endsBeyond ?? null,
        conditionalResult: row.conditionalResult ?? null,
      };
    }),
  };
};
