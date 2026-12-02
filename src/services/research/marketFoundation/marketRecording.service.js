import { createRecordingRepository } from '../../recording/recording.repository';
import { createHash } from 'node:crypto';
import { createDerivativesStream } from '../../derivatives/derivativesStream.service';
import { parseCandles } from '../../coinbase/coinbase.service';
import { isMarketTime } from './marketInventory.service';
import { buildMarketSnapshot } from '../../../features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';

const schemaVersion = 'bitcoin-market-raw-v1';
export const marketRecordingRepository = createRecordingRepository({
  recordingVersion: schemaVersion,
  directoryVersion: 'bitcoin-market-raw-directory-v1',
  manifestVersion: 'bitcoin-market-raw-manifest-v1',
  markerName: '.market-recording-directory.json',
  lockName: '.market-recording.lock',
  errorPrefix: 'MARKET_RECORDING',
  archiveLabel: 'market recording',
});
const sources = ['coinbase-btc-usd', 'bybit-btcusdt'];

/** Capture only when called explicitly. The bounded queue closes the capture as incomplete on overflow or I/O loss. */
export const recordMarketSource = async ({
  sourceId,
  directory,
  durationMs,
  maxBytes,
  signal,
  onSnapshot,
  now = Date.now,
  fetchImpl = globalThis.fetch,
  createStream = createDerivativesStream,
}) => {
  if (
    !sources.includes(sourceId) ||
    !Number.isSafeInteger(durationMs) ||
    durationMs < 1 ||
    durationMs > 2_147_483_647 ||
    !directory
  )
    throw new TypeError(
      'Choose a public source, a recording directory and a bounded positive duration.',
    );
  const store = await marketRecordingRepository.createStore({ directory, maxBytes, now });
  let ordinal = 0,
    pendingCount = 0,
    pendingBytes = 0,
    failure = null,
    chain = Promise.resolve();
  let lastAt = null,
    previousAt = null,
    stopAt = null,
    truncatedThrough = null;
  const observed = [];
  const controller = new AbortController();
  const terminate = () => controller.abort();
  const fail = (error) => {
    failure ??= error;
    terminate();
  };
  const capture = (row) => {
    if (failure) return;
    const bytes = Buffer.byteLength(JSON.stringify(row));
    if (pendingCount >= 2000 || pendingBytes + bytes > 32 * 1024 * 1024) {
      fail(new Error('Raw recording queue limit reached.'));
      return;
    }
    const record = { schemaVersion, sourceId, ordinal: ++ordinal, ...row };
    pendingCount++;
    pendingBytes += bytes;
    chain = chain
      .then(async () => {
        await store.append(record);
        if (!onSnapshot || row.kind === 'stopped') return;
        if (lastAt !== row.receivedAt) {
          previousAt = lastAt;
          lastAt = row.receivedAt;
        }
        if (
          observed.length > 100000 ||
          (observed.length && observed[0].receivedAt < lastAt - 3610000)
        ) {
          let drop = 0;
          while (drop < observed.length && observed[drop].receivedAt < lastAt - 3610000) drop++;
          if (observed.length - drop > 100000) {
            drop = observed.length - 90000;
            truncatedThrough = observed[drop - 1].receivedAt;
          }
          observed.splice(0, drop);
        }
        for (const row of projectMarketRecord(record, 'market-raw:' + store.captureId, false))
          observed.push(row);
      })
      .catch(fail)
      .finally(() => {
        pendingCount--;
        pendingBytes -= bytes;
      });
  };
  const done = new Promise((resolve) =>
    controller.signal.addEventListener('abort', resolve, { once: true }),
  );
  signal?.addEventListener('abort', terminate, { once: true });
  if (signal?.aborted) terminate();
  const timeout = setTimeout(terminate, durationMs);
  let stream, polling;
  const poll = async () => {
    while (!controller.signal.aborted) {
      const requestAt = now(),
        through = Math.floor(requestAt / 60000) * 60000;
      const url = new URL('https://api.exchange.coinbase.com/products/BTC-USD/candles');
      url.search = new URLSearchParams({
        granularity: '60',
        start: new Date(through - 180 * 60000).toISOString(),
        end: new Date(through).toISOString(),
      }).toString();
      try {
        const response = await fetchImpl(url, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error('upstream_unavailable');
        const payload = await response.text();
        if (payload.length > 1_000_000) throw new Error('response_limit');
        capture({ kind: 'candles', requestAt, receivedAt: now(), payload });
      } catch {
        if (!controller.signal.aborted)
          capture({ kind: 'gap', receivedAt: now(), reason: 'minute_request_failed' });
      }
      if (!controller.signal.aborted) {
        const { setTimeout: sleep } = await import('node:timers/promises');
        await sleep(60000, undefined, { signal: controller.signal }).catch(() => {});
      }
    }
  };
  let manifest;
  try {
    capture({ kind: 'started', receivedAt: now() });
    if (!controller.signal.aborted) {
      if (sourceId === 'bybit-btcusdt') {
        stream = createStream({ now, onCapture: capture });
        stream.start();
      } else polling = poll().catch(fail);
    }
    await done;
  } catch (error) {
    fail(error);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', terminate);
    terminate();
    try {
      stream?.stop();
      await polling;
    } catch (error) {
      fail(error);
    }
    stopAt = now();
    capture({ kind: 'stopped', receivedAt: stopAt });
    await chain;
    manifest = await store.close({ complete: !failure, error: failure });
  }
  if (failure) throw failure;
  if (onSnapshot) {
    const decisionAt = lastAt < stopAt ? lastAt : previousAt;
    const snapshot =
      decisionAt != null && (truncatedThrough === null || truncatedThrough < decisionAt - 3605001)
        ? buildMarketSnapshot({ observations: observed, decisionAt })
        : null;
    onSnapshot({
      decisionAt,
      snapshot,
      reason: snapshot ? null : decisionAt == null ? 'no_pre_stop_cutoff' : 'live_window_limit',
    });
  }
  return manifest;
};

/** The immutable raw frame retains decimal precision, source sequence, IDs and both clocks. */
export const projectMarketRecord = (record, recordingId, synthetic) => {
  const { sourceId, kind, receivedAt, ordinal } = record;
  if (!sources.includes(sourceId) || !isMarketTime(receivedAt))
    throw new Error('invalid_raw_record');
  const base = {
    sourceId,
    recordingId,
    receivedAt,
    availableAt: receivedAt,
    sequence: null,
    instrument: sourceId === 'bybit-btcusdt' ? 'BTCUSDT' : 'BTC-USD',
    currency: sourceId === 'bybit-btcusdt' ? 'USDT' : 'USD',
    provenance: synthetic ? 'synthetic-fixture' : 'original-recording',
    rawRecordId: recordingId + '/' + ordinal,
  };
  const rows = [];
  const add = (kind, eventAt, fields = {}) =>
    rows.push({ ...base, kind, eventAt, id: base.rawRecordId + '/' + rows.length, ...fields });
  if (['started', 'connected', 'stopped', 'gap'].includes(kind)) {
    add('gap', receivedAt, { reason: record.reason ?? 'capture_' + kind });
  } else if (kind === 'candles' && sourceId === 'coinbase-btc-usd') {
    if (!isMarketTime(record.requestAt) || record.requestAt > receivedAt)
      throw new Error('invalid_request_time');
    try {
      for (const candle of parseCandles(JSON.parse(record.payload), receivedAt)) {
        const endAt = candle.time + 60000;
        if (endAt <= record.requestAt)
          add('candle', endAt, {
            startAt: candle.time,
            endAt,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: candle.volume,
            receiptKind: 'batch',
          });
        else add('gap', receivedAt, { reason: 'open_minute_excluded' });
      }
    } catch {
      add('gap', receivedAt, { reason: 'invalid_candle_frame' });
    }
  } else if (kind === 'frame' && sourceId === 'bybit-btcusdt') {
    if (record.subscribed !== true) {
      add('gap', receivedAt, { reason: 'subscription_not_confirmed' });
      return rows;
    }
    // The stream records a rejected frame before its subsequent reconnect notification.
    if (Object.hasOwn(record, 'accepted') && record.accepted !== true) {
      add('gap', receivedAt, { reason: 'invalid_observation' });
      return rows;
    }
    let frame;
    try {
      frame = JSON.parse(record.payload);
    } catch {
      add('gap', receivedAt, { reason: 'invalid_frame' });
      return rows;
    }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      add('gap', receivedAt, { reason: 'invalid_frame' });
      return rows;
    }
    if (frame.op) return rows;
    const number = (value, zero = false) => {
      if (
        typeof value !== 'string' ||
        !/^\d+(?:\.\d+)?$/.test(value) ||
        !Number.isFinite(Number(value)) ||
        (!zero && Number(value) <= 0)
      )
        return null;
      return Number(value);
    };
    if (!isMarketTime(frame.ts) || frame.ts > receivedAt) {
      add('gap', receivedAt, { reason: 'invalid_publisher_clock' });
      return rows;
    }
    if (frame.topic === 'tickers.BTCUSDT' && frame.data?.symbol === 'BTCUSDT') {
      const ticker = frame.data;
      if (
        !['delta', 'snapshot'].includes(frame.type) ||
        ['lastPrice', 'markPrice', 'indexPrice', 'openInterest'].some(
          (key) => ticker[key] != null && number(ticker[key], key === 'openInterest') === null,
        )
      ) {
        add('gap', receivedAt, { reason: 'invalid_ticker' });
        return rows;
      }
      if (ticker.lastPrice != null)
        add('quote', frame.ts, {
          price: number(ticker.lastPrice),
          mark: ticker.markPrice == null ? null : number(ticker.markPrice),
          index: ticker.indexPrice == null ? null : number(ticker.indexPrice),
          sequence: frame.cs ?? null,
        });
      if (ticker.openInterest != null)
        add('openInterest', frame.ts, {
          openInterest: number(ticker.openInterest, true),
          sequence: frame.cs ?? null,
          quantityUnit: 'BTC',
        });
    } else if (['publicTrade.BTCUSDT', 'allLiquidation.BTCUSDT'].includes(frame.topic)) {
      const trade = frame.topic === 'publicTrade.BTCUSDT';
      if (frame.type !== 'snapshot' || !Array.isArray(frame.data) || frame.data.length > 1024) {
        add('gap', receivedAt, { reason: 'invalid_execution_batch' });
        return rows;
      }
      const frameId = trade
        ? null
        : createHash('sha256')
            .update(
              JSON.stringify([
                frame.ts,
                frame.data.map((row) => [row?.s, row?.T, row?.p, row?.v, row?.S]),
              ]),
            )
            .digest('hex');
      for (const [index, entry] of frame.data.entries()) {
        if (
          entry?.s !== 'BTCUSDT' ||
          !isMarketTime(entry.T) ||
          entry.T > frame.ts ||
          !['Buy', 'Sell'].includes(entry.S) ||
          number(entry.p) === null ||
          number(entry.v) === null ||
          (entry.seq != null && (!Number.isSafeInteger(entry.seq) || entry.seq < 0)) ||
          (trade && (typeof entry.i !== 'string' || !entry.i || entry.i.length > 128))
        ) {
          add('gap', receivedAt, { reason: 'invalid_execution' });
          continue;
        }
        if (trade && entry.BT === true) {
          add('gap', receivedAt, { reason: 'negotiated_block_trade' });
          continue;
        }
        const side = entry.S.toLowerCase();
        add(trade ? 'trade' : 'liquidation', entry.T, {
          price: number(entry.p),
          size: number(entry.v),
          sequence: entry.seq ?? null,
          sourcePublishedAt: frame.ts,
          ...(trade
            ? { tradeId: entry.i, side }
            : {
                side,
                positionSide: side === 'buy' ? 'long' : 'short',
                sourceEventId: frameId + '/' + index,
                tradeId: null,
              }),
        });
      }
    }
  } else throw new Error('unsupported_raw_record');
  return rows;
};
