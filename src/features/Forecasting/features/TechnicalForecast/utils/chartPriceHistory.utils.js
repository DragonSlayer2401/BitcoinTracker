// @ts-check
import { buildMarketBars } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import {
  isMarketTime,
  marketSources,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const minute = 60_000;
const maxLookbackMs = 180 * minute;
const price = (value) => Number.isFinite(value) && value > 0;
const fields = ['price', 'open', 'high', 'low', 'close', 'volume'];
const sameValue = (a, b) => fields.every((field) => a[field] === b[field]);

/** @typedef {{time: number, receivedAt?: number, availableAt?: number}} PriceRowClock */
/** @typedef {PriceRowClock & {price: number, repeatOfPreviousValue?: boolean}} IndexSecond */
/** @typedef {PriceRowClock & {open: number, high: number, low: number, close: number, volume: number}} SpotMinute */
/** @typedef {{source: string, status: string, transport?: string, available?: boolean,
 * receivedAt: number, samples: IndexSecond[]}} IndexBatch */
/** Dashboard availability is when the response reached the consumer. Minute timestamps
 * denote bucket starts. Each batch may separately retain its server-side receipt.
 * @typedef {{benchmark?: IndexBatch, benchmarkAvailableAt?: number,
 * candles?: SpotMinute[], candlesAvailableAt?: number, candlesReceivedAt?: number}} DashboardPriceEvidence */

const readPrice = (sourceId, item, receivedAt) => {
  const time = item?.time;
  const { instrument, currency } = marketSources[sourceId];
  if (!isMarketTime(time)) return null;
  if (sourceId === 'cf-brti') {
    if (time % 1000 || time > receivedAt || item.repeatOfPreviousValue || !price(item.price))
      return null;
    return { sourceId, instrument, currency, kind: 'reference', eventAt: time, price: item.price };
  }
  const endAt = time + minute;
  const { open, high, low, close, volume } = item;
  if (
    time % minute ||
    endAt > receivedAt ||
    ![open, high, low, close].every(price) ||
    low > Math.min(open, close) ||
    high < Math.max(open, close) ||
    !Number.isFinite(volume) ||
    volume < 0
  )
    return null;
  return {
    sourceId,
    instrument,
    currency,
    kind: 'candle',
    startAt: time,
    endAt,
    eventAt: endAt,
    open,
    high,
    low,
    close,
    volume,
  };
};

// A poll may return hours of unchanged history. Only a changed price/volume
// starts a later local vintage. A partial minute never matures in the cache.
const createSeriesHistory = (sourceId, lookbackMs) => {
  const history = new Map();
  const disputes = new Map();
  let lastReceipt = null;
  let lastAvailableAt = null;
  const observe = (items, receivedAt, availableAt, asOf) => {
    const startAt = asOf - lookbackMs;
    for (const time of history.keys()) {
      if (time > startAt) continue;
      history.delete(time);
      disputes.delete(time);
    }
    if (
      !Array.isArray(items) ||
      !isMarketTime(receivedAt) ||
      !isMarketTime(availableAt) ||
      receivedAt > availableAt ||
      availableAt > asOf ||
      (lastReceipt !== null && receivedAt < lastReceipt) ||
      (lastAvailableAt !== null && availableAt < lastAvailableAt)
    )
      return;
    const batch = new Map();
    for (const item of items) {
      // A row explicitly marked as received before the candle closed cannot
      // become final through a later batch arrival.
      const rowReceipt = item?.receivedAt ?? receivedAt;
      const rowAvailable = item?.availableAt ?? availableAt;
      if (
        !isMarketTime(rowReceipt) ||
        rowReceipt > receivedAt ||
        !isMarketTime(rowAvailable) ||
        rowAvailable < rowReceipt ||
        rowAvailable > availableAt
      )
        continue;
      const row = readPrice(sourceId, item, rowReceipt);
      if (!row || row.eventAt <= startAt) continue;
      const existing = batch.get(row.eventAt);
      if (existing === null) continue;
      batch.set(row.eventAt, existing && !sameValue(existing, row) ? null : row);
    }
    for (const [time, row] of batch) {
      const previous = history.get(time);
      if (row && previous?.row && sameValue(previous.row, row)) {
        previous.receipt = receivedAt;
        continue;
      }
      const conflict = previous?.receipt === receivedAt;
      history.set(time, {
        receipt: receivedAt,
        row: row && !conflict ? { ...row, receivedAt, availableAt } : null,
      });
      if (row && !conflict) disputes.delete(time);
      else if (disputes.get(time)?.receivedAt !== receivedAt)
        disputes.set(time, { sourceId, eventAt: time, receivedAt, availableAt });
    }
    lastReceipt = receivedAt;
    lastAvailableAt = availableAt;
  };
  const read = () =>
    [...history.values()]
      .map(({ row }) => row)
      .filter(Boolean)
      .sort((a, b) => a.eventAt - b.eventAt);
  const readDisputes = () => [...disputes.values()];
  return { observe, read, readDisputes };
};

/** Strict adapter for the existing /market/candles and /kalshi/benchmark REST responses. */
export const createChartPriceHistory = (lookbackMs = maxLookbackMs) => {
  if (
    !Number.isSafeInteger(lookbackMs) ||
    lookbackMs < minute ||
    lookbackMs > maxLookbackMs ||
    lookbackMs % minute
  )
    throw new RangeError('Choose 1–180 whole minutes for the REST chart history.');
  const index = createSeriesHistory('cf-brti', lookbackMs);
  const spot = createSeriesHistory('coinbase-btc-usd', lookbackMs);
  let gap = null;
  /** @param {DashboardPriceEvidence} input @param {number} asOf */
  return (input, asOf) => {
    const batch = input.benchmark;
    if (
      batch?.source === 'CF Benchmarks BRTI' &&
      batch.available === false &&
      ['unavailable', 'not-configured', 'unauthorized'].includes(batch.status) &&
      isMarketTime(batch.receivedAt) &&
      isMarketTime(input.benchmarkAvailableAt) &&
      batch.receivedAt <= input.benchmarkAvailableAt &&
      input.benchmarkAvailableAt <= asOf &&
      (!gap || input.benchmarkAvailableAt > gap.availableAt)
    ) {
      gap = {
        sourceId: 'cf-brti',
        instrument: 'BRTI',
        currency: 'USD',
        kind: 'gap',
        reason: 'feed_unavailable',
        eventAt: batch.receivedAt,
        receivedAt: batch.receivedAt,
        availableAt: input.benchmarkAvailableAt,
      };
    }
    const isIndexBatch =
      batch?.source === 'CF Benchmarks BRTI' &&
      !batch.transport &&
      ['live', 'stale'].includes(batch.status) &&
      Array.isArray(batch.samples);
    index.observe(
      isIndexBatch ? batch.samples : null,
      batch?.receivedAt,
      input.benchmarkAvailableAt,
      asOf,
    );
    spot.observe(
      input.candles,
      input.candlesReceivedAt ?? input.candlesAvailableAt,
      input.candlesAvailableAt,
      asOf,
    );
    const seconds = index.read();
    const cutoff = Math.max(1, asOf - lookbackMs);
    const observations = [...seconds, ...spot.read()].sort((a, b) => a.eventAt - b.eventAt);
    const disputedPriceEvents = [...index.readDisputes(), ...spot.readDisputes()];
    return {
      schemaVersion: 'market-snapshot-v1',
      decisionAt: asOf,
      lookbackMs,
      provenance: 'original-recording',
      bars: buildMarketBars(observations, cutoff, asOf),
      observations: gap ? [...seconds, gap] : seconds,
      ...(disputedPriceEvents.length ? { disputedPriceEvents } : {}),
    };
  };
};
