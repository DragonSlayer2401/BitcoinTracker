import { parseDecimalUnits, roundRationalUnits } from '@/utils/fixedPoint.utils';
import { maximumCoinbaseClockLeadMs } from '@/services/coinbase/stream/coinbaseTradeMessage.utils';
import { verifySettlementRules } from './settlementRules.utils';

// The exchange's quarter-hour window excludes the first boundary and includes
// the close tick. A trailing 60s window on the same socket is different.
const scale = 100_000_000n;
const cents = scale / 100n;
const count = 60;
const collectSamples = (rows, start, end, cutoff) => {
  const bySecond = new Map();
  for (const row of rows) {
    if (
      row?.sourceId !== 'cf-brti' ||
      row.provenance !== 'kalshi-cfbenchmarks-value' ||
      ![row.eventAt, row.receivedAt, row.availableAt].every(Number.isSafeInteger) ||
      row.eventAt % 1000 ||
      row.eventAt <= start ||
      row.eventAt > end ||
      row.eventAt > row.receivedAt ||
      row.receivedAt > row.availableAt ||
      row.availableAt > cutoff
    )
      continue;
    const units = parseDecimalUnits(row.value, 8);
    if (units === null || units <= 0n || units > 1_000_000_000n * scale) continue;
    if (bySecond.has(row.eventAt) && bySecond.get(row.eventAt) !== units) return null;
    bySecond.set(row.eventAt, units);
  }
  return bySecond;
};

// A prefix of the scheduled opening window can be observed before a
// contract publishes its target. It cannot establish a strike or a payout.
export const readOpeningIndex = (samples, endAt, asOf) => {
  const values = collectSamples(samples ?? [], endAt - 60000, endAt, asOf);
  if (!values) return { status: 'conflicting', observedCount: 0, observedAverage: null };
  return {
    source: 'cf-brti',
    status: values.size ? 'observed' : 'unavailable',
    observedCount: values.size,
    observedAverage: values.size
      ? Number([...values.values()].reduce((a, b) => a + b, 0n)) / Number(scale) / values.size
      : null,
  };
};

// A stream execution can lead the local clock within the Coinbase parser's
// tolerance. It is usable for a proxy slot only once a subsequent heartbeat
// certifies that second and the local cutoff has passed both exchange clocks.
// Never adjust the receipt time, use this exception for the opening anchor,
// or substitute these observations into the official index.
export const confirmedProxySlot = (trade) =>
  [trade.tradeAt, trade.heartbeatAt, trade.confirmedThrough].every(Number.isSafeInteger) &&
  trade.tradeAt - trade.receivedAt <= maximumCoinbaseClockLeadMs &&
  trade.eventAt % 1000 === 0 &&
  trade.eventAt - trade.tradeAt <= 5000 &&
  trade.receivedAt <= trade.heartbeatAt &&
  trade.heartbeatAt <= trade.availableAt &&
  trade.eventAt <= trade.confirmedThrough &&
  trade.confirmedThrough <= trade.availableAt;

export const readSettlementWindow = ({
  contract,
  asOf,
  samples = [],
  trades = [],
  opening = false,
}) => {
  const rules = verifySettlementRules({ contract, asOf }, { allowVerifiedFinal: true });
  if (rules.status !== 'verified')
    return { status: 'unverified', reason: rules.reason, source: null };
  const window = opening
    ? contract.specification.referenceWindow
    : contract.specification.closingWindow;
  const { startAt, endAt } = window;
  const elapsed = Math.max(0, Math.min(count, Math.floor((asOf - startAt) / 1000)));
  const proxy = new Map();
  for (const trade of trades) {
    const slot = Math.ceil((trade.eventAt - startAt) / 1000);
    if (
      slot <= 0 ||
      slot > elapsed ||
      ![trade.eventAt, trade.receivedAt, trade.availableAt].every(Number.isSafeInteger) ||
      !Number.isSafeInteger(trade.tradeAt ?? trade.eventAt) ||
      ((trade.tradeAt ?? trade.eventAt) > trade.receivedAt && !confirmedProxySlot(trade)) ||
      trade.receivedAt > trade.availableAt ||
      trade.eventAt > trade.availableAt ||
      (trade.tradeAt ?? trade.eventAt) > trade.eventAt ||
      trade.availableAt > asOf ||
      !Number.isFinite(trade.price) ||
      !(trade.price > 0)
    )
      continue;
    if ((proxy.get(slot)?.eventAt ?? 0) < trade.eventAt) proxy.set(slot, trade);
  }
  const result = {
    source: 'cf-brti',
    startAt,
    endAt,
    elapsed,
    observedCount: 0,
    remainingCount: count - elapsed,
    observedAverage: null,
    requiredRemainingAverage: null,
    coinbaseCount: proxy.size,
    coinbaseClockLeadCount: [...proxy.values()].filter((trade) => trade.tradeAt > trade.receivedAt)
      .length,
    coinbaseAverage: proxy.size
      ? [...proxy.values()].reduce((sum, trade) => sum + trade.price, 0) / proxy.size
      : null,
    coinbaseSource: 'coinbase-btc-usd-proxy',
  };
  // Retain the original sampled average for direction and basis analysis.
  // Only a complete, confirmed boundary may add a time-weighted price.
  const terminal = proxy.get(count);
  const twap = terminal?.twap;
  if (
    twap &&
    proxy.size === count &&
    confirmedProxySlot(terminal) &&
    twap.startAt === startAt &&
    twap.endAt === endAt &&
    terminal.eventAt === endAt &&
    [twap.firstId, twap.lastId, twap.completeSince].every(Number.isSafeInteger) &&
    twap.firstId <= twap.lastId &&
    twap.completeSince <= startAt &&
    Number.isFinite(twap.price) &&
    twap.price > 0
  )
    result.coinbaseTwap = twap.price;
  if (!elapsed) return { ...result, status: 'pending' };
  const values = collectSamples(samples, startAt, endAt, asOf);
  if (!values) return { ...result, status: 'conflicting' };
  const sum = [...values.values()].reduce((a, b) => a + b, 0n);
  result.observedCount = values.size;
  if (values.size) result.observedAverage = Number(sum) / Number(scale) / values.size;
  // A missing past sample is not an opportunity to alter the future average.
  if (values.size !== elapsed)
    return { ...result, status: values.size ? 'incomplete' : 'unavailable' };
  const { rounding, target } = contract.specification;
  const strike = parseDecimalUnits(target.value, 2);
  const total = strike * cents * 60n;
  if (elapsed < count) {
    const divisor = Number(scale) * result.remainingCount;
    return {
      ...result,
      status: 'partial',
      requiredRemainingAverage: Number(total - sum) / divisor,
      // Boundary for the rounded close, distinct from reaching the raw strike.
      roundingBoundary: Number(total - 30n * cents - sum) / divisor,
      boundaryInclusive:
        rounding.halfway === 'unspecified'
          ? null
          : rounding.halfway === 'half-up' || strike % 2n === 0n,
    };
  }
  const divisor = 60n * cents;
  const half = sum % divisor === divisor / 2n;
  const rounded =
    half && rounding.halfway === 'unspecified'
      ? null
      : roundRationalUnits(sum, divisor, half ? rounding.halfway : 'half-up');
  return {
    ...result,
    status: rounded === null ? 'ambiguous-rounding' : 'complete',
    calculatedAverage: rounded === null ? null : Number(rounded) / 100,
    calculatedDirection: opening || rounded === null ? null : rounded >= strike ? 'UP' : 'DOWN',
  };
};
