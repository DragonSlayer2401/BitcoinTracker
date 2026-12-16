import 'server-only';
import WebSocket from 'ws';
import { createCoinbaseStream } from './stream/coinbaseStream.service';
import { createDerivativesStream } from '../derivatives/derivativesStream.service';
import {
  pressureDefinition,
  pressureIntervalMs as bucketMs,
  pressureThresholdBps,
} from '@/features/MarketData/utils/marketPressure.utils';

// Fixed before prospective collection. Each completed return is compared with the
// preceding twelve uninterrupted returns of the same duration on the same tape.
const baselineCount = 12;
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const validBucket = (row) =>
  Number.isSafeInteger(row?.startAt) &&
  row.startAt > 0 &&
  row.startAt % bucketMs === 0 &&
  row.endAt === row.startAt + bucketMs &&
  [row.startPrice, row.endPrice].every((value) => Number.isFinite(value) && value > 0) &&
  [row.buyBtc, row.sellBtc].every(nonnegative) &&
  Number.isSafeInteger(row.tradeCount) &&
  row.tradeCount >= 0;
const moveBps = (row) => Math.log(row.endPrice / row.startPrice) * 10_000;

export const createRoundPressureCapture = () => {
  const windows = new Map();
  let latest = null;
  let derivatives = null;
  // Keep the venue's clock separate. No USDT price is substituted for BTC-USD.
  const acceptDerivatives = (snapshot) => {
    const { source, symbol, status, asOf, quality, windows, liquidations } = snapshot;
    derivatives =
      status === 'live' && quality?.available
        ? {
            source,
            symbol,
            status,
            asOf,
            quality: {
              available: true,
              lastTradeAt: quality.lastTradeAt,
              lastLiquidationAt: quality.lastLiquidationAt,
            },
            windows: { 60: windows[60] },
            liquidations: {
              available: liquidations.available,
              windows: { 60: liquidations.windows[60] },
            },
          }
        : null;
  };
  const accept = ({ flow, quality, liquidity, status }) => {
    const impact = flow?.impact;
    const capturedAt = impact?.asOf;
    if (!Number.isSafeInteger(capturedAt) || capturedAt <= 0) return;
    if (latest && capturedAt < latest.capturedAt) return;
    for (const end of windows.keys()) if (end <= capturedAt - 3_600_000) windows.delete(end);
    const band = liquidity?.depth?.[10];
    const depth =
      liquidity?.available &&
      Number.isSafeInteger(liquidity.snapshotAt) &&
      liquidity.snapshotAt <= capturedAt &&
      capturedAt - liquidity.snapshotAt <= 5000 &&
      (liquidity.eventAt == null || liquidity.eventAt <= capturedAt) &&
      band &&
      [band.bidBtc, band.askBtc].every(nonnegative)
        ? {
            receivedAt: liquidity.snapshotAt,
            eventAt: liquidity.eventAt ?? null,
            basisPoints: 10,
            bidBtc: band.bidBtc,
            askBtc: band.askBtc,
          }
        : null;
    latest = { capturedAt, depth, reason: quality?.reason ?? null };
    if (
      !['live', 'warming'].includes(status) ||
      !impact.available ||
      impact.bucketSeconds !== 15 ||
      !Number.isSafeInteger(impact.confirmedThrough) ||
      impact.confirmedThrough > capturedAt
    )
      return;
    const rows = impact.samples;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!validBucket(row) || row.endAt > impact.confirmedThrough) continue;
      const prior = windows.get(row.endAt);
      if (prior && prior.thresholdBps !== null) continue;
      const history = rows.slice(Math.max(0, i - baselineCount), i);
      const full =
        history.length === baselineCount &&
        history.every(
          (bar, index) =>
            validBucket(bar) && bar.startAt === row.startAt - (baselineCount - index) * bucketMs,
        );
      if (prior && !full) continue;
      const baselineRmsBps = full
        ? Math.sqrt(history.reduce((sum, bar) => sum + moveBps(bar) ** 2, 0) / baselineCount)
        : null;
      windows.set(row.endAt, {
        ...row,
        availableAt: capturedAt,
        moveBps: moveBps(row),
        baselineRmsBps,
        thresholdBps: full ? pressureThresholdBps(baselineRmsBps) : null,
        depth: Math.abs((depth?.receivedAt ?? 0) - row.endAt) <= 5000 ? depth : null,
      });
    }
  };
  const read = (cutoff, from = cutoff - 90_000, through = cutoff) => {
    const context =
      derivatives && derivatives.asOf <= cutoff && cutoff - derivatives.asOf <= 5000
        ? { derivatives }
        : null;
    if (!latest || latest.capturedAt > cutoff)
      return context && { ...context, capturedAt: derivatives.asOf };
    const current = cutoff - latest.capturedAt <= 5000;
    return {
      definition: pressureDefinition,
      source: 'coinbase-btc-usd',
      capturedAt: latest.capturedAt,
      ...context,
      reason: current ? latest.reason : 'Coinbase feed snapshot is stale.',
      depth: current ? latest.depth : null,
      windows: [...windows.values()].filter(
        (row) => row.startAt >= from && row.endAt <= through && row.availableAt <= cutoff,
      ),
    };
  };
  return { accept, acceptDerivatives, read };
};

// Next's recorder and heartbeat can load distinct copies of this server
// module. Share the owner within one process, including during a hot reload.
const pressureOwner = Symbol.for('bitcointracker.roundPressure.v2');
export const startRoundPressureCapture = () => {
  if (!process[pressureOwner]) {
    const capture = createRoundPressureCapture();
    const feed = createCoinbaseStream({
      captureExecutions: true,
      onUpdate: capture.accept,
      WebSocketImpl: 'WebSocket' in globalThis ? globalThis.WebSocket : WebSocket,
    });
    const futures = createDerivativesStream({
      onUpdate: capture.acceptDerivatives,
      WebSocketImpl: 'WebSocket' in globalThis ? globalThis.WebSocket : WebSocket,
    });
    process[pressureOwner] = { capture, feed, futures, owners: 0 };
    feed.start();
    futures.start();
  }
  const owner = process[pressureOwner];
  owner.owners++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--owner.owners === 0) {
      owner.feed.stop();
      owner.futures.stop();
      delete process[pressureOwner];
    }
  };
};

export const readRoundPressure = (...args) => process[pressureOwner]?.capture.read(...args) ?? null;
