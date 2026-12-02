/** @jest-environment node */
import { createClient } from '@libsql/client';
import * as research from '@/services/research/research.repository';
import * as webMonitor from '@/services/research/roundMonitoring/roundMonitoring.service';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { GET, POST } from '@/app/api/research/round-monitoring/route';
import { createOpeningTechnical } from '../../utils/roundOpening.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { indexFeeds, marketAt, marketStart, observe } from '../helpers/openingFixtures';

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
    evidence: { marketData: indexFeeds(time) },
  }));
  worker = webMonitor.createWebRoundMonitoring({
    repository: store,
    now: () => time,
    loadFeeds: feeds,
    loadBook: null,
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

const issue = () => {
  const { sample, structure } = observe(indexFeeds(time), time);
  return store.observeOpeningRound({
    round,
    technical: createOpeningTechnical(round, sample, structure),
    market,
    marketAvailableAt: time,
    observedAt: time,
  });
};
const get = (suffix = '') => GET(new Request(url + '?startsAt=' + marketStart + suffix));

it('serves the current round through the heartbeat and restores immutable assessment history after restart', async () => {
  const opening = await issue();
  time += 10_000;
  const [one, two] = await Promise.all([POST(post()), POST(post(new Uint8Array(0)))]);
  const first = (await one.json()).assessment;
  expect(first).toMatchObject({
    round,
    openingIssuedAt: opening.technicalIssuedAt,
    openingDecisionAt: opening.decision.issuedAt,
    observedAt: time,
    thesis: { side: 'UP' },
    positions: [{ basis: 'hypothetical', side: 'UP' }],
  });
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
  const opening = await issue();
  const observeAt = (reason) => {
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
        thesis: { status: 'at-risk', reason },
        positions: [],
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
});

it('validates a finalized contract and records one terminal observation after a worker restart', async () => {
  const original = await issue();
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
    positions: [{ action: 'SETTLED', basis: 'hypothetical' }],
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

it('retains the first official result while a delayed account ledger is reconciled', async () => {
  await issue();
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
  const outage = jest
    .spyOn(store, 'readRoundPositionEvidence')
    .mockRejectedValueOnce(new Error('ledger offline'));
  const first = await monitor.settle(market, time);
  expect(first.positions[0].evidenceStatus).toBe('unavailable');
  expect(await store.nextRoundForSettlement(time)).toEqual(round);
  outage.mockRestore();
  time += 15_000;
  const final = await monitor.settle({ ...market, receivedAt: time }, time);
  expect(final.outcome).toEqual(first.outcome);
  expect(final.previousAssessmentId).toBe(first.id);
  expect(final.positions[0].evidenceStatus).toBe('available');
  expect(await store.nextRoundForSettlement(time)).toBeNull();
});
