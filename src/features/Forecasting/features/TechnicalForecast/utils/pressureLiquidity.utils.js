// @ts-check
import { createCoinbaseOrderBook } from '../../../../../services/coinbase/stream/coinbaseOrderBook.service.js';
import { unavailablePressure as unavailable } from './pressureTape.utils.js';

const inReceiptOrder = (a, b) =>
  a.receivedAt - b.receivedAt ||
  (a.ordinal ?? 0) - (b.ordinal ?? 0) ||
  a.availableAt - b.availableAt ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// A receipt-only L2 snapshot may initialize state. Only a timed incremental update can
// timestamp a depth measurement. A new baseline, invalid update or restart separates histories.
export const prepareBook = (stream, decisionAt) => {
  if (stream.reason) return { samples: [], reason: stream.reason };
  const rows = stream.rows.filter((row) => row.kind === 'depth').sort(inReceiptOrder);
  const book = createCoinbaseOrderBook();
  let samples = [];
  let reason = 'missing_depth_snapshot';
  let seededAt = null;
  let lastReceipt = null;
  let previousSequence = null;
  const latestSeed = rows.findLastIndex((row) => !row.changes);
  for (const row of rows.slice(Math.max(0, latestSeed))) {
    const seed = !row.changes;
    if (seed) {
      samples = [];
      previousSequence = null;
      seededAt = row.receivedAt;
    }
    // The batch L2 feed often omits sequence. Its transport cannot prove every update.
    const sequence = row.sequence === null ? null : BigInt(row.sequence);
    if (!seed && previousSequence !== null && sequence !== null && sequence <= previousSequence) {
      samples = [];
      seededAt = null;
      book.reset();
      reason = 'book_sequence_regression';
      continue;
    }
    if (!seed && seededAt === null) continue;
    if (!seed && lastReceipt !== null && row.receivedAt - lastReceipt > 10000) {
      samples = [];
      seededAt = null;
      book.reset();
      reason = 'stale_depth_baseline';
      continue;
    }
    const message = seed
      ? {
          type: 'snapshot',
          bids: row.bids.map((level) => [String(level.price), String(level.size)]),
          asks: row.asks.map((level) => [String(level.price), String(level.size)]),
        }
      : {
          type: 'l2update',
          time: new Date(row.eventAt).toISOString(),
          changes: row.changes.map((level) => [
            level.side,
            String(level.price),
            String(level.size),
          ]),
        };
    const error = book.apply(message, row.receivedAt);
    if (error) {
      samples = [];
      seededAt = null;
      reason = 'invalid_depth_history';
      continue;
    }
    previousSequence = sequence;
    lastReceipt = row.receivedAt;
    if (row.eventAt === null) {
      reason = 'missing_timed_depth_update';
      continue;
    }
    if (row.eventAt < decisionAt - 315000) continue;
    const measurement = book.getSnapshot(row.receivedAt);
    if (measurement.available && row.eventAt >= seededAt) {
      const previous = samples.at(-1);
      // A long silent period cannot support a path-dependent depletion/replenishment rate.
      if (previous && row.eventAt - previous.eventAt > 10000) samples = [];
      samples.push({
        eventAt: row.eventAt,
        receivedAt: row.receivedAt,
        availableAt: row.availableAt,
        depth: measurement.depth,
        spreadBps: measurement.spreadBps,
        midpoint: measurement.midpoint,
      });
      reason = null;
    }
  }
  const latest = samples.at(-1);
  if (latest && Math.max(decisionAt - latest.eventAt, decisionAt - latest.receivedAt) > 10000)
    reason = 'stale_depth';
  return { samples, reason };
};

export const measureDepth = (book, startAt, endAt) => {
  if (book.reason) return unavailable(book.reason);
  const last = book.samples.findLast((sample) => sample.eventAt <= endAt);
  if (!last || endAt - last.eventAt > 10000) return unavailable('stale_depth');
  const baseline = book.samples.findLast((sample) => sample.eventAt <= startAt);
  let changes = unavailable('missing_depth_baseline');
  if (baseline && startAt - baseline.eventAt <= 10000 && baseline !== last) {
    const seconds = (endAt - startAt) / 1000;
    const rates = {
      bidDepletionBtcPerSecond: 0,
      bidReplenishmentBtcPerSecond: 0,
      askDepletionBtcPerSecond: 0,
      askReplenishmentBtcPerSecond: 0,
    };
    let previous = baseline;
    for (const sample of book.samples) {
      if (sample.eventAt <= startAt || sample.eventAt > endAt) continue;
      for (const side of ['bid', 'ask']) {
        const change = sample.depth[10][side + 'Btc'] - previous.depth[10][side + 'Btc'];
        const name = side + (change < 0 ? 'Depletion' : 'Replenishment') + 'BtcPerSecond';
        rates[name] += Math.abs(change) / seconds;
      }
      previous = sample;
    }
    changes = {
      available: true,
      reason: null,
      bandBps: 10,
      definition: 'gross-side-depth-changes-in-moving-midpoint-band',
      startEventAt: baseline.eventAt,
      endEventAt: last.eventAt,
      bidChangeBtc: last.depth[10].bidBtc - baseline.depth[10].bidBtc,
      askChangeBtc: last.depth[10].askBtc - baseline.depth[10].askBtc,
      imbalanceChange:
        last.depth[10].imbalance !== null && baseline.depth[10].imbalance !== null
          ? last.depth[10].imbalance - baseline.depth[10].imbalance
          : null,
      ...rates,
    };
  }
  return {
    available: true,
    reason: null,
    quality: 'observed',
    eventAt: last.eventAt,
    receivedAt: last.receivedAt,
    bands: last.depth,
    spreadBps: last.spreadBps,
    midpoint: last.midpoint,
    changes,
  };
};

export const measureFuturesInterest = (stream, startAt, endAt) => {
  if (stream.reason) return unavailable(stream.reason);
  const rows = stream.rows.filter((row) => row.kind === 'openInterest');
  const first = rows.findLast((row) => row.eventAt <= startAt);
  const last = rows.findLast((row) => row.eventAt <= endAt);
  if (!first || !last || first.eventAt === last.eventAt)
    return unavailable('missing_distinct_oi_endpoints');
  if (startAt - first.eventAt > 5000 || endAt - last.eventAt > 5000)
    return unavailable('stale_oi_endpoint');
  const base = Number(first.openInterest);
  const changeBtc = Number(last.openInterest) - base;
  return {
    available: true,
    reason: null,
    quality: 'observed',
    startEventAt: first.eventAt,
    endEventAt: last.eventAt,
    startBtc: base,
    endBtc: Number(last.openInterest),
    changeBtc,
    changeFraction: base ? changeBtc / base : null,
  };
};

export const measureLiquidations = (stream, tape, startAt, endAt) => {
  const reason = tape.rangeReason(startAt, endAt);
  if (reason) return unavailable(reason);
  const events = stream.rows.filter((row) => row.kind === 'liquidation');
  const seconds = (endAt - startAt) / 1000;
  const rate = (start, end) => {
    const rows = events.filter((row) => row.eventAt > start && row.eventAt <= end);
    if (!rows.length) return unavailable('no_venue_liquidation_reports');
    if (rows.some((row) => !['long', 'short'].includes(row.positionSide)))
      return unavailable('unknown_liquidated_position_side');
    const longBtc = rows.reduce(
      (sum, row) => sum + (row.positionSide === 'long' ? Number(row.size) : 0),
      0,
    );
    const shortBtc = rows.reduce(
      (sum, row) => sum + (row.positionSide === 'short' ? Number(row.size) : 0),
      0,
    );
    return {
      available: true,
      reason: null,
      count: rows.length,
      longBtc,
      shortBtc,
      longBtcPerSecond: longBtc / seconds,
      shortBtcPerSecond: shortBtc / seconds,
    };
  };
  const current = rate(startAt, endAt);
  if (!current.available) return current;
  const priorStart = startAt - seconds * 1000;
  const priorReason = tape.rangeReason(priorStart, startAt);
  const prior = priorReason ? unavailable(priorReason) : rate(priorStart, startAt);
  const acceleration = prior.available
    ? {
        available: true,
        reason: null,
        longBtcPerSecondSquared: (current.longBtcPerSecond - prior.longBtcPerSecond) / seconds,
        shortBtcPerSecondSquared: (current.shortBtcPerSecond - prior.shortBtcPerSecond) / seconds,
      }
    : prior;
  return { ...current, quality: 'observed', scope: 'venue-reported', acceleration };
};
