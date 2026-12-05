/** @jest-environment node */
import { GET } from '@/app/api/market/trade-forecast/route';
import { createCoinbaseTradeForecast } from '@/services/coinbase/coinbaseTradeForecast.service';

jest.mock('server-only', () => ({}));
const at = Date.UTC(2026, 11, 5, 8, 0, 1);
const start = at - 181_000;
const trades = Array.from({ length: 362 }, (_, i) => ({
  trade_id: 1000 + i,
  time: new Date(start + i * 500).toISOString(),
  price: (44000 + Math.sin(i / 5) * 4 + i / 3).toFixed(2),
  size: '0.01',
  side: 'buy',
})).reverse();
afterEach(() => jest.restoreAllMocks());

it('prices three short horizons from completed BTC-USD trades on the first request and shares concurrent visitors', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(at);
  const fetch = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const next = new URL(url);
    expect(next.origin + next.pathname).toBe(
      'https://api.exchange.coinbase.com/products/BTC-USD/trades',
    );
    expect(next.searchParams.get('limit')).toBe('1000');
    const older = next.searchParams.get('after');
    if (older) expect(older).toBe(String(trades[64].trade_id));
    return Response.json(older ? trades.slice(65) : trades.slice(0, 65), {
      headers: older ? {} : { 'cb-after': String(trades[64].trade_id) },
    });
  });
  const [first, second] = await Promise.all([GET(), GET()]);
  const result = await first.json();
  expect(await second.json()).toEqual(result);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.issue).toMatchObject({
    decisionAt: at,
    series: { sourceId: 'coinbase-btc-usd', construction: 'trade-history' },
    anchor: {
      price: Number(trades[0].price),
      eventAt: Date.parse(trades[0].time),
      availableAt: at,
    },
  });
  expect(result.issue.forecasts.map((f) => f.horizonSeconds)).toEqual([15, 30, 60]);
  for (const f of result.issue.forecasts) {
    expect(f.intervalSeconds).toBe(f.horizonSeconds === 60 ? 15 : 5);
    expect(f.expectedPrice).toBeGreaterThan(0);
  }
  expect(result.issue.timeframes.find((f) => f.intervalSeconds === 5).endAt).toBe(at - 1000);
  const quote = await GET(new Request('http://localhost/api/market/trade-forecast?view=trade'));
  expect(await quote.json()).toEqual({ trade: result.trade });
  expect(result.trade).toMatchObject({
    price: Number(trades[0].price),
    time: Date.parse(trades[0].time),
    receivedAt: at,
    availableAt: at,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('withholds the forecasts across a missing trade ID and rejects stale or future trades', async () => {
  const load = (rows, cutoff = at) =>
    createCoinbaseTradeForecast({
      now: () => cutoff,
      load: async () => ({ trades: rows, receivedAt: cutoff, after: null }),
    })();
  const gap = await load([...trades.slice(0, 12), ...trades.slice(13)]);
  expect(gap.issue.forecasts.every((f) => f.status === 'insufficient_evidence')).toBe(true);
  expect(gap.trade.price).toBe(Number(trades[0].price));
  expect(gap.issue.forecasts.some((f) => f.horizonSeconds === 60)).toBe(false);
  expect((await load(trades, at + 15_000)).issue).toBeNull();
  expect((await load(trades, Date.parse(trades[0].time) + 10_000)).issue).toBeNull();
  expect((await load(trades, at - 1000)).issue).toBeNull();
  const wrongProduct = await load([{ ...trades[0], product_id: 'ETH-USD' }, ...trades.slice(1)]);
  expect(wrongProduct).toMatchObject({ issue: null, trade: null });
});

it('keeps the shorter outlooks when a quiet interval leaves too little recent history for a minute outlook', async () => {
  const sparse = trades
    .slice(0, 150)
    .concat(trades.at(-1))
    .map((row, i) => ({
      ...row,
      trade_id: 2000 - i,
    }));
  const result = await createCoinbaseTradeForecast({
    now: () => at,
    load: async () => ({ trades: sparse, receivedAt: at }),
  })();
  expect(result.issue.forecasts.map((f) => f.horizonSeconds)).toEqual([15, 30]);
  expect(result.issue.forecasts[0].expectedPrice).toBeGreaterThan(0);
});

it('serves a current trade during a slow refresh and shares that refresh when the original trade expires', async () => {
  let clock = at;
  let finish;
  const load = jest
    .fn()
    .mockResolvedValueOnce({ trades: [trades[0]], receivedAt: at })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const read = createCoinbaseTradeForecast({ now: () => clock, load });
  const original = await read.readTrade();
  clock += 6_000;
  expect(await read.readTrade()).toEqual(original);
  clock += 6_000;
  expect(await read.readTrade()).toEqual(original);
  clock += 9_000;
  const waiting = read.readTrade();
  expect(load).toHaveBeenCalledTimes(2);
  finish({ trades: [], receivedAt: clock });
  expect(await waiting).toBeNull();
});

it('returns the verified first trade while older candles are still fetching, and retains its original expiry after a failed refresh', async () => {
  let clock = at;
  let finishHistory;
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      trades: trades.slice(0, 1),
      receivedAt: at,
      after: String(trades[0].trade_id),
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHistory = resolve;
        }),
    )
    .mockRejectedValue(new Error('offline'));
  const read = createCoinbaseTradeForecast({ now: () => clock, load });
  const forecast = read();
  const verified = await read.readTrade();
  expect(verified).toMatchObject({
    price: Number(trades[0].price),
    receivedAt: at,
    availableAt: at,
  });
  expect(load).toHaveBeenCalledTimes(2);
  finishHistory({ trades: trades.slice(1), receivedAt: at });
  expect((await forecast).trade).toEqual(verified);
  clock = verified.time + 12000;
  expect(await read.readTrade()).toEqual(verified);
  clock = verified.time + 20001;
  expect(await read.readTrade()).toBeNull();
});

it('identifies a formed doji in real five-second candle geometry', async () => {
  const base = at - 76_000;
  const closes = [90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100, 97, 94, 89];
  const observations = [
    [base - 1, 90],
    ...closes.flatMap((p, i) =>
      [p, p + 0.5, p - 0.5, p].map((price, j) => [base + i * 5000 + j * 1000, price]),
    ),
    [at - 1000, 89],
  ];
  const rows = observations
    .map(([time, price], i) => ({
      trade_id: 1000 + i,
      time: new Date(time).toISOString(),
      price: String(price),
      size: '1.0',
      side: 'sell',
    }))
    .reverse();
  const result = await createCoinbaseTradeForecast({
    now: () => at,
    load: async () => ({ trades: rows, receivedAt: at }),
  })();
  expect(result.issue.forecasts[0]).toMatchObject({
    horizonSeconds: 15,
    intervalSeconds: 5,
    primaryPattern: { type: 'doji', state: 'formed', bias: 'neutral' },
  });
});

it('preserves already qualified trades when older public pages are rate limited and expires the quote during backoff', async () => {
  let clock = at;
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      trades: trades.slice(0, 160),
      receivedAt: at,
      after: String(trades[159].trade_id),
    })
    .mockRejectedValueOnce(
      Object.assign(new Error('rate limit'), { status: 429, retryAfterMs: 60_000 }),
    );
  const read = createCoinbaseTradeForecast({ now: () => clock, load });
  expect((await read()).issue.forecasts[0].expectedPrice).toBeGreaterThan(0);
  clock += 11_000;
  expect((await read()).issue).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});
