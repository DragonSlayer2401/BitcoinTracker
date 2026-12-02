/** @jest-environment node */
import { GET } from '@/app/api/market/structure-history/route';
import { createCoinbaseStructureHistory } from '@/services/coinbase/coinbase.service';
import { createBenchmarkHistoryService } from '@/services/kalshi/benchmarkHistory/benchmarkHistory.service';
import { fetchBenchmarkStructureHistory } from '@/services/kalshi/benchmarkHistory/benchmarkStructureHistory.service';

jest.mock('server-only', () => ({}));
const hour = 3_600_000;
const minute = 60_000;
const end = Date.UTC(2026, 0, 7, 12);
const at = end + minute;
const candle = (time) => [time / 1000, 99, 101, 100, 100, 4];
const request = (source) =>
  new Request('http://localhost/api/market/structure-history?source=' + source);
afterEach(() => jest.restoreAllMocks());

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
  expect(batch).toMatchObject({ sourceId: 'coinbase-btc-usd', receivedAt: at + 3000 });
  expect(batch.coverage).toEqual(
    ranges.map(([startAt, endAt], i) => ({ startAt, endAt, receivedAt: at + (i + 1) * 1000 })),
  );
  expect(batch.minutes.map((row) => row.receivedAt)).toEqual(
    ranges.flatMap((_, i) => Array(2).fill(at + (i + 1) * 1000)),
  );
  expect(batch.minutes.map((row) => row.time)).toEqual(
    ranges.flatMap(([start, stop]) => [start, stop - minute]),
  );
  expect(ranges).toEqual([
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

it('retries a failed spot history load and never serves a partial page collection as a complete load', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(at);
  const fetch = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(() => Response.json([]));
  const load = createCoinbaseStructureHistory();
  await expect(load()).rejects.toThrow('temporarily unavailable');
  await expect(load()).resolves.toMatchObject({ sourceId: 'coinbase-btc-usd', minutes: [] });
  expect(fetch).toHaveBeenCalledTimes(5);
});

it('uses entitled BRTI second-boundary history and withholds minutes missing a genuine publication', async () => {
  const called = [];
  const history = createBenchmarkHistoryService({
    now: () => at,
    hasCredentials: () => true,
    getCredentialFingerprint: () => 'fixture',
    fetchResource: (path) => {
      const q = new URL(path, 'https://example.test').searchParams;
      expect([...q.keys()].sort()).toEqual(['id', 'timespan', 'timestamp'].sort());
      expect(q.get('id')).toBe('BRTI');
      expect(q.get('timespan')).toBe('HOUR');
      const from = Date.parse(q.get('timestamp'));
      called.push(from);
      const payload =
        from === end - hour
          ? Array.from({ length: 119 }, (_, i) => ({
              id: 'BRTI',
              time: end - 119_000 + i * 1000,
              value: String(100 + i),
              repeatOfPreviousValue: i === 3,
            }))
          : [];
      return { data: { payload } };
    },
  });
  const batch = await fetchBenchmarkStructureHistory({
    loadHistory: (options, forStructure) => history.fetchBenchmarkHistory(options, forStructure),
    loadLive: () => ({
      status: 'live',
      receivedAt: at,
      samples: [{ time: end, price: 225 }],
    }),
    now: () => at,
  });
  expect(called).toHaveLength(4);
  expect(batch).toEqual({
    sourceId: 'cf-brti',
    receivedAt: at,
    status: 'partial',
    coverage: [{ startAt: end - hour, endAt: end, receivedAt: at }],
    minutes: [
      {
        time: end - minute,
        open: 160,
        high: 225,
        low: 160,
        close: 225,
        volume: null,
        receivedAt: at,
      },
    ],
  });
});

it('withholds a BRTI minute on conflicting published values and never substitutes duplicate, future or subsecond readings', async () => {
  const samples = Array.from({ length: 60 }, (_, i) => ({
    time: end - minute + (i + 1) * 1000,
    price: 250 + i,
  }));
  const archive = {
    samples: samples.slice(0, -1),
    receivedAt: at,
    pages: [{ startsAt: end - hour, receivedAt: at }],
    startsAt: end - hour,
    endsAt: end,
    missingHours: [],
    status: 'available',
  };
  const load = (points) =>
    fetchBenchmarkStructureHistory({
      loadHistory: () => archive,
      loadLive: () => ({ status: 'live', receivedAt: at, samples: [...points, samples.at(-1)] }),
      now: () => at,
    });
  const conflict = [
    samples[5],
    { ...samples[5], price: 500 },
    samples[5],
    { time: end - 999, price: 400 },
  ];
  expect((await load(conflict)).minutes).toEqual([]);
  expect(
    (
      await load([
        samples[5],
        samples[5],
        { time: at + 1000, price: 999 },
        { time: end - 999, price: 999 },
      ])
    ).minutes,
  ).toEqual([
    {
      time: end - minute,
      open: 250,
      high: 309,
      low: 250,
      close: 309,
      volume: null,
      receivedAt: at,
    },
  ]);
});

it('preserves the actual vintage of cached complete and empty minutes across archive and live refreshes', async () => {
  let clock = at;
  const pages = new Map();
  const history = createBenchmarkHistoryService({
    now: () => clock,
    hasCredentials: () => true,
    getCredentialFingerprint: () => 'vintage',
    fetchResource: (path) => {
      const start = Date.parse(new URL(path, 'https://example.test').searchParams.get('timestamp'));
      pages.set(start, (pages.get(start) ?? 0) + 1);
      let payload = [];
      if (start === end - hour) {
        payload = Array.from({ length: 3600 }, (_, i) => ({
          time: start + 1000 * i,
          value: '100',
        }));
      } else if (start === end - 2 * hour) {
        // The source published only a stale repeat; there is no genuine minute.
        payload.push({ time: start + 1000, value: '100', repeatOfPreviousValue: true });
      }
      return { data: { payload } };
    },
  });
  const live = (change) => [
    { time: end, price: 101 },
    ...(change ? [{ time: end - minute - 1000, price: 500 }] : []),
  ];
  const run = (change = false) =>
    fetchBenchmarkStructureHistory({
      loadHistory: history.fetchBenchmarkHistory,
      loadLive: () => ({ status: 'live', receivedAt: clock, samples: live(change) }),
      now: () => clock,
    });
  const first = await run();
  expect(first.coverage).toEqual([{ startAt: end - 2 * hour, endAt: end, receivedAt: at }]);
  expect(first.minutes).toHaveLength(60);
  clock += 30_000;
  const hit = await run();
  expect(hit.receivedAt).toBe(clock);
  expect(hit.minutes).toEqual(first.minutes);
  expect(hit.coverage).toEqual(first.coverage);
  expect([...pages.values()]).toEqual([1, 1, 1, 1]);
  clock += 60_000;
  const mixed = await run(true);
  expect(mixed.minutes.find((row) => row.time === end - 2 * minute)).toBeUndefined();
  expect(mixed.minutes.at(-1).receivedAt).toBe(at);
  expect(mixed.coverage).toContainEqual({
    startAt: end - 2 * minute,
    endAt: end - minute,
    receivedAt: clock,
  });
  expect(mixed.coverage).toContainEqual({
    startAt: end - 2 * hour,
    endAt: end - hour - minute,
    receivedAt: clock,
  });
  expect(pages.get(end - hour)).toBe(1);
  expect(pages.get(end - 2 * hour)).toBe(2);
});

it('keeps the original benchmark history response and its publication rules separate from structural history', async () => {
  const history = createBenchmarkHistoryService({
    now: () => at,
    hasCredentials: () => true,
    getCredentialFingerprint: () => 'legacy',
    fetchResource: (path) => {
      const start = Date.parse(new URL(path, 'https://example.test').searchParams.get('timestamp'));
      return { data: { payload: [{ time: start, value: '100', repeatOfPreviousValue: true }] } };
    },
  });
  const technical = await history.fetchBenchmarkHistory({ hours: 2 }, true);
  expect(technical.samples).toEqual([]);
  expect(technical.pages).toHaveLength(2);
  const original = await history.fetchBenchmarkHistory({ hours: 2 });
  expect(original).toEqual({
    startsAt: end - 2 * hour,
    endsAt: end,
    hours: 2,
    samples: [
      { time: end - 2 * hour, price: 100 },
      { time: end - hour, price: 100 },
    ],
    receivedAt: at,
    status: 'available',
    available: true,
    reason: null,
    missingHours: [],
  });
});
