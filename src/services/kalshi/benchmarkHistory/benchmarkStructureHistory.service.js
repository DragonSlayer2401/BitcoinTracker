import 'server-only';
import { fetchKalshiBenchmark } from '../kalshi.service';
import { fetchBenchmarkHistory } from './benchmarkHistory.service';

const minute = 60_000;
const hour = 60 * minute;
const hourStart = (time) => Math.floor(time / hour) * hour;
const minuteStart = (time) => Math.ceil(time / minute) * minute - minute;

// Neither flattened feed identifies the amendment behind two different prices.
// A conflict remains a dispute regardless of publication order.
const addPoint = (points, { time, price }, receipt, now) => {
  if (
    !Number.isSafeInteger(receipt) ||
    receipt > now ||
    !Number.isSafeInteger(time) ||
    time <= 0 ||
    time % 1000 ||
    time > receipt ||
    !Number.isFinite(price) ||
    price <= 0
  )
    return;
  const prior = points.get(time);
  points.set(time, {
    price: prior && prior.price !== price ? null : price,
    receivedAt: Math.max(prior?.receivedAt ?? 0, receipt),
  });
};

const appendCoverage = (coverage, startAt, receivedAt) => {
  const prior = coverage.at(-1);
  if (prior?.endAt === startAt && prior.receivedAt === receivedAt) prior.endAt += minute;
  else coverage.push({ startAt, endAt: startAt + minute, receivedAt });
};

export const fetchBenchmarkStructureHistory = async ({
  loadHistory = fetchBenchmarkHistory,
  loadLive = fetchKalshiBenchmark,
  now = Date.now,
} = {}) => {
  const [archive, live] = await Promise.all([loadHistory({ hours: 4 }, true), loadLive()]);
  const receivedAt = now();
  const pages = new Map(archive.pages.map((page) => [page.startsAt, page.receivedAt]));
  const points = new Map();
  for (const sample of archive.samples) {
    addPoint(points, sample, pages.get(hourStart(sample.time)), receivedAt);
  }
  if (['live', 'stale'].includes(live.status)) {
    for (const sample of live.samples) addPoint(points, sample, live.receivedAt, receivedAt);
  }

  // Each minute has a producer vintage. Refreshing only its closing second or
  // one cached hour cannot make the other underlying prices newly verified.
  const bars = new Map();
  const disputes = new Map();
  for (const [time, point] of [...points].sort(([a], [b]) => a - b)) {
    const start = minuteStart(time);
    if (point.price === null) {
      disputes.set(start, Math.max(disputes.get(start) ?? 0, point.receivedAt));
      continue;
    }
    const bar = bars.get(start) ?? {
      time: start,
      open: point.price,
      high: point.price,
      low: point.price,
      close: point.price,
      volume: null,
      receivedAt: point.receivedAt,
      count: 0,
    };
    bar.high = Math.max(bar.high, point.price);
    bar.low = Math.min(bar.low, point.price);
    bar.close = point.price;
    bar.receivedAt = Math.min(bar.receivedAt, point.receivedAt);
    bar.count++;
    bars.set(start, bar);
  }
  const minutes = [];
  let historicalCount = 0;
  for (const { count, ...bar } of bars.values()) {
    if (count !== 60) continue;
    minutes.push(bar);
    if (bar.time >= archive.startsAt && bar.time < archive.endsAt) historicalCount++;
  }

  const coverage = [];
  for (let start = archive.startsAt; start < archive.endsAt; start += minute) {
    const pageReceipt = pages.get(hourStart(start));
    const edge = start + minute;
    // BRTI uses (start,end], while an archived hour contains [start,end).
    // Its last minute needs the next page or a live measurement at the edge.
    const edgeReceipt =
      edge % hour === 0 ? (points.get(edge)?.receivedAt ?? pages.get(edge)) : pageReceipt;
    const vintage =
      disputes.get(start) ??
      (pageReceipt && edgeReceipt ? Math.min(pageReceipt, edgeReceipt) : null);
    if (vintage) appendCoverage(coverage, start, vintage);
  }
  const status =
    archive.status === 'available' && historicalCount < (archive.endsAt - archive.startsAt) / minute
      ? 'partial'
      : archive.status;
  return { sourceId: 'cf-brti', status, receivedAt, coverage, minutes };
};
