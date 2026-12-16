/** @jest-environment node */
import { createHash } from 'node:crypto';
import {
  createResearchRoundTechnical,
  serializeRoundDecision,
} from '../../utils/nextRoundTrend.utils';
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import * as webIssuer from '@/services/research/openingRound/openingRound.service';
import { createWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';
import {
  recordOpeningComparison,
  recordOpeningGuardComparison,
} from '@/services/research/openingRound/openingRoundComparison.repository';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { GET, POST } from '@/app/api/research/opening-round/route';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { isDownContinuationComparison } from '../../utils/downContinuationComparison.utils';
import {
  DOWN_CONTINUATION_VERSION,
  INCUMBENT_OPENING_VERSION,
  LEGACY_SUPPORT_OPENING_VERSION,
  SUPPORT_OPENING_VERSION,
} from '../../utils/openingModel.config';
import { marketStart, marketAt, coinbaseFeeds, patternFeeds } from '../helpers/openingFixtures';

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
  loadCandles = () => patternFeeds(time).candles,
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
])(
  'blocks trade-only calls during an outage while retaining historical trade monitoring (%i)',
  async (latest, side) => {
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
      expect(await repository.readOpeningRound(round, time)).toBeNull();
      expect(
        (
          await client.execute({
            sql: 'SELECT reason FROM round_opening_checks WHERE round_key=?',
            args: [round.key],
          })
        ).rows[0].reason,
      ).toBe('candle_feed_unavailable');
      const spotTrades = [100, latest].map((price, i) => ({
        price,
        time: time - 400 - (1 - i) * 16_000,
        receivedAt: time - 200,
        availableAt: time - 100,
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
      }));
      const { sample } = readOpeningPriceInputs(time, { marketData: { spotTrades } });
      const technical = createResearchRoundTechnical(round, { ...sample, spotTrades }, null, null);
      await expect(
        repository.observeOpeningRound({ round, technical, observedAt: time }),
      ).rejects.toThrow('Invalid pre-round');
      // Monitoring must still work for saved v1 openings. Load a historical
      // fixture directly, outside the live writer that just rejected it.
      const text = JSON.stringify(technical);
      const decision = serializeRoundDecision(round, technical, time);
      await client.batch([
        {
          sql: 'INSERT INTO round_openings VALUES(?,?,?,?,?)',
          args: [round.key, time, time, createHash('sha256').update(text).digest('hex'), text],
        },
        {
          sql: 'INSERT INTO round_opening_decisions VALUES(?,?,?)',
          args: [round.key, time, JSON.stringify(decision)],
        },
      ]);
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
  },
);

it('persists the Coinbase chart used to issue the call even as later candles change', async () => {
  let warm = false;
  time = marketStart - 75_000;
  const worker = web({
    loadCandles: () => patternFeeds(time, warm ? 50049 : 50050).candles,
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
    liveMidpointOnly: guardSide,
    live: { side: original.decision.side, modelVersion: original.technical.modelVersion },
    downContinuation: {
      side: original.decision.side,
      rule: original.decision.reason,
      modelVersion: DOWN_CONTINUATION_VERSION,
      liveModelVersion: original.technical.modelVersion,
      confirmation: { accepted: null, reason: 'not_down_continuation' },
    },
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

it('locks the DOWN confirmation and both candle receipts with the issued call before open', async () => {
  await web({ loadCandles: () => patternFeeds(time, 50_060, -1).candles }).drive();
  const { technical, decision } = await repository.readOpeningRound(round, time);
  const receipt = await readComparison('round_opening_guard_comparisons');
  const comparison = JSON.parse(receipt.comparison);
  expect(decision.side).toBe('DOWN');
  expect(receipt.opening_hash).toBe(receipt.content_hash);
  expect(receipt.issued_at).toBeLessThan(round.startsAt);
  expect(comparison).toMatchObject({
    decisionAt: technical.decisionAt,
    live: { side: 'DOWN', rule: 'primary_path_trend', modelVersion: INCUMBENT_OPENING_VERSION },
    downContinuation: {
      side: 'DOWN',
      modelVersion: DOWN_CONTINUATION_VERSION,
      liveModelVersion: INCUMBENT_OPENING_VERSION,
      confirmation: {
        accepted: true,
        reason: 'selling_confirmed',
        closes: [
          { close: 50_061, endAt: time - 60_000, availableAt: time },
          { close: 50_060, endAt: time, availableAt: time },
        ],
        latestPrice: { price: 50_060, eventAt: time, availableAt: time },
      },
    },
  });
  expect(isDownContinuationComparison(comparison, technical)).toBe(true);
  const { downContinuation, ...oldComparison } = comparison;
  expect(isDownContinuationComparison(oldComparison, technical)).toBe(false);
  expect(
    isDownContinuationComparison(
      { ...comparison, downContinuation: { ...downContinuation, side: 'UP' } },
      technical,
    ),
  ).toBe(false);
  downContinuation.confirmation.closes[1].availableAt = time + 1;
  expect(isDownContinuationComparison(comparison, technical)).toBe(false);
});

it('never breaks a flat chart tie with directional trades', async () => {
  const spotTrades = [50_010, 50_020].map((price, index) => {
    const at = time - (2 - index) * 1000;
    return {
      price,
      time: at,
      receivedAt: at,
      availableAt: at,
      sourceId: 'coinbase-btc-usd',
      instrument: 'BTC-USD',
    };
  });
  const evidence = { marketData: { ...coinbaseFeeds(time, 50_060, 0), spotTrades } };
  const opening = await createOpeningRoundObserver(repository).predictNext(
    time,
    () => readOpeningPriceInputs(time, evidence),
    evidence,
  );
  expect(opening).toBeNull();
  expect(await repository.readOpeningRound(round, time)).toBeNull();
  expect(
    (
      await client.execute(
        "SELECT name FROM sqlite_master WHERE name='round_opening_guard_comparisons'",
      )
    ).rows,
  ).toHaveLength(0);
});

it.each([1, -1])(
  'locks a completed chart without a pattern across a restart (%s)',
  async (step) => {
    const straight = web({ loadCandles: () => coinbaseFeeds(time, 50_060, step).candles });
    expect(await straight.prepare({ waitForFeeds: true })).toBeNull();
    time += 7_000;
    const restarted = web();
    expect(await restarted.prepare({ waitForFeeds: true })).toBeNull();
    expect(await repository.readOpeningRound(round, time)).toBeNull();
    time = marketStart;
    expect(await restarted.capture()).toMatchObject({
      status: 'missed-opening',
      decision: null,
      missedReason: 'no_supporting_chart_pattern',
    });
  },
);

it('retries a cold chart until enough history arrives to identify a pattern', async () => {
  let available = false;
  const worker = web({ loadCandles: () => patternFeeds(time).candles.slice(available ? 0 : -2) });
  expect(await worker.prepare({ waitForFeeds: true })).toBeNull();
  time += 7000;
  available = true;
  expect(await worker.prepare({ waitForFeeds: true })).toMatchObject({
    technical: {
      readiness: { lastReason: 'missing_chart_history' },
      trend: { pattern: { type: 'rising-channel' } },
    },
    decision: { issuedAt: marketStart - 53_000, side: 'UP' },
  });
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
    loadCandles: () => (available ? patternFeeds(time).candles : []),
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

it('keeps the first check across restarts and freezes the first complete receipt at 53 seconds left', async () => {
  const firstCheckedAt = time;
  const stale = patternFeeds(time - 1, 51_000, -1).candles;
  const waiting = web({ loadCandles: () => stale });
  await waiting.prepare({ waitForFeeds: true });
  expect(await repository.readOpeningRound(round)).toBeNull();
  time += 7000;
  repository = createResearchRepository({ client, now: () => time });
  const restarted = web();
  const check = () => restarted.prepare({ waitForFeeds: true });
  const [first, duplicate] = await Promise.all([check(), check()]);
  expect(first).toEqual(duplicate);
  // A concurrent reader can return the live call while its writer is still
  // saving the optional post-commit research comparisons.
  await restarted.drain();
  expect(first).toMatchObject({
    technical: {
      decisionAt: firstCheckedAt + 7000,
      readiness: { firstCheckedAt, lastReason: 'stale_completed_candle' },
      anchor: { eventAt: firstCheckedAt, availableAt: time },
    },
    decision: { side: 'UP', issuedAt: marketStart - 53_000 },
  });
  const receipt = await readComparison('round_opening_guard_comparisons');
  expect(JSON.parse(receipt.comparison).decisionAt).toBe(time);
  time += 6000;
  const opposite = web({ loadCandles: () => patternFeeds(time, 49_000, -1).candles });
  expect(await opposite.prepare({ waitForFeeds: true })).toEqual(first);
  expect(await readComparison('round_opening_guard_comparisons')).toEqual(receipt);
  for (const table of [
    'round_openings',
    'round_opening_decisions',
    'round_opening_guard_comparisons',
  ])
    expect((await client.execute('SELECT COUNT(*) AS n FROM ' + table)).rows[0].n).toBe(1);
});

it('uses the first ready response without counting a late startup as a retry', async () => {
  time += 13_000;
  const opening = await web().prepare({ waitForFeeds: true });
  expect(opening.technical).toMatchObject({
    decisionAt: time,
    readiness: { firstCheckedAt: time, lastReason: null },
  });
});

it('issues between ticks as the new close arrives despite a stalled prefetch and ignores its late response', async () => {
  let releasePrefetch, releaseCurrent;
  const loadCandles = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releasePrefetch = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseCurrent = resolve;
        }),
    );
  const worker = web({ loadCandles });
  time = marketStart - 75_000;
  await worker.prepare();
  time = marketStart - 60_000;
  await worker.prepare();
  time += 1000;
  await worker.prepare();
  expect(loadCandles).toHaveBeenCalledTimes(2);
  expect(await repository.readOpeningRound(round)).toBeNull();
  time += 638;
  releaseCurrent(patternFeeds(time, 50_050, -1).candles);
  const issued = await worker.prepare({ waitForFeeds: true });
  expect(issued.decision).toMatchObject({ issuedAt: time, side: 'DOWN' });
  expect(issued.technical).toMatchObject({
    decisionAt: time,
    readiness: { firstCheckedAt: marketStart - 60_000, lastReason: 'missing_completed_candle' },
  });
  time += 500;
  releasePrefetch(patternFeeds(time).candles);
  await worker.drain();
  expect(await repository.readOpeningRound(round)).toEqual(issued);
});

it('persists a missed opening with the last missing input and never accepts a late candle', async () => {
  const firstCheckedAt = time;
  let finish;
  const worker = web({
    loadCandles: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  await worker.prepare();
  time = marketStart - 1000;
  await worker.prepare();
  time = marketStart;
  const missed = await web().capture();
  expect(missed).toMatchObject({
    status: 'missed-opening',
    missedReason: 'missing_completed_candle',
    missedAt: marketStart,
    technical: null,
    decision: null,
  });
  finish(patternFeeds(firstCheckedAt).candles);
  await worker.drain();
  expect(await repository.readOpeningRound(round)).toEqual(missed);
  expect((await client.execute('SELECT * FROM round_opening_checks')).rows[0]).toMatchObject({
    first_checked_at: firstCheckedAt,
    reason: 'missing_completed_candle',
  });
  // Even a restarted worker with an earlier clock cannot replace a finalized gap.
  time = marketStart - 1;
  await expect(web().prepare({ waitForFeeds: true })).rejects.toThrow('did not issue');
  expect(await repository.readOpeningRound(round, marketStart)).toEqual(missed);
});

it('records a missing DOWN-only close without delaying the live direction or midpoint comparison', async () => {
  const { candles } = patternFeeds(time, 50_060, -1);
  candles.splice(-2, 1);
  const opening = await web({ loadCandles: () => candles }).prepare({ waitForFeeds: true });
  expect(opening.decision).toMatchObject({ side: 'DOWN', issuedAt: time });
  const comparison = JSON.parse(
    (await readComparison('round_opening_guard_comparisons')).comparison,
  );
  expect(comparison).toMatchObject({
    decisionAt: time,
    downContinuation: {
      side: null,
      confirmation: { accepted: null, reason: 'insufficient_completed_closes' },
    },
    liveMidpointOnly: { side: 'DOWN' },
  });
});

it('keeps the research-only DOWN check separate when the latest trade rises above the close', async () => {
  const evidence = {
    marketData: {
      ...patternFeeds(time, 50_060, -1),
      spotTicker: { price: 50_062, time, receivedAt: time },
      spotTickerAvailableAt: time,
    },
  };
  const opening = await createOpeningRoundObserver(repository).predictNext(
    time,
    () => readOpeningPriceInputs(time, evidence),
    evidence,
  );
  expect(opening.technical.trend.pattern.type).toBe('falling-channel');
  const comparison = JSON.parse(
    (await readComparison('round_opening_guard_comparisons')).comparison,
  );
  expect(comparison).toMatchObject({
    live: { side: 'DOWN', rule: 'primary_path_trend' },
    liveMidpointOnly: { side: 'DOWN', rule: 'primary_path_trend' },
    downContinuation: {
      rule: 'chart_trend',
      confirmation: { accepted: false, reason: 'price_above_latest_close' },
    },
  });
  expect(isDownContinuationComparison(comparison, opening.technical)).toBe(true);
});

it('prevents an older UP promotion from issuing a price-only fallback or reconsidering a completed chart', async () => {
  const target = getOpeningRound(Date.UTC(2026, 11, 17));
  time = target.startsAt - 60_000;
  await repository.initialize();
  await client.execute({
    sql: 'INSERT INTO opening_model_history(version,action,recorded_at,effective_open,reason) VALUES(?,?,?,?,?)',
    args: [
      LEGACY_SUPPORT_OPENING_VERSION,
      'promoted',
      time - 1,
      target.startsAt,
      'Archived correction',
    ],
  });
  const marketData = patternFeeds(time);
  Object.assign(marketData.candles.at(-2), { close: 50_061, high: 50_062 });
  const { sample, observedPrices } = readOpeningPriceInputs(time, { marketData });
  const forecasts = sample.issue.forecasts.map((row) =>
    row.horizonSeconds === 900 ? { ...row, status: 'uncertain', expectedPrice: null } : row,
  );
  const read = () => ({
    sample: { ...sample, issue: { ...sample.issue, forecasts } },
    observedPrices,
  });
  const observer = createOpeningRoundObserver(repository);
  expect(await observer.predictNext(time, read, { marketData })).toBeNull();
  time += 3000;
  expect(await web().prepare({ waitForFeeds: true })).toBeNull();
  time = target.startsAt;
  expect(await web().capture()).toMatchObject({
    status: 'missed-opening',
    decision: null,
    missedReason: 'no_supporting_chart_pattern',
  });
});

it('retries missing live UP support but applies a complete conflicting pair immediately', async () => {
  const target = getOpeningRound(Date.UTC(2026, 11, 17));
  time = target.startsAt - 60_000;
  await repository.initialize();
  await client.execute({
    sql: 'INSERT INTO opening_model_history(version,action,recorded_at,effective_open,reason) VALUES(?,?,?,?,?)',
    args: [SUPPORT_OPENING_VERSION, 'promoted', time - 1, target.startsAt, 'Isolated test'],
  });
  const { candles } = patternFeeds(time);
  Object.assign(candles.at(-2), { close: 50_061, high: 50_062 });
  const missing = candles.toSpliced(-2, 1);
  const loadCandles = jest.fn().mockReturnValueOnce(missing).mockReturnValue(candles);
  const worker = web({ loadCandles });
  expect(await worker.prepare({ waitForFeeds: true })).toBeNull();
  time += 1000;
  const issued = await worker.prepare({ waitForFeeds: true });
  expect(loadCandles).toHaveBeenCalledTimes(2);
  expect(issued.technical).toMatchObject({
    modelVersion: SUPPORT_OPENING_VERSION,
    decisionAt: time,
    readiness: { lastReason: 'missing_support_close' },
    trend: { observedSupport: { accepted: false } },
  });
  expect(issued.decision.reason).toBe('chart_trend');
  expect(issued.decision.issuedAt).toBe(time);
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
  const evidence = { marketData: patternFeeds(time) };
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
