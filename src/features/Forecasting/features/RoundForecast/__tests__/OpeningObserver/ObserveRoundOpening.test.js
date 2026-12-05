/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import * as webIssuer from '@/services/research/openingRound/openingRound.service';
import { createWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';
import {
  recordOpeningComparison,
  recordOpeningGuardComparison,
} from '@/services/research/openingRound/openingRoundComparison.repository';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import { GET, POST } from '@/app/api/research/opening-round/route';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketStart, marketAt, coinbaseFeeds } from '../helpers/openingFixtures';

jest.mock('server-only', () => ({}));
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }));
jest.mock('@/services/research/openingRound/openingRound.service', () => ({
  ...jest.requireActual('@/services/research/openingRound/openingRound.service'),
  advanceWebOpeningRound: jest.fn(),
  readScheduledOpening: jest.fn(),
}));
const origin = 'http://localhost:3000';
const url = origin + '/api/research/opening-round';
const heartbeat = () => new Request(url, { method: 'POST', headers: { origin } });
const round = getOpeningRound(marketStart);
let client, repository, time;
const readComparison = async (table = 'round_opening_comparisons') => {
  const { rows } = await client.execute({
    sql: `SELECT c.comparison, c.issued_at, c.opening_hash, o.content_hash
      FROM ${table} c JOIN round_openings o USING(round_key)
      WHERE round_key = ?`,
    args: [round.key],
  });
  return rows[0];
};
beforeEach(() => {
  jest.clearAllMocks();
  time = marketStart - 60_000;
  client = createClient({ url: ':memory:' });
  repository = createResearchRepository({ client, now: () => time });
});
afterEach(() => {
  jest.restoreAllMocks();
  client.close();
});

const web = ({
  loadMarkets = () => ({ markets: [] }),
  loadCandles = () => coinbaseFeeds(time).candles,
  loadTicker = () => null,
  loadTrade = () => null,
  readPressure,
} = {}) => {
  return webIssuer.createOpeningRoundWebService({
    repository,
    readPressure,
    now: () => time,
    loadMarkets,
    loadModel: () => ({ model: null }),
    loadCandles,
    loadTicker,
    loadTrade,
    loadSpotHistory: () => ({ minutes: [] }),
  });
};

it('freezes the Coinbase evidence available at issue and rejects a later receipt', async () => {
  const captured = { capturedAt: time - 1000, windows: [], depth: { bidBtc: 3, askBtc: 2 } };
  let reading = captured;
  const worker = web({
    readPressure: () => reading,
  });
  await worker.prepare({ waitForFeeds: true });
  reading = { ...captured, capturedAt: ++time, depth: { bidBtc: 1, askBtc: 5 } };
  await worker.prepare({ waitForFeeds: true });
  expect((await repository.readOpeningRound(round, time)).technical.marketPressure).toEqual(
    captured,
  );
  const later = getOpeningRound(round.expiresAt);
  time = later.startsAt - 50_000;
  reading = { ...captured, capturedAt: time + 5000 };
  await worker.prepare({ waitForFeeds: true });
  expect((await repository.readOpeningRound(later, time)).technical.marketPressure).toBeUndefined();
});

it('returns an independently received Coinbase trade and market while the Coinbase candle request is stalled', async () => {
  time = marketStart + 30_000;
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const market = marketAt(time, 49900);
  const ticker = { time: time - 100, receivedAt: time, price: 50000 };
  const web = webIssuer.createOpeningRoundWebService({
    repository,
    now: () => time,
    loadTicker: async () => ticker,
    loadMarkets: async () => ({ markets: [market] }),
    loadCandles: () => pending,
    loadModel: async () => ({ model: null }),
    loadSpotHistory: async () => ({}),
  });
  const background = [];
  try {
    const first = await web.monitoringInputs((job) => background.push(job));
    expect(first).toMatchObject({
      markets: [market],
      marketAvailableAt: time,
      evidence: { marketData: { spotTicker: ticker, spotTickerAvailableAt: time } },
    });
    expect(first.evidence.marketData.candlesAvailableAt).toBeUndefined();
    time += 2000;
  } finally {
    finish([]);
    await Promise.all(background.map((job) => job()));
  }
  const second = await web.monitoringInputs(() => {});
  expect(second.evidence.marketData.candlesAvailableAt).toBe(time);
  expect(second.evidence.marketData.spotTickerAvailableAt).toBe(time - 2000);
});

it('refreshes actual executions on each eligible poll while the original ticker request remains stalled', async () => {
  time = marketStart + 30_000;
  let releaseTicker;
  const loadTicker = jest.fn(
    () =>
      new Promise((resolve) => {
        releaseTicker = resolve;
      }),
  );
  const loadTrade = jest.fn(() => ({
    time: time - 1000,
    receivedAt: time - 300,
    availableAt: time - 200,
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price: 50000,
  }));
  const worker = web({ loadTicker, loadTrade });
  const scheduled = [];
  try {
    for (const elapsed of [0, 4000]) {
      time += elapsed;
      const current = await worker.monitoringInputs((job) => scheduled.push(job));
      expect(current.evidence.marketData.spotTicker).toMatchObject({
        time: time - 1000,
        receivedAt: time - 300,
        availableAt: time - 200,
      });
    }
    expect(loadTrade).toHaveBeenCalledTimes(2);
    expect(loadTicker).toHaveBeenCalledTimes(1);
  } finally {
    releaseTicker(null);
    await Promise.all(scheduled.map((job) => job()));
  }
});

it.each([
  [110, 'UP'],
  [90, 'DOWN'],
])('issues from two actual Coinbase trades during a candle outage (%i)', async (latest, side) => {
  time = marketStart - 75_000;
  let currentTrade = 100;
  const loadTrade = jest.fn(
    () =>
      currentTrade && {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        price: currentTrade,
        time: time - 400,
        receivedAt: time - 200,
        availableAt: time - 100,
      },
  );
  const worker = webIssuer.createOpeningRoundWebService({
    repository,
    now: () => time,
    loadTicker: async () => {
      throw new Error('Ticker unavailable');
    },
    loadTrade,
    loadCandles: async () => {
      throw new Error('Candle feed unavailable');
    },
    loadMarkets: async () => ({ markets: [] }),
    loadModel: async () => ({ model: null }),
    loadSpotHistory: async () => ({ minutes: [] }),
  });
  await worker.prepare({ waitForFeeds: true });
  expect(await repository.readOpeningRound(round, time)).toBeNull();
  time += 16_000;
  currentTrade = latest;
  const pending = [];
  try {
    await worker.drive((work) => pending.push(work));
    const saved = await repository.readOpeningRound(round, time);
    expect(saved).toMatchObject({
      decision: { side },
      technical: {
        anchor: {
          eventAt: time - 400,
          receivedAt: time - 200,
          availableAt: time - 100,
          price: latest,
        },
        series: { sourceId: 'coinbase-btc-usd', construction: 'trade-history' },
        trend: { side, method: 'observed_price_trend', observationCount: 2 },
        pricePaths: { status: 'unavailable' },
      },
    });
    expect(loadTrade).toHaveBeenCalledTimes(2);
    const advance = createWebRoundMonitoring({
      repository,
      now: () => time,
      recoveryArchive: null,
      loadMarket: null,
      loadFeeds: worker.monitoringInputs,
    });
    const read = () => advance((job) => pending.push(job));
    time = marketStart + 5000;
    expect((await read()).thesis).toMatchObject({
      monitoringMethod: 'coinbase-trade-trend',
      status: 'unavailable',
      reason: 'waiting_for_second_in_round_coinbase_trade',
    });
    currentTrade = 100;
    time += 12_000;
    const adverse = await read();
    expect(adverse.thesis).toMatchObject({
      side,
      status: 'deteriorating',
      observedSeries: { construction: 'trade-history' },
      evidence: {
        count: 2,
        first: { price: latest },
        latest: { price: 100 },
        structuralLimitation: 'no_opening_chart_levels',
      },
      settlementRisk: { status: 'unavailable' },
    });
    currentTrade = null;
    time += 25_000;
    expect((await read()).thesis).toMatchObject({
      status: 'unavailable',
      reason: 'stale_coinbase_trade',
    });
    time += 12_000;
    currentTrade = side === 'UP' ? 120 : 80;
    expect((await read()).thesis).toMatchObject({
      status: 'strengthening',
      evidence: { count: 3 },
    });
    expect((await repository.readOpeningRound(round, time)).technical).toEqual(saved.technical);
  } finally {
    await worker.drain();
    await Promise.all(pending.map((work) => work()));
  }
});

it('persists the Coinbase chart used to issue the call even as later candles change', async () => {
  let warm = false;
  time = marketStart - 75_000;
  const worker = web({
    loadCandles: () =>
      Array.from({ length: 50 }, (_, i) => ({
        time: Math.floor(time / 60000) * 60000 - (50 - i) * 60000,
        open: 50000 + i,
        high: 50002 + i,
        low: 49999 + i,
        close: 50001 + i - (warm ? 1 : 0),
        volume: 5,
      })),
  });
  await worker.prepare({ waitForFeeds: true });
  time = marketStart - 60_000;
  await worker.drive();
  const original = await repository.readOpeningRound(round, time);
  expect(original.technical.series).toMatchObject({
    sourceId: 'coinbase-btc-usd',
    construction: 'native-minutes',
  });
  expect(original.decision.side).toBe('UP');
  time += 2000;
  warm = true;
  await worker.drive();
  expect((await repository.readOpeningRound(round, time)).technical).toEqual(original.technical);
});

it('publishes the upcoming prediction a minute before open and links the later target without changing the call', async () => {
  let markets = [];
  const worker = web({ loadMarkets: () => ({ markets }) });
  jest.spyOn(Date, 'now').mockImplementation(() => time);
  webIssuer.advanceWebOpeningRound.mockImplementation(worker.drive);
  const { readScheduledOpening: read } = jest.requireActual(
    '@/services/research/openingRound/openingRound.service',
  );
  webIssuer.readScheduledOpening.mockImplementation((selected, asOf) =>
    read(selected, asOf, repository.readOpeningRound),
  );
  const query = (start) => GET(new Request(url + '?startsAt=' + start));
  const current = await (
    await POST(new Request(url, { method: 'POST', headers: { origin }, body: new Uint8Array(0) }))
  ).json();
  expect(current.round.expiresAt).toBe(marketStart);
  const original = await (await query(marketStart)).json();
  expect(original).toMatchObject({
    status: 'issued',
    technicalObservedAt: time,
    technicalIssuedAt: time,
    technical: { decisionAt: time, trend: { side: 'UP' } },
    decision: { side: 'UP', issuedAt: time, reference: null },
  });
  const shadow = await readComparison();
  expect(shadow.opening_hash).toBe(shadow.content_hash);
  expect(shadow.issued_at).toBe(time);
  expect(JSON.parse(shadow.comparison)).toMatchObject({
    schemaVersion: 'next-round-comparison-v1',
    roundKey: round.key,
    decisionAt: time,
    incumbent: { side: expect.stringMatching(/^(UP|DOWN)$/) },
    candidate: {
      side: expect.stringMatching(/^(UP|DOWN)$/),
      outlook: expect.any(String),
      longerTrend: expect.any(String),
      usableCandleCount: expect.any(Number),
      rule: expect.any(String),
    },
  });
  const guards = await readComparison('round_opening_guard_comparisons');
  expect(guards.opening_hash).toBe(guards.content_hash);
  expect(guards.issued_at).toBe(original.decision.issuedAt);
  const guardSide = { side: expect.stringMatching(/^(UP|DOWN)$/), rule: expect.any(String) };
  expect(JSON.parse(guards.comparison)).toMatchObject({
    schemaVersion: 'opening-guards-v1',
    roundKey: round.key,
    decisionAt: original.technical.decisionAt,
    incumbent: {
      side: original.decision.side,
      sourceId: original.technical.series.sourceId,
      rule: original.decision.reason,
    },
    midpointOnly: guardSide,
    flatOnly: guardSide,
    combined: guardSide,
  });
  // A new worker sees the immutable pre-open call and the first verified target.
  webIssuer.advanceWebOpeningRound.mockImplementation(
    web({ loadMarkets: () => ({ markets }) }).drive,
  );
  time = marketStart;
  expect(await (await POST(heartbeat())).json()).toEqual(original);
  time += 90_001;
  markets = [marketAt(time, 59_900)];
  const bound = await (await POST(heartbeat())).json();
  expect(bound.technical).toEqual(original.technical);
  expect(await readComparison()).toEqual(shadow);
  expect(await readComparison('round_opening_guard_comparisons')).toEqual(guards);
  expect(bound.decision).toMatchObject({
    side: 'UP',
    issuedAt: original.decision.issuedAt,
    reference: { target: 59_900 },
  });
  time = round.expiresAt + 30_000;
  expect(await (await query(marketStart)).json()).toEqual(bound);
  expect(await (await query(round.expiresAt)).json()).toMatchObject({
    status: 'unrecorded-opening',
    technical: null,
    missedAt: null,
  });
  expect(await repository.readOpeningRound(getOpeningRound(time))).toBeNull();
  expect((await query(marketStart + 1)).status).toBe(400);
});

it('keeps an empty read distinct from a failed opening write and a confirmed gap', async () => {
  const { readScheduledOpening: read } = jest.requireActual(
    '@/services/research/openingRound/openingRound.service',
  );
  expect(await read(round, marketStart - 1, repository.readOpeningRound)).toMatchObject({
    status: 'awaiting-opening',
  });
  time = marketStart + 60_000;
  const observe = repository.observeOpeningRound;
  repository = {
    ...repository,
    observeOpeningRound: jest.fn().mockRejectedValueOnce(new Error('Write unavailable')),
  };
  await expect(web().drive()).rejects.toThrow('Write unavailable');
  expect(await read(round, time, repository.readOpeningRound)).toMatchObject({
    status: 'unrecorded-opening',
    missedAt: null,
  });
  repository.observeOpeningRound = observe;
  await web().drive();
  expect(await read(round, time, repository.readOpeningRound)).toMatchObject({
    status: 'missed-opening',
    missedAt: time,
  });
});

it('refuses caller-supplied evidence, clocks and cross-origin heartbeats before doing any work', async () => {
  for (const request of [
    new Request(url + '?startsAt=' + marketStart, { method: 'POST', headers: { origin } }),
    new Request(url, { method: 'POST', headers: { origin }, body: JSON.stringify({ side: 'UP' }) }),
  ])
    expect((await POST(request)).status).toBe(400);
  expect(
    (await POST(new Request(url, { method: 'POST', headers: { origin: 'http://elsewhere.test' } })))
      .status,
  ).toBe(403);
  expect(webIssuer.advanceWebOpeningRound).not.toHaveBeenCalled();
});

it('records a cold start at the opening as missed and keeps late prices out of the original', async () => {
  time = marketStart;
  const market = jest.fn(() => ({ markets: [marketAt(time, 49_000)] }));
  const first = await web({ loadMarkets: market }).drive();
  expect(first).toMatchObject({
    status: 'missed-opening',
    missedAt: time,
    decision: null,
    technical: null,
  });
  expect(market).not.toHaveBeenCalled();
});

it('uses the actual first eligible receipt after a feed outage and never issues early or late', async () => {
  let available = false;
  const worker = web({
    loadCandles: () => (available ? coinbaseFeeds(time).candles : []),
  });
  time = marketStart - 61_000;
  await worker.drive();
  expect(await repository.readOpeningRound(round)).toBeNull();
  time += 1000;
  await worker.drive();
  expect(await repository.readOpeningRound(round)).toBeNull();
  time = marketStart - 12_500;
  available = true;
  await worker.drive();
  expect(await repository.readOpeningRound(round)).toMatchObject({
    technical: { decisionAt: time },
    decision: { issuedAt: time, side: 'UP' },
  });
});

it('retains the issued live call when research storage is unavailable', async () => {
  // Simulate an archive that can still accept production predictions.
  await client.execute('CREATE TABLE round_opening_comparisons (old_column TEXT)');
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const worker = web();
  await worker.drive();
  expect(log).toHaveBeenCalledWith('Research comparison unavailable for round ' + round.startsAt);
  const original = await repository.readOpeningRound(round, time);
  expect(original.decision).toMatchObject({ side: 'UP', issuedAt: time });
  await web().drive();
  expect(await repository.readOpeningRound(round, time)).toEqual(original);
  expect((await client.execute('SELECT * FROM round_opening_comparisons')).rows).toHaveLength(0);
  expect(await readComparison('round_opening_guard_comparisons')).toBeDefined();
});

it('discards a research write that crosses the open after the live call committed', async () => {
  const store = repository;
  repository = {
    ...store,
    observeOpeningRound: (input) =>
      store.observeOpeningRound({ ...input, comparisonEvidence: null }),
  };
  await web().drive();
  const original = await store.readOpeningRound(round, time);
  const { rows } = await client.execute({
    sql: 'SELECT content_hash FROM round_openings WHERE round_key=?',
    args: [round.key],
  });
  const evidence = { marketData: coinbaseFeeds(time) };
  for (const record of [recordOpeningComparison, recordOpeningGuardComparison])
    await record({
      client,
      now: jest
        .fn()
        .mockReturnValueOnce(time)
        .mockReturnValueOnce(time)
        .mockReturnValue(round.startsAt),
      opening: original,
      openingHash: rows[0].content_hash,
      evidence: { ...evidence, ...readOpeningPriceInputs(time, evidence) },
    });
  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE name IN ('round_opening_comparisons', 'round_opening_guard_comparisons')",
  );
  expect(tables.rows).toHaveLength(0);
  expect(await store.readOpeningRound(round, round.startsAt)).toEqual(original);
});

it('surfaces an unavailable pre-round write and retries the same price cutoff before open', async () => {
  let failed = true;
  const store = repository;
  repository = {
    ...store,
    observeOpeningRound: async (input) => {
      if (failed && input.technical) throw new Error('Storage unavailable');
      return store.observeOpeningRound(input);
    },
  };
  const worker = web();
  webIssuer.advanceWebOpeningRound.mockImplementation(worker.drive);
  expect((await POST(heartbeat())).status).toBe(503);
  expect(await store.readOpeningRound(round)).toBeNull();
  const cutoff = time;
  time += 2000;
  failed = false;
  expect((await POST(heartbeat())).status).toBe(200);
  expect(await store.readOpeningRound(round)).toMatchObject({
    technical: { decisionAt: cutoff },
    decision: { side: 'UP', issuedAt: time },
  });
  const shadow = await readComparison();
  expect(shadow.issued_at).toBe(time);
  expect(JSON.parse(shadow.comparison).decisionAt).toBe(cutoff);
  const guards = await readComparison('round_opening_guard_comparisons');
  expect(guards.issued_at).toBe(time);
  expect(JSON.parse(guards.comparison).decisionAt).toBe(cutoff);
});
