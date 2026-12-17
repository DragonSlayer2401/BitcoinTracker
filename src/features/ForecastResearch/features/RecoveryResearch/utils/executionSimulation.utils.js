import { isOnPriceGrid, parseDecimalUnits, roundRationalUnits } from '@/utils/fixedPoint.utils';

// Direct member, immediately marketable contracts. One order per side.
// Prices use 1e-4 USD, quantities 1e-2 contracts, revenue 1e-6 USD.
// https://docs.kalshi.com/getting_started/fee_rounding
// https://kalshi.com/docs/kalshi-fee-schedule.pdf (effective July 7, 2026)
export const getTakerFill = ({ price, quantity, selling = false, carry = 0n }) => {
  const p = parseDecimalUnits(String(price), 4);
  const q = parseDecimalUnits(String(quantity), 2);
  if (p === null || p <= 0n || p >= 10000n || q === null || q <= 0n) return null;
  const revenue = p * q * (selling ? 1n : -1n);
  const fee = roundRationalUnits(7n * q * p * (10000n - p), 1000000n, 'ceil');
  const net = revenue - fee;
  const rounding = net - roundRationalUnits(net, 100n, 'floor') * 100n;
  const overpayment = carry + rounding;
  const rebate = ((overpayment < fee + rounding ? overpayment : fee + rounding) / 100n) * 100n;
  return {
    net: net - rounding + rebate,
    fee: fee + rounding - rebate,
    carry: overpayment - rebate,
  };
};

const finite = Number.isFinite;
const asDollars = (micro) => Number(micro) / 1_000_000;
const priceUnits = (price) => parseDecimalUnits(String(price), 4);

// Snapshot data expose the best displayed level. Never assume more liquidity
// than the quoted size or borrow a size from a later snapshot.
export const readExecutableQuote = (market, at, availableAt) => {
  if (
    !market ||
    !market.specification ||
    !['open', 'active'].includes(market.status) ||
    !Number.isSafeInteger(market.receivedAt) ||
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(availableAt) ||
    market.receivedAt > availableAt ||
    availableAt > at ||
    at - market.receivedAt > 5000
  )
    return null;
  const {
    yesBid = null,
    yesAsk = null,
    noBid = null,
    noAsk = null,
    yesBidSize = null,
    yesAskSize = null,
    receivedAt,
    feeType = null,
    feeMultiplier = null,
  } = market;
  const { quantityRules, priceGrid } = market.specification;
  const prices = [yesBid, yesAsk, noBid, noAsk].map(priceUnits);
  const consistent =
    prices.every((p) => p !== null && p > 0n && p < 10000n && isOnPriceGrid(p, priceGrid)) &&
    yesBid < yesAsk &&
    prices[0] + prices[3] === 10000n &&
    prices[1] + prices[2] === 10000n;
  return {
    ticker: market.ticker,
    receivedAt,
    availableAt,
    observedAt: at,
    yesBid,
    yesAsk,
    noBid,
    noAsk,
    yesBidSize,
    yesAskSize,
    feeType,
    feeMultiplier,
    spread: finite(yesAsk) && finite(yesBid) && yesAsk > yesBid ? yesAsk - yesBid : null,
    usable:
      consistent &&
      feeType === 'quadratic' &&
      feeMultiplier === 1 &&
      quantityRules?.step === '1' &&
      quantityRules.minimum === '1' &&
      (quantityRules.maximum === undefined || Number(quantityRules.maximum) >= 100) &&
      [yesBidSize, yesAskSize].every(
        (size) => finite(size) && size >= 0 && parseDecimalUnits(String(size), 2) !== null,
      ),
  };
};

const sideBook = (quote, direction) =>
  direction === 'UP'
    ? {
        ask: quote.yesAsk,
        bid: quote.yesBid,
        availableBuy: quote.yesAskSize,
        availableSell: quote.yesBidSize,
      }
    : {
        ask: quote.noAsk,
        bid: quote.noBid,
        availableBuy: quote.yesBidSize,
        availableSell: quote.yesAskSize,
      };
const valueAt = (quote, direction, p) => {
  const { ask, availableBuy } = sideBook(quote, direction);
  const quantity = Math.min(availableBuy, 1);
  const fill = getTakerFill({ price: ask, quantity });
  return fill ? p + asDollars(fill.net) / quantity : null;
};

const afterSignal = (quotes, signalAt, latencyMs) =>
  quotes.find(
    (quote) =>
      quote.receivedAt >= signalAt + latencyMs && quote.observedAt <= signalAt + latencyMs + 15_000,
  );

// One contract. Submit only on positive displayed settlement EV. Use the
// first observed book *after* each latency delay, without shopping for fills.
// The separate 85-cent journal uses trades and never supplies these prices.
export const simulateRoundExecution = ({
  startsAt,
  direction,
  probabilityUp,
  outcome,
  quotes,
  latencyMs = 250,
}) => {
  const unavailable = { status: 'unavailable', netProfit: null };
  if (
    !finite(probabilityUp) ||
    probabilityUp < 0 ||
    probabilityUp > 1 ||
    !['UP', 'DOWN'].includes(direction) ||
    !Number.isSafeInteger(latencyMs) ||
    latencyMs <= 0
  )
    return unavailable;
  const books = quotes
    .filter(
      (quote) =>
        quote &&
        quote.receivedAt >= startsAt &&
        quote.receivedAt <= quote.availableAt &&
        quote.availableAt <= quote.observedAt &&
        quote.observedAt < startsAt + 900000,
    )
    .sort((a, b) => a.observedAt - b.observedAt);
  const first = books[0];
  if (!first?.usable || first.observedAt > startsAt + 15000) return unavailable;
  const evUp = valueAt(first, 'UP', probabilityUp);
  const evDown = valueAt(first, 'DOWN', 1 - probabilityUp);
  const ev = direction === 'UP' ? evUp : evDown;
  const base = { ...unavailable, evUp, evDown, direction, latencyMs };
  if (ev === null) return base;
  if (ev <= 0) return { ...base, status: 'no-edge' };
  const entry = afterSignal(books, first.observedAt, latencyMs);
  if (!entry?.usable || entry.ticker !== first.ticker)
    return { ...base, status: 'missing-fill-evidence' };
  const { ask, availableBuy } = sideBook(entry, direction);
  const quantity = Math.min(1, availableBuy);
  if (!quantity) return { ...base, status: 'unfilled' };
  const buy = getTakerFill({ price: ask, quantity });
  const signal = books.find(
    (quote) =>
      quote.usable &&
      quote.ticker === first.ticker &&
      quote.receivedAt > entry.observedAt &&
      sideBook(quote, direction).bid >= 0.85,
  );
  const exit = signal && afterSignal(books, signal.observedAt, latencyMs);
  const entered = {
    ...base,
    quantity,
    entryAsk: ask,
    entryDepth: availableBuy,
    spread: entry.spread,
    entryLatencyMs: entry.observedAt - first.observedAt,
    entrySlippage: ask - sideBook(first, direction).ask,
    entryFee: asDollars(buy.fee),
  };
  if (signal && (!exit?.usable || exit.ticker !== first.ticker))
    return { ...entered, status: 'missing-exit-evidence' };
  const exitBook = exit ? sideBook(exit, direction) : null;
  const sold = exit ? Math.min(quantity, exitBook.availableSell) : 0;
  const sell = sold ? getTakerFill({ price: exitBook.bid, quantity: sold, selling: true }) : null;
  const payout =
    outcome === direction
      ? (parseDecimalUnits(String(quantity), 2) - parseDecimalUnits(String(sold), 2)) * 10000n
      : 0n;
  const settled = ['UP', 'DOWN'].includes(outcome);
  return {
    ...entered,
    status: settled ? 'settled' : 'pending',
    sold,
    exitBid: exitBook?.bid ?? null,
    exitDepth: exitBook?.availableSell ?? null,
    exitLatencyMs: exit ? exit.observedAt - signal.observedAt : null,
    exitSlippage: exit ? sideBook(signal, direction).bid - exitBook.bid : null,
    exitFee: asDollars(sell?.fee ?? 0n),
    settlementPayout: settled ? asDollars(payout) : null,
    netProfit: settled ? asDollars(buy.net + (sell?.net ?? 0n) + payout) : null,
  };
};
