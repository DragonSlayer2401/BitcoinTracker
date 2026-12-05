/** @jest-environment node */
import { GET } from '@/app/api/market/structure-history/route';
import { GET as getRecentCandles } from '@/app/api/market/candles/route';
import { createCoinbaseRecoveryHistory } from '@/services/coinbase/coinbaseRecoveryHistory.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';
import { getStructureRefreshInterval } from '@/services/marketStructureHistory/marketStructureHistory.service';
jest.mock('server-only', () => ({}));
jest.mock('next/server', () => ({
  after: (task) => {
    void task();
  },
}));
jest.mock('@/services/coinbase/coinbaseRecoveryCache.service', () => ({
  ...jest.requireActual('@/services/coinbase/coinbaseRecoveryCache.service'),
  openCoinbaseRecoveryCache: null,
}));
const hour = 3_600_000;
const minute = 60_000;
const end = Date.UTC(2026, 0, 7, 12);
const at = end + minute;

it('rechecks incomplete Coinbase history during the round, including after a failed first read', () => {
  for (const status of [undefined, 'unavailable', 'partial']) {
    expect(getStructureRefreshInterval(status, 'coinbase-btc-usd')).toBe(15_000);
  }
  expect(getStructureRefreshInterval('available', 'coinbase-btc-usd')).toBe(hour);
});
const candle = (time) => [time / 1000, 99, 101, 100, 100, 4];
const request = (source) =>
  new Request('http://localhost/api/market/structure-history?source=' + source);
afterEach(() => jest.restoreAllMocks());

it('retains verified recent Coinbase candles when one minute is disputed or the latest minute is still open', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(at + 2000);
  const conflict = candle(end - minute);
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      Response.json([
        candle(end - 2 * minute),
        conflict,
        [...conflict.slice(0, 4), 101, 4],
        candle(end),
        candle(at),
      ]),
    );
  const result = await getRecentCandles();
  expect(result.status).toBe(200);
  expect((await result.json()).map((row) => row.time)).toEqual([end - 2 * minute, end]);
});

it('serves twelve aligned hours through three bounded spot requests, excludes out-of-range candles and shares a concurrent load', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
  const ranges = [];
  const fetch = jest.spyOn(global, 'fetch').mockImplementation((url) => {
    const query = new URL(url).searchParams;
    expect(query.get('granularity')).toBe('60');
    const start = Date.parse(query.get('start'));
    const stop = Date.parse(query.get('end'));
    expect((stop - start) / minute).toBe(240);
    ranges.push([start, stop]);
    clock.mockReturnValue(at + ranges.length * 1000);
    return Response.json([
      candle(start - minute),
      candle(start),
      candle(stop - minute),
      candle(stop),
    ]);
  });
  const [a, b] = await Promise.all([
    GET(request('coinbase-btc-usd')),
    GET(request('coinbase-btc-usd')),
  ]);
  const batch = await a.json();
  expect(a.status).toBe(200);
  expect(await b.json()).toEqual(batch);
  expect(batch).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    status: 'partial',
    receivedAt: at + 3000,
  });
  expect(batch.coverage).toHaveLength(12);
  const chronological = [...ranges].reverse();
  expect(batch.minutes.map((row) => row.receivedAt)).toEqual(
    chronological.flatMap((_, i) => Array(2).fill(at + (3 - i) * 1000)),
  );
  expect(batch.minutes.map((row) => row.time)).toEqual(
    chronological.flatMap(([start, stop]) => [start, stop - minute]),
  );
  expect(chronological).toEqual([
    [end - 12 * hour, end - 8 * hour],
    [end - 8 * hour, end - 4 * hour],
    [end - 4 * hour, end],
  ]);
  clock.mockReturnValue(at + 15 * minute);
  expect(await (await GET(request('coinbase-btc-usd'))).json()).toEqual(batch);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect((await GET(request('unsupported'))).status).toBe(400);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('keeps verified pattern candles on a later page failure and resumes missing hours after backoff', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
  const history = createCoinbaseRecoveryHistory({ openCache: null });
  const fetch = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json([candle(end - minute)]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(() => Response.json([]));
  const partial = await fetchCoinbaseStructureHistory(history);
  expect(partial).toMatchObject({
    status: 'partial',
    minutes: [{ time: end - minute, receivedAt: at }],
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(at + 61_000);
  const scheduled = [];
  const immediate = await fetchCoinbaseStructureHistory({
    ...history,
    schedule: (task) => scheduled.push(task),
  });
  expect(immediate.minutes).toEqual(partial.minutes);
  expect(immediate.coverage).toEqual(partial.coverage);
  expect(scheduled).toHaveLength(1);
  await scheduled[0]();
  const retried = await fetchCoinbaseStructureHistory(history);
  expect(retried.minutes).toEqual(partial.minutes);
  expect(retried.coverage).toHaveLength(12);
});
