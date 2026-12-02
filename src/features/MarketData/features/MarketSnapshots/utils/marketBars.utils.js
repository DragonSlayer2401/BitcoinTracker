import { compareText } from './marketObservations.utils';

export const marketIntervals = [5, 15, 30, 60, 180, 300, 900, 3600];
const heartbeatLimitMs = 5000;
export const compareEventTime = (left, right) =>
  left.eventAt - right.eventAt ||
  compareText(
    left.eventTimeNanoseconds ?? String(left.eventAt) + '000000',
    right.eventTimeNanoseconds ?? String(right.eventAt) + '000000',
  ) ||
  compareText(left.kind, right.kind) ||
  (left.kind === 'trade' &&
  right.kind === 'trade' &&
  left.sourceId === 'coinbase-btc-usd' &&
  right.sourceId === left.sourceId
    ? BigInt(left.tradeId) < BigInt(right.tradeId)
      ? -1
      : BigInt(left.tradeId) > BigInt(right.tradeId)
        ? 1
        : 0
    : 0) ||
  left.availableAt - right.availableAt ||
  compareText(left.id, right.id);

const streamId = (row) => JSON.stringify([row.recordingId, row.connectionId]);
const append = (groups, key, value) => {
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(value);
};

// A Coinbase heartbeat reports the last trade ID, including quiet periods. Verify every
// intervening execution in the same recording and connection; counters alone cannot prove a bar.
export const getTradeCoverage = (rows) => {
  const streams = new Map();
  const gaps = new Map();
  for (const row of rows) {
    if (row.sourceId !== 'coinbase-btc-usd') continue;
    if (row.kind === 'gap' && row.reason !== 'missing_source_timestamp')
      append(gaps, row.recordingId, row);
    if (
      ['heartbeat', 'trade'].includes(row.kind) &&
      row.connectionId != null &&
      row.receiptKind === 'per-message'
    )
      append(streams, streamId(row), row);
  }
  const coverage = new Map();
  for (const [key, events] of streams) {
    const orderedTrades = events.filter((row) => row.kind === 'trade');
    const trades = new Map(orderedTrades.map((row) => [row.tradeId, row]));
    const markers = events.filter((row) => row.kind === 'heartbeat');
    const breaks = gaps.get(events[0].recordingId) ?? [];
    const spans = [];
    let tradeCursor = 0;
    for (let index = 1; index < markers.length; index += 1) {
      const left = markers[index - 1];
      const right = markers[index];
      const first = BigInt(left.tradeId);
      const last = BigInt(right.tradeId);
      // A delayed heartbeat can contradict executions already observed in its own time span.
      // Such a marker cannot prove either the high/low of a traded bar or a measured zero.
      while (
        tradeCursor < orderedTrades.length &&
        orderedTrades[tradeCursor].eventAt <= left.eventAt
      )
        tradeCursor += 1;
      let contradictsMarker = false;
      while (
        tradeCursor < orderedTrades.length &&
        orderedTrades[tradeCursor].eventAt < right.eventAt
      ) {
        const id = BigInt(orderedTrades[tradeCursor].tradeId);
        if (id <= first || id > last) contradictsMarker = true;
        tradeCursor += 1;
      }
      if (
        right.eventAt <= left.eventAt ||
        right.eventAt - left.eventAt > heartbeatLimitMs ||
        right.receivedAt < left.receivedAt ||
        first > last ||
        contradictsMarker ||
        last - first > BigInt(trades.size) ||
        breaks.some(
          (gap) => gap.availableAt >= left.availableAt && gap.availableAt <= right.availableAt,
        )
      )
        continue;
      let availableAt = Math.max(left.availableAt, right.availableAt);
      let complete = true;
      for (let id = first + 1n; id <= last; id += 1n) {
        const trade = trades.get(id.toString());
        if (!trade || trade.eventAt < left.eventAt || trade.eventAt > right.eventAt) {
          complete = false;
          break;
        }
        availableAt = Math.max(availableAt, trade.availableAt);
      }
      if (complete) spans.push({ startAt: left.eventAt, endAt: right.eventAt, availableAt });
    }
    coverage.set(key, spans);
  }
  return coverage;
};

// Return the first available proof covering the complete source-time interval. A heartbeat at
// the opening instant cannot prove trades earlier within that same timestamp.
export const getProof = (spans, startAt, endAt) => {
  let coveredThrough = null;
  let availableAt = null;
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (spans[middle].endAt < startAt) lo = middle + 1;
    else hi = middle;
  }
  for (let index = lo; index < spans.length; index += 1) {
    const span = spans[index];
    if (span.endAt < startAt) continue;
    if (span.startAt >= endAt) break;
    if (coveredThrough === null && span.startAt >= startAt) return null;
    if (coveredThrough !== null && span.startAt > coveredThrough) return null;
    coveredThrough = span.endAt;
    availableAt = Math.max(availableAt ?? 0, span.availableAt);
    if (coveredThrough >= endAt) return availableAt;
  }
  return null;
};

const getBar = ({
  rows,
  sourceId,
  recordingId,
  connectionId,
  instrument,
  currency,
  construction,
  startAt,
  intervalSeconds,
  decisionAt,
  proofAt,
}) => {
  const endAt = startAt + intervalSeconds * 1000;
  const isIndex = construction === 'index-seconds';
  const isTape = construction === 'executions';
  const expectedSampleCount = isTape ? null : isIndex ? intervalSeconds : intervalSeconds / 60;
  const hasCoverage = isTape ? proofAt !== null : rows.length === expectedSampleCount;
  const state = endAt > decisionAt ? 'forming' : hasCoverage ? 'complete' : 'partial';
  const pricesAvailable = rows.length > 0 && (!isTape || hasCoverage);
  let high = null;
  let low = null;
  let volume = isIndex || (isTape && !hasCoverage) ? null : 0;
  let availableAt = proofAt;
  for (const row of rows) {
    availableAt = Math.max(availableAt ?? 0, row.availableAt);
    if (!pricesAvailable) continue;
    high = Math.max(high ?? -Infinity, Number(row.high ?? row.price));
    low = Math.min(low ?? Infinity, Number(row.low ?? row.price));
    if (!isIndex) volume += Number(row.volume ?? row.size);
  }
  return {
    sourceId,
    instrument,
    currency,
    recordingId,
    connectionId,
    construction,
    intervalSeconds,
    startAt,
    endAt,
    boundary: isIndex ? '(start,end]' : '[start,end)',
    state,
    reason:
      isTape && !hasCoverage
        ? 'unproven_trade_continuity'
        : state === 'forming'
          ? 'interval_open'
          : !hasCoverage
            ? 'missing_samples'
            : rows.length === 0
              ? 'measured_zero_trades'
              : null,
    open: pricesAvailable ? Number(rows[0].open ?? rows[0].price) : null,
    high,
    low,
    close: pricesAvailable ? Number(rows.at(-1).close ?? rows.at(-1).price) : null,
    volume,
    volumeUnit: isIndex ? null : 'BTC',
    sampleCount: rows.length,
    expectedSampleCount,
    firstEventAt: rows[0]?.eventAt ?? null,
    lastEventAt: rows.at(-1)?.eventAt ?? null,
    availableAt,
    revisionCutoff: decisionAt,
  };
};

export const buildMarketBars = (rows, startAt, decisionAt) => {
  const bars = Object.fromEntries(marketIntervals.map((interval) => [interval, []]));
  const coverage = getTradeCoverage(rows);
  for (const intervalSeconds of marketIntervals) {
    const width = intervalSeconds * 1000;
    const groups = new Map();
    const ensureBucket = (row, construction, bucketAt) => {
      const recordingId = construction === 'executions' ? row.recordingId : null;
      const key = JSON.stringify([
        construction,
        bucketAt,
        recordingId,
        construction === 'executions' ? row.connectionId : null,
      ]);
      if (!groups.has(key))
        groups.set(key, {
          rows: [],
          sourceId: row.sourceId,
          recordingId,
          instrument: row.instrument,
          currency: row.currency,
          construction,
          startAt: bucketAt,
          connectionId: construction === 'executions' ? (row.connectionId ?? null) : null,
          intervalSeconds,
          decisionAt,
          proofAt: null,
        });
      return groups.get(key);
    };
    for (const row of rows) {
      if (row.eventAt < startAt || row.eventAt > decisionAt) continue;
      if (row.kind === 'reference') {
        const bucketAt = (Math.ceil(row.eventAt / width) - 1) * width;
        if (bucketAt + width > startAt) ensureBucket(row, 'index-seconds', bucketAt).rows.push(row);
      } else if (row.kind === 'candle' && intervalSeconds >= 60 && row.startAt >= startAt) {
        ensureBucket(row, 'native-minutes', Math.floor(row.startAt / width) * width).rows.push(row);
      } else if (row.kind === 'trade' && row.sourceId === 'coinbase-btc-usd') {
        ensureBucket(row, 'executions', Math.floor(row.eventAt / width) * width).rows.push(row);
      }
    }
    // Quiet intervals exist only when original heartbeat endpoints and the contiguous tape prove them.
    for (const [key, spans] of coverage) {
      const [recordingId, connectionId] = JSON.parse(key);
      const source = {
        sourceId: 'coinbase-btc-usd',
        recordingId,
        connectionId,
        instrument: 'BTC-USD',
        currency: 'USD',
      };
      for (const span of spans) {
        for (
          let bucketAt = Math.floor(Math.max(startAt, span.startAt) / width) * width;
          bucketAt < Math.min(decisionAt, span.endAt);
          bucketAt += width
        ) {
          ensureBucket(source, 'executions', bucketAt);
        }
      }
    }
    for (const group of groups.values()) {
      if (group.construction === 'executions' && group.startAt >= startAt) {
        group.proofAt = getProof(
          coverage.get(streamId(group)) ?? [],
          group.startAt,
          Math.min(group.startAt + width, decisionAt),
        );
      }
      bars[intervalSeconds].push(getBar(group));
    }
    bars[intervalSeconds].sort(
      (a, b) =>
        a.startAt - b.startAt ||
        compareText(a.construction, b.construction) ||
        compareText(a.recordingId ?? '', b.recordingId ?? ''),
    );
  }
  return bars;
};
