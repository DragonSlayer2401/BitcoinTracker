/** @jest-environment node */
import { createClient } from '@libsql/client';
import * as research from '@/services/research/research.repository';
import * as webMonitor from '@/services/research/roundMonitoring/roundMonitoring.service';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import { GET, POST } from '@/app/api/research/round-monitoring/route';
import { createNextRoundTechnical } from '../../utils/nextRoundTrend.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { coinbaseFeeds, marketAt, marketStart, patternFeeds } from '../helpers/openingFixtures';

jest.mock('server-only', () => ({}));
jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@/services/research/research.repository', () => ({
  ...jest.requireActual('@/services/research/research.repository'),
  readRoundAssessment: jest.fn(),
  readRoundAssessmentHistory: jest.fn(),
}));
jest.mock('@/services/research/roundMonitoring/roundMonitoring.service', () => ({
  ...jest.requireActual('@/services/research/roundMonitoring/roundMonitoring.service'),
  advanceWebRoundMonitoring: jest.fn(),
}));
const url = 'http://localhost:3000/api/research/round-monitoring';
const post = (body, origin = 'http://localhost:3000') =>
  new Request(url, { method: 'POST', headers: { origin }, body });
const round = getOpeningRound(marketStart);
let time, client, store, worker, market, feeds;
beforeEach(() => {
  jest.clearAllMocks();
  time = marketStart;
  client = createClient({ url: ':memory:' });
  store = research.createResearchRepository({ client, now: () => time });
  market = marketAt(time, 49_900);
  feeds = jest.fn(() => ({
    markets: [market],
    marketAvailableAt: time,
    evidence: { marketData: coinbaseFeeds(time) },
  }));
  worker = webMonitor.createWebRoundMonitoring({
    repository: store,
    recoveryArchive: null,
    now: () => time,
    loadFeeds: feeds,
    loadMarket: null,
  });
  research.readRoundAssessment.mockImplementation(store.readRoundAssessment);
  research.readRoundAssessmentHistory.mockImplementation(store.readRoundAssessmentHistory);
  webMonitor.advanceWebRoundMonitoring.mockImplementation(worker);
});
afterEach(() => {
  jest.restoreAllMocks();
  client.close();
});

const get = (suffix = '') => GET(new Request(url + '?startsAt=' + marketStart + suffix));

const minute = 60_000;
const hour = 60 * minute;
const candle = (time) => ({
  time,
  open: 50_000,
  high: 50_025,
  low: 49_975,
  close: 50_000,
  volume: 1,
});
const coinbase = (at, price) => {
  const end = Math.floor(at / minute) * minute;
  const spotTicker = {
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price,
    time: at,
    receivedAt: at,
    availableAt: at,
  };
  return {
    candles: Array.from({ length: 60 }, (_, i) => candle(end - (60 - i) * minute)),
    candlesAvailableAt: at,
    spotTicker,
    spotTickerAvailableAt: at,
    spotTrades: [spotTicker],
  };
};
const coinbasePages = (at) => {
  const end = Math.floor(at / hour) * hour;
  return Array.from({ length: 12 }, (_, i) => {
    const startsAt = end - (i + 1) * hour;
    return {
      startsAt,
      endsAt: startsAt + hour,
      receivedAt: at,
      availableAt: at,
      minutes: Array.from({ length: 60 }, (_, j) => candle(startsAt + j * minute)),
    };
  });
};
const openSpotRound = async () => {
  time = round.startsAt - minute;
  const { sample, observedPrices } = readOpeningPriceInputs(time, {
    marketData: patternFeeds(time),
  });
  await store.observeOpeningRound({
    round,
    observedAt: time,
    technical: createNextRoundTechnical(round, sample, sample.structure, observedPrices),
  });
  time = round.startsAt;
  return store.observeOpeningRound({
    round,
    observedAt: time,
    market,
    marketAvailableAt: time,
    preRoundOnly: true,
  });
};

it('scores closing risk and recovery from Coinbase trades and minute history and keeps the original call', async () => {
  const opening = await openSpotRound();
  expect(opening.decision.side).toBe('UP');
  time = round.expiresAt - 32_000;
  const spot = coinbase(time, 49000);
  let pages = [];
  const archive = {
    read: (_at, requestedHours) => ({
      sourceId: 'coinbase-btc-usd',
      provenance: 'official-historical',
      intervalSeconds: 60,
      requestedHours,
      completedHours: 12,
      availableHours: pages.length,
      status: 'ready',
      pages,
    }),
    refresh: jest.fn(async () => {}),
  };
  const tick = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    loadMarket: null,
    recoveryArchive: archive,
    loadFeeds: () => ({
      markets: [market],
      marketAvailableAt: time,
      evidence: { marketData: spot },
    }),
  });
  const cold = await tick(() => {});
  expect(cold.thesis).toMatchObject({
    guidance: 'HOLD',
    closingAverage: {
      source: 'cf-brti',
      sampleCount: 60,
      remainingSlots: 32,
      observedAverage: null,
    },
    settlementRisk: { reason: 'insufficient_comparable_coinbase_windows', currentPrice: 49000 },
  });
  expect(archive.refresh).toHaveBeenCalledWith(48);
  pages = coinbasePages(time);
  time += 1;
  market = { ...market, receivedAt: time };
  const fresh = await tick(() => {});
  expect(fresh.thesis).toMatchObject({
    guidance: 'CONSIDER_EARLY_SALE',
    settlementRisk: {
      status: 'available',
      sourceId: 'coinbase-btc-usd',
      currentPrice: 49000,
      adverseProbability: 1,
      projectedClose: { p50: 49000 },
    },
    recovery: { requirement: { possibleWins: 0 } },
  });
  expect(fresh.outcome).toBeNull();
  expect(await store.readOpeningRound(round)).toEqual(opening);
  time += 21_000;
  const stale = await tick(() => {});
  expect(stale.thesis).toMatchObject({
    guidance: 'HOLD',
    settlementRisk: { status: 'unavailable', reason: 'fresh_coinbase_trade_required' },
  });
});

it('uses conservative intraminute entry bounds before warning on a projected loss', async () => {
  await openSpotRound();
  time = round.expiresAt - 32_000;
  const spot = coinbase(time, 49_895);
  const pages = coinbasePages(time);
  const tick = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    loadMarket: null,
    recoveryArchive: {
      read: (_clock, requestedHours) => ({
        sourceId: 'coinbase-btc-usd',
        provenance: 'official-historical',
        intervalSeconds: 60,
        requestedHours,
        availableHours: pages.length,
        status: 'ready',
        pages,
      }),
      refresh: async () => {},
    },
    loadFeeds: () => ({
      markets: [market],
      marketAvailableAt: time,
      evidence: { marketData: spot },
    }),
  });
  const estimate = await tick(() => {});
  expect(estimate.thesis.settlementRisk).toMatchObject({
    status: 'available',
    adverseProbability: 1,
    definiteLosses: 0,
    adverseProbabilityLowerBound: 0,
  });
  expect(estimate.thesis.guidance).toBe('HOLD');
});
it('starts public history without an opening, samples fresh feeds after loading, and advances if a pending load spans a rollover', async () => {
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const archive = { read: () => null, refresh: jest.fn(() => pending) };
  const advance = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    loadMarket: null,
    recoveryArchive: archive,
    loadFeeds: feeds,
  });
  expect(await advance(() => {})).toBeNull();
  expect(archive.refresh).toHaveBeenCalledWith(12);
  expect(feeds).not.toHaveBeenCalled();
  await openSpotRound();
  const recovering = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    loadMarket: null,
    recoveryArchive: archive,
    loadFeeds: feeds,
  });
  const old = recovering(() => {});
  await new Promise((resolve) => setImmediate(resolve));
  time = round.expiresAt;
  expect(await recovering(() => {})).toBeNull();
  finish();
  expect(await old).toBeNull();
});

it('ignores stale venue data, wrong products and history received after the decision', async () => {
  await openSpotRound();
  time = round.expiresAt - 30_000;
  const input = coinbase(time, 50000);
  let rows = coinbasePages(time).map((page) => ({ ...page, availableAt: time + 60_000 }));
  const archive = {
    read: (_at, requestedHours) => ({
      sourceId: 'coinbase-btc-usd',
      provenance: 'official-historical',
      intervalSeconds: 60,
      requestedHours,
      status: 'ready',
      pages: rows,
    }),
    refresh: async () => {},
  };
  const tick = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    recoveryArchive: archive,
    loadMarket: null,
    loadFeeds: () => ({
      markets: [market],
      marketAvailableAt: time,
      evidence: { marketData: input },
    }),
  });
  expect((await tick(() => {})).thesis.settlementRisk.reason).toBe(
    'insufficient_comparable_coinbase_windows',
  );
  rows = [];
  input.spotTicker.instrument = 'ETH-USD';
  time += 100;
  expect((await tick(() => {})).thesis.settlementRisk.reason).toBe('fresh_coinbase_trade_required');
});

it('serves the current round through the heartbeat and restores immutable assessment history after restart', async () => {
  const opening = await openSpotRound();
  time += 10_000;
  const [one, two] = await Promise.all([POST(post()), POST(post(new Uint8Array(0)))]);
  const first = (await one.json()).assessment;
  expect(first).toMatchObject({
    round,
    openingIssuedAt: opening.technicalIssuedAt,
    openingDecisionAt: opening.decision.issuedAt,
    observedAt: time,
    thesis: { side: 'UP' },
  });
  expect(first).not.toHaveProperty('positions');
  const saved = await client.execute('SELECT payload FROM round_monitoring_assessments');
  expect(JSON.parse(saved.rows[0].payload)).not.toHaveProperty('positions');
  expect((await two.json()).assessment).toEqual(first);
  expect(feeds).toHaveBeenCalledTimes(1);
  time += 10_000;
  const second = (await (await POST(post())).json()).assessment;
  expect(second.previousAssessmentId).toBe(first.id);
  const restarted = research.createResearchRepository({ client, now: () => time });
  expect(await restarted.readRoundAssessment(round, first.issuedAt - 1)).toBeNull();
  expect(await restarted.readRoundAssessment(round, first.issuedAt)).toEqual(first);
  expect(await (await get()).json()).toEqual({ assessment: second });
  const page = await (await get('&history=1&limit=1')).json();
  expect(page.rows).toEqual([first]);
  expect(await (await get('&history=1&after=' + page.nextCursor)).json()).toEqual({
    rows: [second],
    nextCursor: null,
  });
  expect(await restarted.readOpeningRound(round)).toEqual(opening);
});

it('coalesces equivalent observations but saves material changes inside the same ten seconds and serializes competing writers', async () => {
  const opening = await openSpotRound();
  const observeAt = (reason, requirement = null) => {
    const observedAt = time;
    return store.appendRoundAssessment({
      opening,
      observedAt,
      assess: (previous, issuedAt) => ({
        id: String(observedAt),
        openingDecisionAt: marketStart,
        observedAt,
        issuedAt,
        previousAssessmentId: previous?.id ?? null,
        thesis: { status: 'at-risk', reason, recovery: { requirement } },
        outcome: null,
      }),
    });
  };
  time += 100;
  const first = await observeAt('boundary_breached');
  time += 100;
  expect(await observeAt('boundary_breached')).toEqual(first);
  time += 100;
  const [a, b] = await Promise.all([
    observeAt('failed_reclaim'),
    observeAt('different_competing_assessment'),
  ]);
  expect(a).toEqual(b);
  expect(a.previousAssessmentId).toBe(first.id);
  expect((await store.readRoundAssessmentHistory(round)).rows).toEqual([first, a]);
  const requirement = { status: 'available', possibleWins: 1 };
  time = round.expiresAt - 58_900;
  const before = await observeAt('unchanged_structure', requirement);
  time += 100;
  const alerted = await observeAt('unchanged_structure', { ...requirement, possibleWins: 0 });
  expect(alerted.previousAssessmentId).toBe(before.id);
  time += 100;
  expect(await observeAt('unchanged_structure', { ...requirement, possibleWins: 0 })).toEqual(
    alerted,
  );
});

it('restores the actual first warning publication from legacy history across pages without rewriting rows', async () => {
  const opening = await openSpotRound();
  const append = (status, reason, price) => {
    time += 10_000;
    return store.appendRoundAssessment({
      opening,
      observedAt: time - 21,
      assess: (previous, issuedAt) => ({
        round,
        id: String(issuedAt),
        schemaVersion: 'round-monitoring-v1',
        previousAssessmentId: previous?.id ?? null,
        openingIssuedAt: opening.technicalIssuedAt,
        openingDecisionAt: opening.decision.issuedAt,
        issuedAt,
        observedAt: time - 21,
        thesis: {
          side: 'UP',
          technicalDirection: 'bullish',
          sourceId: 'coinbase-btc-usd',
          regime: 'bearish',
          status,
          reason,
          evidence: { price, workingFrameSeconds: 60, boundaries: [] },
        },
      }),
    });
  };
  const early = await append('at-risk', 'boundary_breached', 50000);
  const first = await append('invalidated', 'corroborated_structural_failure', 49990);
  const second = await append('invalidated', 'failed_reclaim_with_structural_break', 49980);
  const legacyPositions = [
    { basis: 'hypothetical', side: 'UP', action: 'SELL UP' },
    { basis: 'simulated', account: 'paper', side: 'DOWN', action: 'HOLD DOWN' },
  ];
  await client.execute({
    sql: "UPDATE round_monitoring_assessments SET payload=json_set(payload,'$.positions',json(?))",
    args: [JSON.stringify(legacyPositions)],
  });
  const check = (assessment) => {
    expect(assessment).not.toHaveProperty('positions');
    expect(assessment.thesis).toMatchObject({
      statusSince: first.issuedAt,
      triggerEvidence: { reason: first.thesis.reason, evidence: { price: 49990 } },
    });
  };
  check(await store.readRoundAssessment(round));
  expect((await store.readRoundAssessment(round, first.issuedAt - 1)).thesis.statusSince).toBe(
    early.issuedAt,
  );
  const page = await store.readRoundAssessmentHistory(
    round,
    { after: 2, limit: 1 },
    { includePrevious: true },
  );
  check(page.previous);
  check(page.rows[0]);
  const saved = await client.execute({
    sql: 'SELECT payload FROM round_monitoring_assessments WHERE issued_at=?',
    args: [second.issuedAt],
  });
  const archived = JSON.parse(saved.rows[0].payload);
  expect(archived.thesis.statusSince).toBeUndefined();
  expect(archived.positions).toEqual(legacyPositions);
});

it('validates a finalized contract and records one terminal observation after a worker restart', async () => {
  const original = await openSpotRound();
  time += 60_000;
  const active = await worker(() => {});
  time = round.expiresAt + 1_000;
  market = {
    ...market,
    receivedAt: time,
    status: 'finalized',
    result: 'yes',
    settledAt: time,
    settlementPrice: 50_020,
  };
  const monitor = () =>
    createRoundMonitor({ repository: store, now: () => time, loadMarket: () => market });
  expect(await monitor().settle({ ...market, status: 'closed' }, time)).toBeNull();
  expect(await monitor().settle({ ...market, target: 49_800 }, time)).toBeNull();
  await monitor().checkSettlement();
  const settled = await store.readRoundAssessment(round);
  expect(settled).toMatchObject({
    previousAssessmentId: active.id,
    outcome: { result: 'yes' },
    thesis: { reason: 'round_settled' },
  });
  time += 20_000;
  await monitor().checkSettlement();
  expect(await store.nextRoundForSettlement(time)).toBeNull();
  expect((await store.readRoundAssessmentHistory(round)).rows).toHaveLength(2);
  expect(await store.readOpeningRound(round)).toEqual(original);
});

it('returns no assessment for an unobserved opening and rejects supplied clocks, actions and cross-origin writes', async () => {
  expect(await (await POST(post())).json()).toEqual({ assessment: null });
  expect(feeds).not.toHaveBeenCalled();
  expect(await (await get()).json()).toEqual({ assessment: null });
  for (const suffix of [
    '&after=2',
    '&history=1&limit=0',
    '&history=1&limit=1&limit=2',
    '&startsAt=' + marketStart,
  ]) {
    expect((await get(suffix)).status).toBe(400);
  }
  expect((await POST(post('{"side":"UP"}'))).status).toBe(400);
  expect((await POST(post(undefined, 'http://elsewhere.test'))).status).toBe(403);
  expect(webMonitor.advanceWebRoundMonitoring).toHaveBeenCalledTimes(1);
});

it('uses the original official result even when an older database left its reconciliation flag unset', async () => {
  await openSpotRound();
  time = round.expiresAt + 1_000;
  market = {
    ...market,
    receivedAt: time,
    status: 'finalized',
    result: 'yes',
    settledAt: time,
    settlementPrice: 50_020,
  };
  const monitor = createRoundMonitor({ repository: store, now: () => time });
  const first = await monitor.settle(market, time);
  await client.execute('UPDATE round_monitoring_assessments SET reconciled=0');
  const restarted = research.createResearchRepository({ client, now: () => time });
  expect(await restarted.nextRoundForSettlement(time)).toBeNull();
  time += 15_000;
  expect(await monitor.settle({ ...market, receivedAt: time }, time)).toEqual(first);
  expect((await restarted.readRoundAssessmentHistory(round)).rows).toEqual([first]);
});
