/** @jest-environment node */
import { fetchKalshiRoundPriceHistory } from '@/services/kalshi/history/kalshiRoundPriceHistory.service';
import { createClient } from '@libsql/client';
import {
  createKalshiRatePolicy,
  getKalshiReadCost,
  getKalshiReadResource,
} from '@/services/kalshi/rateLimit/rateLimit.policy';
import { createKalshiRateLimitRepository } from '@/services/kalshi/rateLimit/rateLimit.repository';

jest.mock('server-only', () => ({}));

const ticker = 'KXBTC15M-26DEC022215-15';
const startsAt = Date.UTC(2026, 11, 3, 3);
const minute = 60_000;
const expiresAt = startsAt + 15 * minute;
const round = { ticker, startsAt, expiresAt, asOf: expiresAt };
const liveBar = (n, low = '0.2000', high = '0.6000') => ({
  end_period_ts: (startsAt + n * minute) / 1000,
  price: { low_dollars: low, high_dollars: high, previous_dollars: '0.9900' },
  yes_bid: { high_dollars: '0.9999' },
  yes_ask: { low_dollars: '0.0001' },
  volume_fp: low == null ? '0.00' : '0.01',
});
const readLive = (candlesticks, asOf = expiresAt) =>
  fetchKalshiRoundPriceHistory({ ...round, asOf }, async (path) => {
    getKalshiReadResource(path);
    return { ticker, candlesticks };
  });

it('retains fees for supported Kalshi reads and discards unrelated price-feed endpoints from the cache', async () => {
  const client = createClient({ url: 'file::memory:?cache=shared' });
  try {
    const repository = createKalshiRateLimitRepository({ client, now: () => startsAt });
    const bucket = { refill_rate: 100, bucket_capacity: 100 };
    const required = [
      { method: 'GET', path: '/trade-api/v2/historical/markets/:ticker', cost: 30 },
      { method: 'GET', path: '/{resource}/*endpoint', cost: 20 },
      { method: 'GET', path: '/account/limits', cost: 40 },
    ];
    const unrelated = { method: 'GET', path: '/external-prices/*endpoint', cost: 85 };
    const policy = createKalshiRatePolicy(
      { read: bucket, write: bucket },
      { default_cost: 5, endpoint_costs: [...required, unrelated] },
      { credentialFingerprint: 'test', now: startsAt },
    );
    expect(policy.endpointCosts).toEqual(required);
    const oldPolicy = { ...policy, endpointCosts: [...required, unrelated] };
    await repository.savePolicy(oldPolicy);
    const saved = await client.execute('SELECT policy FROM kalshi_rate_limit_state');
    expect(JSON.parse(saved.rows[0].policy).endpointCosts).toEqual(required);
    await client.execute({
      sql: 'UPDATE kalshi_rate_limit_state SET policy = ?',
      args: [JSON.stringify(oldPolicy)],
    });
    const restored = await repository.getPolicy('test');
    expect(restored.endpointCosts).toEqual(required);
    expect(getKalshiReadCost(restored, '/historical/markets/' + ticker)).toBe(30);
    expect(getKalshiReadCost(restored, '/markets/' + ticker)).toBe(20);
    expect(getKalshiReadCost(restored, '/account/limits')).toBe(40);
  } finally {
    client.close();
  }
});

it('covers a complete 15-minute round and measures actual traded YES and NO prices at full precision', async () => {
  const bars = Array.from({ length: 15 }, (_, index) => liveBar(index + 1, null, null));
  bars[0] = liveBar(1, '0.150001', '0.849999');
  bars[4] = liveBar(5, '0.150100', '0.849900');
  const result = await readLive([
    liveBar(0, '0.0001', '0.9999'),
    ...bars.reverse(),
    liveBar(16, '0', '1'),
  ]);
  expect(result).toEqual({
    ticker,
    startsAt,
    expiresAt,
    throughAt: expiresAt,
    highYesBps: 8499.99,
    lowYesBps: 1500.01,
    complete: true,
  });
  expect(result.highYesBps).toBeLessThan(8500);
  expect(10000 - result.lowYesBps).toBeLessThan(8500);
  expect((await readLive([liveBar(1, '0.1500', '0.8500')])).highYesBps).toBe(8500);
});

it('returns null price extrema for confirmed empty minutes and keeps missing or unfinished minutes incomplete', async () => {
  const bars = Array.from({ length: 15 }, (_, index) => liveBar(index + 1, null, null));
  await expect(readLive(bars)).resolves.toMatchObject({
    complete: true,
    highYesBps: null,
    lowYesBps: null,
  });
  await expect(readLive(bars.filter((_, i) => i !== 5))).resolves.toMatchObject({
    complete: false,
    throughAt: expiresAt,
  });
  await expect(
    readLive([liveBar(1, '0.2000', '0.8499'), liveBar(2, '0.01', '1')], startsAt + 2 * minute - 1),
  ).resolves.toMatchObject({
    complete: false,
    throughAt: startsAt + minute,
    highYesBps: 8499,
    lowYesBps: 2000,
  });
  const request = jest.fn();
  await expect(
    fetchKalshiRoundPriceHistory({ ...round, asOf: startsAt + 30_000 }, request),
  ).resolves.toMatchObject({ throughAt: startsAt, highYesBps: null, complete: false });
  expect(request).not.toHaveBeenCalled();
});

it.each(['missing', 'archived'])(
  'reads historical fixed-point prices and fractional volume after a %s live page',
  async (reason) => {
    const request = jest.fn(async (path) => {
      getKalshiReadResource(path);
      if (path.startsWith('/series')) {
        if (reason === 'missing') throw Object.assign(new Error('missing'), { status: 404 });
        return { ticker, candlesticks: [] };
      }
      return {
        ticker,
        candlesticks: [
          {
            end_period_ts: (startsAt + minute) / 1000,
            volume: '0.50',
            price: { high: '0.860000', low: '0.140000' },
          },
        ],
      };
    });
    await expect(fetchKalshiRoundPriceHistory(round, request)).resolves.toMatchObject({
      highYesBps: 8600,
      lowYesBps: 1400,
      complete: false,
    });
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      `/series/KXBTC15M/markets/${ticker}/candlesticks?start_ts=${startsAt / 1000}&end_ts=${expiresAt / 1000}&period_interval=1`,
      `/historical/markets/${ticker}/candlesticks?start_ts=${startsAt / 1000}&end_ts=${expiresAt / 1000}&period_interval=1`,
    ]);
  },
);

it.each([
  [liveBar(1, '0.3', '0.2')],
  [liveBar(1, '0.1', '0.8499999')],
  [{ ...liveBar(1), volume_fp: '-0.01' }],
  [{ ...liveBar(1), volume_fp: '0.00' }],
  [{ ...liveBar(1), end_period_ts: (startsAt + 5000) / 1000 }],
  [{ ...liveBar(1), price: {} }],
  [[liveBar(1), liveBar(1)]],
])('rejects malformed or conflicting trade evidence', async (bad) => {
  await expect(readLive(Array.isArray(bad) ? bad : [bad])).rejects.toThrow();
});

it('rejects mismatched tickers, invalid rounds and failed upstream reads', async () => {
  await expect(
    fetchKalshiRoundPriceHistory(round, async () => ({
      ticker: 'KXBTC15M-26DEC022230-30',
      candlesticks: [],
    })),
  ).rejects.toThrow();
  const request = jest.fn();
  for (const extra of [
    { startsAt: startsAt + 1 },
    { expiresAt: expiresAt - minute },
    { ticker: 'OTHER' },
    { asOf: startsAt - 1 },
  ]) {
    await expect(fetchKalshiRoundPriceHistory({ ...round, ...extra }, request)).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValue(Object.assign(new Error('rate limited'), { status: 429 }));
  await expect(fetchKalshiRoundPriceHistory(round, request)).rejects.toThrow('rate limited');
  expect(request).toHaveBeenCalledTimes(1);
});

it('limits outbound requests to supported 15-minute Bitcoin round windows and one-minute bars', () => {
  const path = `/series/KXBTC15M/markets/${ticker}/candlesticks`;
  const query = `?start_ts=${startsAt / 1000}&end_ts=${expiresAt / 1000}&period_interval=1`;
  for (const invalid of [
    path.replace('series/KXBTC15M', 'series/OTHER') + query,
    path + query.replace('interval=1', 'interval=60'),
    path + query.replace(String(expiresAt / 1000), String(expiresAt / 1000 + 60)),
    path + query.replace(String(startsAt / 1000), String(startsAt / 1000 + 1)),
    path + query + '&include_latest_before_start=true',
    path + query + '&period_interval=1',
    '/historical/markets/OTHER/candlesticks' + query,
  ])
    expect(() => getKalshiReadResource(invalid)).toThrow();
});
