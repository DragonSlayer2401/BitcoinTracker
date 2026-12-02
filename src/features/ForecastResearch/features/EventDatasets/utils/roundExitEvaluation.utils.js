import { getCanonicalResearchJson } from '@/services/research/research.validation';
import {
  isKalshiContract,
  isSameKalshiContract,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { getRoundPositionContract } from '@/features/Forecasting/features/RoundForecast/utils/roundPosition.utils';
import { PURCHASE_BOOK_MAX_AGE_MS } from '@/features/SimulatedTrading/utils/kalshiPurchaseValue.utils';

const money = (dollars) => Math.round(dollars * 1e6) / 1e6;
const moneyMatches = (left, right) => Math.abs(left - right) < 1e-7;
const positiveCount = (value) => Number.isSafeInteger(value) && value > 0;
const sideResult = (side) => (side === 'UP' ? 'yes' : 'no');

const createEconomics = () => ({
  candidates: 0,
  unpriced: 0,
  unresolved: 0,
  paired: 0,
  units: 0,
  beneficial: 0,
  premature: 0,
  equalValue: 0,
  lostAtSettlement: 0,
  wonAtSettlement: 0,
  avoidedLossDollars: null,
  forfeitedPayoutDollars: null,
  netExitDollars: null,
  holdPayoutDollars: null,
  differenceDollars: null,
  feesDollars: null,
  meanMsBeforeClose: null,
});

const createPositionComparison = () => ({
  positionsObserved: 0,
  firstSell: createEconomics(),
  firstWarning: createEconomics(),
  bothPolicies: { pairedPositions: 0, units: 0, sellMinusWarningDollars: null },
});

export const createRoundExitScores = () => ({
  advisor: createPositionComparison(),
  paper: createPositionComparison(),
  hypothetical: createPositionComparison(),
  realizedAdvisorSales: {
    ...createEconomics(),
    distinctPositions: 0,
    fillsSeenByMonitor: 0,
    excludedRecords: 0,
  },
  comparisonScope:
    'First observed signal per position, conditional on sufficient executable evidence and verified settlement. Positions without a signal have no quoted sale.',
  realizedScope:
    'Recorded advisor fills use execution times. The ledger has no separate commit timestamp. These realized cash flows are independent of monitoring recommendations.',
});

const updateEconomics = (score, trade, outcome, closesAt) => {
  score.candidates++;
  if (!trade) {
    score.unpriced++;
    return;
  }
  if (!outcome) {
    score.unresolved++;
    return;
  }
  const won = sideResult(trade.side) === outcome.result;
  const payout = won ? trade.quantity : 0;
  const delta = money(trade.net - payout);
  score.paired++;
  score.units += trade.quantity;
  score.beneficial += Number(delta > 0);
  score.premature += Number(delta < 0);
  score.equalValue += Number(delta === 0);
  score.wonAtSettlement += Number(won);
  score.lostAtSettlement += Number(!won);
  score.avoidedLossDollars = money((score.avoidedLossDollars ?? 0) + Math.max(0, delta));
  score.forfeitedPayoutDollars = money((score.forfeitedPayoutDollars ?? 0) + Math.max(0, -delta));
  score.netExitDollars = money((score.netExitDollars ?? 0) + trade.net);
  score.holdPayoutDollars = money((score.holdPayoutDollars ?? 0) + payout);
  score.differenceDollars = money((score.differenceDollars ?? 0) + delta);
  score.feesDollars = money((score.feesDollars ?? 0) + trade.fees);
  score.meanMsBeforeClose =
    (score.meanMsBeforeClose ?? 0) +
    (closesAt - trade.at - (score.meanMsBeforeClose ?? 0)) / score.paired;
};

const validAmounts = (quantity, fills, gross, net, fees) =>
  positiveCount(quantity) &&
  Array.isArray(fills) &&
  fills.length > 0 &&
  fills.every(
    (fill) =>
      positiveCount(fill?.quantity) &&
      Number.isFinite(fill.price) &&
      fill.price > 0 &&
      fill.price <= 1,
  ) &&
  fills.reduce((sum, fill) => sum + fill.quantity, 0) === quantity &&
  Number.isFinite(gross) &&
  moneyMatches(
    gross,
    fills.reduce((sum, fill) => sum + fill.quantity * fill.price, 0),
  ) &&
  Number.isFinite(net) &&
  net > 0 &&
  Number.isFinite(fees) &&
  fees >= 0 &&
  moneyMatches(gross - fees, net);

const validPosition = (position, assessment) => {
  if (
    position?.schemaVersion !== 'round-position-v1' ||
    position.observedAt !== assessment.observedAt ||
    position.side !== assessment.thesis.side ||
    !positiveCount(position.quantity) ||
    position.id !==
      JSON.stringify([assessment.round.key, position.account, position.positionId, position.side])
  )
    return false;
  if (position.basis === 'hypothetical')
    return (
      position.holdingStatus === 'hypothetical' &&
      position.account === null &&
      position.positionId === null &&
      position.quantity === 1
    );
  return (
    position.basis === 'simulated' &&
    ['advisor', 'paper'].includes(position.account) &&
    position.evidenceStatus === 'available' &&
    position.holdingStatus === 'held' &&
    typeof position.positionId === 'string' &&
    position.positionId.length > 0 &&
    typeof position.fillId === 'string' &&
    position.fillId.length > 0 &&
    Number.isSafeInteger(position.intentAt) &&
    position.intentAt >= assessment.round.startsAt &&
    Number.isSafeInteger(position.fillAt) &&
    position.fillAt >= position.intentAt &&
    position.fillAt <= assessment.observedAt
  );
};

const readQuote = (opening, position, assessment) => {
  const e = position.economics;
  // A quote can be executable even when the model cannot value holding it.
  if (
    !getRoundPositionContract(opening, assessment.observedAt) ||
    e?.version !== 'round-position-economics-v1' ||
    (e.reason !== null && e.reason !== 'qualified_hold_value_unavailable') ||
    e.quantity !== position.quantity ||
    position.availableQuantity !== position.quantity ||
    !Number.isFinite(e.slippagePerContract) ||
    e.slippagePerContract < 0 ||
    e.slippagePerContract >= 0.25 ||
    !Number.isSafeInteger(e.bookReceivedAt) ||
    e.bookReceivedAt < assessment.round.startsAt ||
    e.bookReceivedAt > assessment.observedAt ||
    !positiveCount(e.feeCheckedAt) ||
    e.feeCheckedAt > assessment.observedAt ||
    !Number.isSafeInteger(e.validUntil) ||
    e.validUntil <= assessment.issuedAt ||
    e.validUntil > e.bookReceivedAt + PURCHASE_BOOK_MAX_AGE_MS ||
    e.validUntil > e.feeCheckedAt + 30_000 ||
    e.validUntil > assessment.round.expiresAt ||
    !validAmounts(position.quantity, e.fills, e.grossExitProceeds, e.netExitProceeds, e.fees)
  )
    return null;
  return {
    quantity: position.quantity,
    side: position.side,
    net: e.netExitProceeds,
    fees: e.fees,
    at: assessment.issuedAt,
  };
};

export const scoreRoundRecommendations = (scores, opening, assessments, resolution) => {
  const positions = new Map();
  for (const assessment of assessments) {
    for (const position of assessment.positions) {
      if (!validPosition(position, assessment)) continue;
      const group = position.account ?? 'hypothetical';
      const signals = positions.get(position.id) ?? { group };
      const key =
        position.action === 'SELL ' + position.side
          ? 'firstSell'
          : position.action === 'HOLD — ELEVATED RISK'
            ? 'firstWarning'
            : null;
      if (key && !(key in signals)) signals[key] = readQuote(opening, position, assessment);
      positions.set(position.id, signals);
    }
  }
  // Outcomes are joined after fixing the first signal in each recorded trajectory.
  const outcome =
    resolution.status === 'verified' &&
    isSameKalshiContract(
      getRoundPositionContract(opening, opening.round.expiresAt),
      resolution.contract,
    )
      ? resolution.outcome
      : null;
  for (const signals of positions.values()) {
    const score = scores[signals.group];
    score.positionsObserved++;
    for (const key of ['firstSell', 'firstWarning']) {
      if (key in signals)
        updateEconomics(score[key], signals[key], outcome, opening.round.expiresAt);
    }
    if (
      !outcome ||
      !signals.firstSell ||
      signals.firstSell.quantity !== signals.firstWarning?.quantity
    )
      continue;
    const both = score.bothPolicies;
    both.pairedPositions++;
    both.units += signals.firstSell.quantity;
    both.sellMinusWarningDollars = money(
      (both.sellMinusWarningDollars ?? 0) + signals.firstSell.net - signals.firstWarning.net,
    );
  }
};

const monitoringSawFill = ({ opening, assessments = [] }, intent, event, asOf) =>
  assessments.some(
    (assessment) =>
      assessment?.schemaVersion === 'round-monitoring-v1' &&
      assessment.round?.key === opening.round.key &&
      assessment.round.startsAt === opening.round.startsAt &&
      assessment.round.expiresAt === opening.round.expiresAt &&
      assessment.openingIssuedAt === opening.technicalIssuedAt &&
      assessment.openingDecisionAt === opening.decision.issuedAt &&
      Number.isSafeInteger(assessment.observedAt) &&
      assessment.observedAt >= event.recordedAt &&
      Number.isSafeInteger(assessment.issuedAt) &&
      assessment.observedAt <= assessment.issuedAt &&
      assessment.issuedAt <= asOf &&
      Array.isArray(assessment.positions) &&
      assessment.positions.some(
        (p) =>
          p?.schemaVersion === 'round-position-v1' &&
          p.observedAt === assessment.observedAt &&
          p.account === 'advisor' &&
          p.positionId === intent.positionId &&
          p.exitFillId === event.id &&
          p.exitFillAt === event.recordedAt,
      ),
  );

export const scoreRoundSaleFills = (score, row, resolution, asOf) => {
  const { round, decision } = row.opening;
  const distinctSales = new Map();
  for (const fill of row.fills ?? []) {
    const id = fill?.event?.id;
    if (fill?.event?.recordedAt > asOf) continue;
    if (!id) {
      score.excludedRecords++;
      continue;
    }
    if (!distinctSales.has(id)) distinctSales.set(id, fill);
    else if (
      getCanonicalResearchJson(distinctSales.get(id), Infinity) !==
      getCanonicalResearchJson(fill, Infinity)
    )
      distinctSales.set(id, null);
  }
  const pairedPositions = new Set();
  for (const fill of distinctSales.values()) {
    const intent = fill?.intent;
    const event = fill?.event;
    if (
      !intent ||
      !event ||
      fill.account !== 'advisor' ||
      intent.action !== 'sell' ||
      intent.side !== sideResult(decision.side) ||
      !intent.positionId ||
      !intent.policyId ||
      !isKalshiContract(intent.contract) ||
      !isSameKalshiContract(event.contract, intent.contract) ||
      intent.contract.startsAt !== round.startsAt ||
      intent.contract.expiresAt !== round.expiresAt ||
      !Number.isSafeInteger(intent.evaluatedAt) ||
      intent.evaluatedAt < round.startsAt ||
      !Number.isSafeInteger(event.recordedAt) ||
      event.recordedAt < intent.evaluatedAt ||
      event.recordedAt >= round.expiresAt ||
      event.recordedAt > asOf ||
      event.kind !== 'fill' ||
      event.action !== 'sell' ||
      event.side !== intent.side ||
      event.id !== intent.id + ':execution' ||
      event.adviceId !== intent.id ||
      event.positionId !== intent.positionId ||
      event.policyId !== intent.policyId ||
      !positiveCount(intent.quantity) ||
      !positiveCount(event.quantity) ||
      event.quantity > intent.quantity
    ) {
      score.excludedRecords++;
      continue;
    }
    const sale = validAmounts(
      event.quantity,
      event.fills,
      event.proceeds,
      event.netProceeds,
      event.fee,
    )
      ? {
          quantity: event.quantity,
          side: decision.side,
          net: event.netProceeds,
          fees: event.fee,
          at: event.recordedAt,
        }
      : null;
    const outcome =
      resolution.status === 'verified' && isSameKalshiContract(intent.contract, resolution.contract)
        ? resolution.outcome
        : null;
    updateEconomics(score, sale, outcome, round.expiresAt);
    if (sale && outcome) {
      pairedPositions.add(intent.positionId);
      if (monitoringSawFill(row, intent, event, asOf)) score.fillsSeenByMonitor++;
    }
  }
  score.distinctPositions += pairedPositions.size;
};
