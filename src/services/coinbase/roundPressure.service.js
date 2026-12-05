import 'server-only';
import WebSocket from 'ws';
import { createCoinbaseStream } from './stream/coinbaseStream.service';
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
    if (!latest || latest.capturedAt > cutoff) return null;
    const current = cutoff - latest.capturedAt <= 5000;
    return {
      definition: pressureDefinition,
      source: 'coinbase-btc-usd',
      capturedAt: latest.capturedAt,
      reason: current ? latest.reason : 'Coinbase feed snapshot is stale.',
      depth: current ? latest.depth : null,
      windows: [...windows.values()].filter(
        (row) => row.startAt >= from && row.endAt <= through && row.availableAt <= cutoff,
      ),
    };
  };
  return { accept, read };
};

let active = null;
export const startRoundPressureCapture = () => {
  if (!active) {
    const capture = createRoundPressureCapture();
    const feed = createCoinbaseStream({
      captureExecutions: true,
      onUpdate: capture.accept,
      WebSocketImpl: 'WebSocket' in globalThis ? globalThis.WebSocket : WebSocket,
    });
    active = { capture, feed, owners: 0 };
    feed.start();
  }
  const owner = active;
  owner.owners++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--owner.owners === 0) {
      owner.feed.stop();
      active = null;
    }
  };
};

export const readRoundPressure = (...args) => active?.capture.read(...args) ?? null;
