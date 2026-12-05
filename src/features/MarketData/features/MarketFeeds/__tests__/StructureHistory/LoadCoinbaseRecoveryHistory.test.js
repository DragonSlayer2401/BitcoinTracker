/** @jest-environment node */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCoinbaseRecoveryHistory } from '@/services/coinbase/coinbaseRecoveryHistory.service';
import { getRecoveryHistoryCacheConfiguration } from '@/services/marketHistory/recoveryHistoryCache.repository';
import {
  createCoinbaseCandleRangeReader,
  fetchCoinbaseRecoveryCandles,
} from '@/services/coinbase/coinbase.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';

const recovery = (reader = createCoinbaseCandleRangeReader()) =>
  createCoinbaseRecoveryHistory({
    openCache: null,
    load: (from, until) => fetchCoinbaseRecoveryCandles(from, until, reader),
  });

jest.mock('server-only', () => ({}));
const hour = 3_600_000;
const minute = 60_000;
it('restores history beside a relative file database across server processes', () => {
  const { url } = getRecoveryHistoryCacheConfiguration({
    KALSHI_RATE_LIMIT_DATABASE_URL: 'file:./public-cache/limiter.db',
  });
  expect(fileURLToPath(url)).toEqual(path.resolve('public-cache', 'coinbase-recovery-cache.db'));
});
const end = Date.UTC(2026, 11, 5, 7);
const tuple = (time, close = 102, volume = 3) => [time / 1000, 98, 104, 99, close, volume];
const queryRange = (url) => {
  const request = new URL(url);
  expect(request.origin).toBe('https://api.exchange.coinbase.com');
  expect(request.pathname).toBe('/products/BTC-USD/candles');
  expect(request.searchParams.get('granularity')).toBe('60');
  return [
    Date.parse(request.searchParams.get('start')),
    Date.parse(request.searchParams.get('end')),
  ];
};
afterEach(() => jest.restoreAllMocks());

it('shares public range requests, preserves candle extrema and their actual receipt, and resumes older pages only when requested', async () => {
  let at = end + 45_000;
  const initial = at;
  jest.spyOn(Date, 'now').mockImplementation(() => at);
  const fetch = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const [from, until] = queryRange(url);
    expect((until - from) / minute).toBeLessThanOrEqual(240);
    at++;
    return Response.json(
      Array.from({ length: (until - from) / minute }, (_, i) => tuple(from + i * minute)),
    );
  });
  const service = recovery();
  await Promise.all([service.refresh(), service.refresh()]);
  expect(fetch).toHaveBeenCalledTimes(3);
  const snapshot = service.read(at);
  expect(snapshot).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    intervalSeconds: 60,
    completedHours: 12,
    status: 'ready',
  });
  const page = snapshot.pages[0];
  expect(page).toMatchObject({
    startsAt: end - hour,
    endsAt: end,
    receivedAt: initial + 1,
    availableAt: initial + 1,
  });
  expect(page.minutes[0]).toEqual({
    time: end - hour,
    low: 98,
    high: 104,
    open: 99,
    close: 102,
    volume: 3,
  });
  expect(service.read(initial).pages).toHaveLength(0);
  expect(service.read(initial + 1).pages).toHaveLength(4);
  await service.refresh();
  expect(service.read(at).pages[0]).toBe(page);
  await service.refresh(168);
  expect(service.read(at, 168).completedHours).toBe(24);
  expect(fetch).toHaveBeenCalledTimes(6);
  await expect(service.refresh(673)).rejects.toThrow('range');
});

it('omits empty intervals, flags conflicting or malformed buckets, and ignores the response outside the requested bounds', async () => {
  const at = end + minute;
  jest.spyOn(Date, 'now').mockReturnValue(at);
  jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const [from, until] = queryRange(url);
    return Response.json([
      tuple(from - minute),
      tuple(from),
      tuple(from),
      tuple(from + minute),
      tuple(from + minute, 103),
      tuple(from + 2 * minute, 105),
      tuple(from + 3 * minute, 102, 0),
      tuple(from + 5 * minute),
      tuple(until),
    ]);
  });
  const service = recovery();
  await service.refresh();
  const result = service.read(at);
  expect(result.status).toBe('partial');
  const page = result.pages.find((item) => item.startsAt === end - 4 * hour);
  expect(page.minutes.map((row) => row.time)).toEqual([page.startsAt, page.startsAt + 5 * minute]);
  expect(page.conflicts).toEqual([1, 2, 3].map((i) => page.startsAt + i * minute));
  expect(page.minutes).toHaveLength(2);
});

it('backs off Coinbase public history after a rate limit', async () => {
  let at = end + minute;
  jest.spyOn(Date, 'now').mockImplementation(() => at);
  const fetch = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
    .mockImplementation(async (url) => {
      const [from] = queryRange(url);
      return Response.json([tuple(from)]);
    });
  const history = recovery();
  await history.refresh();
  expect(history.read(at)).toMatchObject({
    status: 'unavailable',
    reason: 'Coinbase historical requests are waiting for the public rate limit.',
  });
  at += 119_999;
  await history.refresh();
  expect(fetch).toHaveBeenCalledTimes(1);
  at++;
  await history.refresh();
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(history.read(at).availableHours).toBe(3);
});

it('coalesces the same twelve hours with chart structure without refreshing cached receipt times', async () => {
  let at = end + 2000;
  jest.spyOn(Date, 'now').mockImplementation(() => at);
  const fetch = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const [from, until] = queryRange(url);
    at += 100;
    return Response.json(
      Array.from({ length: (until - from) / minute }, (_, i) => tuple(from + i * minute)),
    );
  });
  const reader = createCoinbaseCandleRangeReader();
  const history = recovery(reader);
  const [chart] = await Promise.all([fetchCoinbaseStructureHistory(history), history.refresh()]);
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const { startAt, receivedAt } of chart.coverage)
    expect(history.read(at).pages.find((page) => page.startsAt === startAt).receivedAt).toBe(
      receivedAt,
    );
  const refresh = jest.fn();
  const restore = jest.fn();
  const revisit = await fetchCoinbaseStructureHistory({ ...history, refresh, restore });
  expect(revisit).toEqual(chart);
  expect(refresh).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
});
