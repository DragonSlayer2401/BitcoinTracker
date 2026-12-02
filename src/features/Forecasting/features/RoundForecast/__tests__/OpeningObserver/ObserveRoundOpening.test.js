/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import * as webIssuer from '@/services/research/openingRound/openingRound.service';
import { GET, POST } from '@/app/api/research/opening-round/route';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketStart, marketAt, indexFeeds } from '../helpers/openingFixtures';

jest.mock('server-only', () => ({}));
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
  loadIndex = () => indexFeeds(time),
} = {}) => {
  let index;
  return webIssuer.createOpeningRoundWebService({
    repository,
    now: () => time,
    loadMarkets,
    loadBenchmark: () => {
      index = loadIndex();
      return index.presentationBenchmark;
    },
    readReference: () => index.chartReferenceBatch,
    loadModel: () => ({ model: null }),
    loadCandles: () => [],
    loadSpotHistory: () => ({ minutes: [] }),
    loadIndexHistory: () => ({ minutes: [] }),
  });
};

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
    loadIndex: () =>
      available
        ? indexFeeds(Math.floor(time / 1000) * 1000)
        : { presentationBenchmark: { status: 'unavailable', samples: [] } },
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
});
