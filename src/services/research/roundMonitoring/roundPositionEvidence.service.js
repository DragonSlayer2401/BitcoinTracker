import 'server-only';
import { createHash } from 'node:crypto';
import {
  getKalshiContract,
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { fetchKalshiPurchaseValue } from '@/services/kalshi/purchaseValue/purchaseValue.service';
import { isCurrentRoundExitMarket } from '@/features/Forecasting/features/RoundForecast/utils/roundPosition.utils';
import { getResearchReadTransaction } from '../research.connection';

const positiveCount = (value) => Number.isSafeInteger(value) && value > 0;
const invalid = () => {
  throw new Error('Invalid round position evidence.');
};
function decode(payload, hash) {
  if (payload == null && hash == null) return null;
  if (typeof payload !== 'string' || createHash('sha256').update(payload).digest('hex') !== hash)
    invalid();
  return JSON.parse(payload);
}

// Both ledgers retain the immutable entry intent. The paper account only exits at
// settlement. Advisor sell intents additionally link to the original position ID,
// including when that position was carried forward to a newer policy revision.
const queries = {
  advisor: `SELECT d.summary_payload AS intent, d.summary_hash AS intent_hash,
    e.summary_payload AS execution, e.summary_hash AS execution_hash,
    s.summary_payload AS settlement, s.summary_hash AS settlement_hash
    FROM advisor_advice d
    LEFT JOIN advisor_events e ON e.advice_id=d.id AND e.kind IN ('fill','no-fill') AND e.recorded_at<=?
    LEFT JOIN advisor_events s ON s.advice_id=d.id AND s.kind='settlement' AND s.recorded_at<=?
    WHERE d.ticker=? AND d.action IN ('buy','sell') AND d.evaluated_at BETWEEN ? AND ?
    ORDER BY d.evaluated_at,d.sequence`,
  paper: `SELECT d.summary_payload AS intent, d.summary_hash AS intent_hash,
    e.payload AS execution, e.content_hash AS execution_hash,
    s.payload AS settlement, s.content_hash AS settlement_hash
    FROM paper_decisions d
    LEFT JOIN paper_events e ON e.decision_id=d.id AND e.kind IN ('fill','no-fill') AND e.recorded_at<=?
    LEFT JOIN paper_events s ON s.decision_id=d.id AND s.kind='settlement' AND s.recorded_at<=?
    WHERE d.ticker=? AND d.decided_at BETWEEN ? AND ?
    ORDER BY d.decided_at,d.id`,
};

function readHoldings(account, rows, market, at) {
  const positions = new Map();
  const unfilled = new Map();
  const settlements = [];
  for (const row of rows) {
    const intent = decode(row.intent, row.intent_hash);
    if (account === 'paper' && intent.status !== 'intent') continue;
    const intentAt = account === 'paper' ? intent.decidedAt : intent.evaluatedAt;
    const action = account === 'paper' ? 'buy' : intent.action;
    if (
      !isSameKalshiContract(intent.contract, market) ||
      !['yes', 'no'].includes(intent.side) ||
      !['buy', 'sell'].includes(action) ||
      !intent.id ||
      !intent.policyId ||
      !positiveCount(intent.quantity) ||
      !Number.isSafeInteger(intentAt) ||
      intentAt < market.startsAt ||
      intentAt > at
    )
      invalid();
    const positionId =
      account === 'paper'
        ? intent.id
        : action === 'buy'
          ? intent.id + ':position'
          : intent.positionId;
    const side = intent.side === 'yes' ? 'UP' : 'DOWN';
    const event = decode(row.execution, row.execution_hash);
    if (
      event &&
      (event.id !== intent.id + ':execution' ||
        !['fill', 'no-fill'].includes(event.kind) ||
        !Number.isSafeInteger(event.recordedAt) ||
        event.recordedAt < intentAt ||
        event.recordedAt > at ||
        (account === 'advisor'
          ? event.adviceId !== intent.id ||
            event.policyId !== intent.policyId ||
            event.positionId !== positionId
          : event.decisionId !== intent.id) ||
        (event.kind === 'fill' &&
          (event.side !== intent.side ||
            !positiveCount(event.quantity) ||
            event.quantity > intent.quantity)))
    )
      invalid();
    const settlement = decode(row.settlement, row.settlement_hash);
    if (settlement) settlements.push({ positionId, event: settlement });
    if (action === 'buy') {
      if (positions.has(positionId)) invalid();
      const fill = event?.kind === 'fill' ? event : null;
      const position = {
        positionId,
        account,
        policyId: intent.policyId,
        entryIntentId: intent.id,
        intentAt,
        side,
        holdingStatus: fill ? 'held' : event ? 'unfilled' : 'pending',
        quantity: fill?.quantity ?? 0,
        availableQuantity: fill?.quantity ?? 0,
        fillId: fill?.id ?? null,
        fillAt: fill?.recordedAt ?? null,
        entryQuantity: fill?.quantity ?? null,
        noFillId: event?.kind === 'no-fill' ? event.id : null,
        noFillAt: event?.kind === 'no-fill' ? event.recordedAt : null,
        exitFillId: null,
        exitFillAt: null,
        settlementId: null,
        settledAt: null,
      };
      if (event?.kind === 'no-fill') unfilled.set(intent.policyId, position);
      else positions.set(positionId, position);
      continue;
    }
    if (event?.kind === 'no-fill') continue;
    const position = positions.get(positionId);
    if (
      !position ||
      position.side !== side ||
      position.holdingStatus !== 'held' ||
      intentAt < position.fillAt ||
      intent.quantity > position.availableQuantity
    )
      invalid();
    if (!event) {
      position.availableQuantity -= intent.quantity;
      continue;
    }
    position.quantity -= event.quantity;
    position.availableQuantity -= event.quantity;
    position.exitFillId = event.id;
    position.exitFillAt = event.recordedAt;
    position.holdingStatus = position.quantity > 0 ? 'held' : 'exited';
  }
  for (const { positionId, event } of settlements) {
    const position = positions.get(positionId);
    const outcome = account === 'paper' ? event.kalshiOutcome : event.outcome;
    if (
      !position ||
      position.holdingStatus !== 'held' ||
      event.kind !== 'settlement' ||
      !Number.isSafeInteger(event.recordedAt) ||
      event.recordedAt > at ||
      !isVerifiedKalshiOutcome(outcome, market, event.recordedAt) ||
      (account === 'paper'
        ? event.decisionId !== position.entryIntentId
        : event.positionId !== positionId)
    )
      invalid();
    Object.assign(position, {
      holdingStatus: 'settled',
      quantity: 0,
      availableQuantity: 0,
      settlementId: event.id,
      settledAt: event.recordedAt,
      officialOutcome: outcome,
    });
  }
  const holdings = [...positions.values()];
  const representedPolicies = new Set(holdings.map((position) => position.policyId));
  return [
    ...holdings,
    ...[...unfilled.values()].filter((row) => !representedPolicies.has(row.policyId)),
  ];
}

/** Read only persisted intents and executions visible at this cutoff, in one ledger snapshot. */
export async function readRoundPositionEvidence(client, { market, observedAt }) {
  const contract = getKalshiContract(market);
  const evidence = {
    schemaVersion: 'round-position-evidence-v1',
    observedAt,
    contract,
    status: 'unavailable',
    positions: [],
  };
  if (!contract || !Number.isSafeInteger(observedAt) || observedAt < market.startsAt)
    return evidence;
  let transaction;
  try {
    transaction = await getResearchReadTransaction(client);
    const { rows } = await transaction.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('advisor_events','advisor_advice','paper_events','paper_decisions')",
    );
    const tables = new Set(rows.map((row) => row.name));
    for (const [account, sql] of Object.entries(queries)) {
      const intents = tables.has(account === 'advisor' ? 'advisor_advice' : 'paper_decisions');
      const events = tables.has(account + '_events');
      if (intents !== events) invalid();
      if (!intents) continue;
      const result = await transaction.execute({
        sql,
        args: [observedAt, observedAt, market.ticker, market.startsAt, observedAt],
      });
      evidence.positions.push(...readHoldings(account, result.rows, market, observedAt));
    }
    return { ...evidence, status: 'available' };
  } catch {
    return { ...evidence, positions: [], reason: 'position_ledger_unavailable' };
  } finally {
    transaction?.close();
  }
}

/** Stamp the completed depth and fee read. Later receipts are never eligible at an earlier cutoff. */
export async function readRoundExitBook(
  market,
  { loadBook = fetchKalshiPurchaseValue, now = Date.now } = {},
) {
  const requestedAt = now();
  if (!isCurrentRoundExitMarket(market, requestedAt)) return null;
  try {
    const book = await loadBook(market.ticker);
    const availableAt = now();
    if (
      book?.ticker !== market.ticker ||
      !Number.isSafeInteger(book.receivedAt) ||
      requestedAt > book.receivedAt ||
      book.receivedAt > availableAt ||
      availableAt >= market.expiresAt
    )
      return null;
    return { ...book, requestedAt, availableAt };
  } catch {
    return null;
  }
}
