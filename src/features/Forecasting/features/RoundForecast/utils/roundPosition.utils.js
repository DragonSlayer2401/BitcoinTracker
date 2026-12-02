import {
  getKalshiContract,
  getKalshiOutcome,
  isKalshiContract,
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
  KALSHI_OUTCOME_DEFINITION,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  getTradingExecutionQuote,
  TRADING_ADVISOR_POLICY,
} from '@/features/SimulatedTrading/features/TradingAdvisor/utils/tradingAdvisor.utils';
import {
  MAXIMUM_PURCHASE_CONTRACTS,
  PURCHASE_BOOK_MAX_AGE_MS,
} from '@/features/SimulatedTrading/utils/kalshiPurchaseValue.utils';
import { hasVerifiedPositiveBound, matchesOpeningReference } from './roundRecovery.utils';
import { getOpeningRound } from './roundSchedule.utils';
import { isOpeningDecisionKnown, isOpeningReferenceKnown } from './roundOpeningTiming.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';

const heldSide = (side) => side === 'UP' || side === 'DOWN';
const money = (amount) => Math.round(amount * 1e6) / 1e6;
const clock = (time) => Number.isSafeInteger(time) && time > 0;
const count = (quantity) => Number.isSafeInteger(quantity) && quantity >= 0;
// The collector also expires an active market status after sixty seconds.
export const roundExitMarketMaxAgeMs = 60_000;
export const isCurrentRoundExitMarket = (market, at) =>
  isKalshiContract(market) &&
  clock(at) &&
  clock(market.receivedAt) &&
  market.receivedAt <= at &&
  at - market.receivedAt < roundExitMarketMaxAgeMs &&
  market.startsAt <= at &&
  at < market.expiresAt &&
  ['active', 'open'].includes(market.status);

/** Read a ledger by the original validated identity even while its market feed is missing. */
export function getRoundPositionContract(opening, at) {
  const round = getOpeningRound(opening?.round?.startsAt);
  const decision = opening?.decision;
  const reference = decision?.reference;
  if (
    !round ||
    round.key !== opening.round.key ||
    round.expiresAt !== opening.round.expiresAt ||
    !isOpeningReferenceKnown(opening, at) ||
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
}
export const ROUND_POSITION_POLICY = Object.freeze({
  version: 'round-position-economics-v1',
  slippagePerContract: TRADING_ADVISOR_POLICY.slippagePerContract,
  uncertaintyReservePerContract: TRADING_ADVISOR_POLICY.probabilityReserve,
  minimumExitAdvantage: TRADING_ADVISOR_POLICY.minimumExitAdvantage,
});

const priceExit = ({ side, quantity }, market, book, at, config, payout) => {
  const policy = { ...ROUND_POSITION_POLICY, ...config };
  const result = {
    version: ROUND_POSITION_POLICY.version,
    quantity,
    holdValue: payout === null ? null : quantity * payout,
    holdBasis: payout === null ? null : 'positive-remaining-price-bound',
    netExitProceeds: null,
    grossExitProceeds: null,
    fees: null,
    slippagePerContract: Number.isFinite(policy.slippagePerContract)
      ? policy.slippagePerContract
      : null,
    requiredAdvantage: null,
    uncertaintyReserve: null,
    validUntil: null,
    bookReceivedAt: book?.receivedAt ?? null,
    feeCheckedAt: book?.fee?.checkedAt ?? null,
    reason: null,
  };
  const fail = (reason) => ({ ...result, reason });
  if (
    policy.version !== ROUND_POSITION_POLICY.version ||
    !Number.isFinite(policy.minimumExitAdvantage) ||
    policy.minimumExitAdvantage <= 0 ||
    policy.minimumExitAdvantage >= 1 ||
    !Number.isFinite(policy.uncertaintyReservePerContract) ||
    policy.uncertaintyReservePerContract < 0 ||
    policy.uncertaintyReservePerContract >= 1 ||
    !Number.isFinite(policy.slippagePerContract) ||
    policy.slippagePerContract < 0 ||
    policy.slippagePerContract >= 0.25
  )
    return fail('invalid_exit_policy');
  result.uncertaintyReserve = money(quantity * policy.uncertaintyReservePerContract);
  result.requiredAdvantage = money(
    result.uncertaintyReserve + quantity * policy.minimumExitAdvantage,
  );
  if (!isCurrentRoundExitMarket(market, at)) return fail('market_status_unavailable_or_stale');
  if (
    !book ||
    !clock(book.availableAt) ||
    !clock(book.requestedAt) ||
    book.requestedAt < market.startsAt ||
    book.receivedAt > book.availableAt ||
    book.fee?.checkedAt > book.availableAt ||
    book.availableAt > at
  )
    return fail('executable_book_unavailable_at_cutoff');
  const quote = getTradingExecutionQuote({
    action: 'sell',
    side: side === 'UP' ? 'yes' : 'no',
    quantity,
    contract: market,
    book,
    now: at,
    policy: {
      ...TRADING_ADVISOR_POLICY,
      maxContracts: MAXIMUM_PURCHASE_CONTRACTS,
      slippagePerContract: policy.slippagePerContract,
    },
  });
  if ('reason' in quote) return fail(quote.reason);
  const validUntil = Math.min(
    book.receivedAt + PURCHASE_BOOK_MAX_AGE_MS,
    book.fee.validUntil,
    book.fee.checkedAt + 30_000,
    market.receivedAt + roundExitMarketMaxAgeMs,
    market.expiresAt,
  );
  if (validUntil <= at) return fail('executable_book_expired');
  return {
    ...result,
    validUntil,
    netExitProceeds: quote.netProceeds,
    grossExitProceeds: quote.proceeds,
    fees: quote.fee,
    fills: quote.fills,
    reason: payout === null ? 'qualified_hold_value_unavailable' : null,
  };
};

function validHolding(row, market, at) {
  if (
    !row ||
    !['advisor', 'paper'].includes(row.account) ||
    !row.positionId ||
    !row.policyId ||
    !heldSide(row.side) ||
    !count(row.quantity) ||
    !count(row.availableQuantity) ||
    row.availableQuantity > row.quantity ||
    !clock(row.intentAt) ||
    row.intentAt > at
  )
    return false;
  if (row.holdingStatus === 'pending') return row.quantity === 0 && !row.fillId;
  if (row.holdingStatus === 'unfilled')
    return (
      row.quantity === 0 &&
      !row.fillId &&
      Boolean(row.noFillId) &&
      clock(row.noFillAt) &&
      row.noFillAt >= row.intentAt &&
      row.noFillAt <= at
    );
  if (!row.fillId || !clock(row.fillAt) || row.fillAt < row.intentAt || row.fillAt > at)
    return false;
  if (
    row.exitFillId &&
    (!clock(row.exitFillAt) || row.exitFillAt < row.fillAt || row.exitFillAt > at)
  )
    return false;
  if (row.holdingStatus === 'exited') return row.quantity === 0 && Boolean(row.exitFillId);
  if (row.holdingStatus === 'settled')
    return (
      row.quantity === 0 &&
      Boolean(row.settlementId) &&
      isVerifiedKalshiOutcome(row.officialOutcome, market, at)
    );
  return row.holdingStatus === 'held' && row.quantity > 0;
}

/** Each recommendation describes a single simulated ledger position or one labeled hypothetical. */
export function assessRoundPositions({
  opening,
  thesis,
  market,
  marketAvailableAt = market?.receivedAt,
  observedAt,
  issuedAt = observedAt,
  pathSettlement,
  positionEvidence,
  book,
  policy,
}) {
  const round = opening?.round;
  const decision = opening?.decision;
  const originalContract = getRoundPositionContract(opening, observedAt);
  const openingSide =
    originalContract ||
    (decision?.schemaVersion === 'round-opening-decision-v2' &&
      isOpeningDecisionKnown(opening, observedAt))
      ? decision.side
      : null;
  const matchingMarket =
    round &&
    market?.startsAt === round.startsAt &&
    market.expiresAt === round.expiresAt &&
    clock(marketAvailableAt) &&
    market.receivedAt <= marketAvailableAt &&
    marketAvailableAt <= observedAt;
  const referenceMatches =
    matchingMarket &&
    originalContract &&
    matchesOpeningReference(opening, market, marketAvailableAt, observedAt);
  const ledgerContract = decision ? originalContract : matchingMarket ? market : null;
  const usableMarket = referenceMatches || (matchingMarket && !decision);
  const official = usableMarket ? getKalshiOutcome(market, observedAt) : null;
  const available =
    positionEvidence?.schemaVersion === 'round-position-evidence-v1' &&
    positionEvidence.status === 'available' &&
    positionEvidence.observedAt === observedAt &&
    isSameKalshiContract(positionEvidence.contract, ledgerContract) &&
    Array.isArray(positionEvidence.positions) &&
    positionEvidence.positions.every((row) => validHolding(row, ledgerContract, observedAt));
  const rows =
    available && positionEvidence.positions.length
      ? positionEvidence.positions
      : [
          {
            account: null,
            positionId: null,
            fillId: null,
            fillAt: null,
            side: heldSide(openingSide) ? openingSide : null,
            quantity: heldSide(openingSide) ? 1 : 0,
            availableQuantity: heldSide(openingSide) ? 1 : 0,
            holdingStatus: heldSide(openingSide) ? 'hypothetical' : 'none',
          },
        ];
  const boundThesis =
    thesis?.schemaVersion === 'round-thesis-v1' &&
    thesis.roundKey === round?.key &&
    thesis.observedAt === observedAt &&
    thesis.openingDecisionAt === decision?.issuedAt &&
    thesis.technicalDecisionAt === opening?.technical?.decisionAt &&
    thesis.side === openingSide;
  return rows.map((row) => {
    const base = {
      ...row,
      schemaVersion: 'round-position-v1',
      id: JSON.stringify([round?.key ?? null, row.account, row.positionId, row.side]),
      basis: row.account ? 'simulated' : 'hypothetical',
      evidenceStatus: available ? 'available' : 'unavailable',
      observedAt,
      economics: null,
      officialResult: official?.result ?? row.officialOutcome?.result ?? null,
    };
    const advice = (action, reason) => ({ ...base, action, reason });
    if (row.holdingStatus === 'exited') return advice('EXITED', 'simulated_exit_fill');
    if (['pending', 'unfilled'].includes(row.holdingStatus)) {
      if (official) return advice('SETTLED', 'market_settled_without_observed_entry_fill');
      if (observedAt >= round.expiresAt)
        return advice('PASS', 'round_closed_without_observed_entry_fill');
      return row.holdingStatus === 'pending'
        ? advice('WAIT', 'awaiting_entry_fill')
        : advice('PASS', 'entry_did_not_fill');
    }
    if (row.holdingStatus === 'settled' || (official && (row.account || referenceMatches)))
      return advice('SETTLED', 'official_market_settlement');
    if (!heldSide(row.side))
      return advice(
        openingSide === 'PASS' ? 'PASS' : 'WAIT',
        openingSide === 'PASS' ? 'opening_pass' : 'opening_side_unavailable',
      );
    const sameSide = row.side === openingSide;
    const payout =
      referenceMatches && hasVerifiedPositiveBound(pathSettlement, market, observedAt)
        ? Number(row.side === 'UP')
        : null;
    base.economics = priceExit(row, usableMarket ? market : null, book, observedAt, policy, payout);
    const elevated = (reason) => advice('HOLD — ELEVATED RISK', reason);
    if (row.account && row.availableQuantity !== row.quantity)
      return elevated('contracts_reserved_for_exit');
    if (!referenceMatches) return elevated('opening_reference_unverified_or_changed');
    if (observedAt >= round.expiresAt) return elevated('awaiting_official_settlement');
    if (!sameSide) return elevated('held_side_has_no_matching_opening_thesis');
    if (!boundThesis || thesis.status === 'unavailable')
      return elevated('current_thesis_evidence_unavailable');
    if (payout === 1) return advice('HOLD ' + row.side, 'winning_local_settlement_bound');
    if (!thesis.strongFailure || !['invalidated', 'at-risk'].includes(thesis.status)) {
      if (payout === 0 || ['invalidated', 'at-risk', 'deteriorating'].includes(thesis.status))
        return elevated('strong_structural_failure_unconfirmed');
      return advice('HOLD ' + row.side, thesis.reason ?? 'opening_thesis_viable');
    }
    if (payout !== 0 || thesis.recovery?.status !== 'locked-loss')
      return elevated('recovery_or_hold_value_unresolved');
    if (base.economics.reason) return elevated(base.economics.reason);
    if (!clock(issuedAt) || issuedAt < observedAt || issuedAt >= base.economics.validUntil) {
      base.economics.reason = 'executable_book_expired_at_issue';
      return elevated(base.economics.reason);
    }
    if (
      money(base.economics.netExitProceeds - base.economics.holdValue) <=
      base.economics.requiredAdvantage
    )
      return elevated('net_exit_advantage_insufficient');
    return advice('SELL ' + row.side, 'net_exit_exceeds_locked_payout_and_reserve');
  });
}
