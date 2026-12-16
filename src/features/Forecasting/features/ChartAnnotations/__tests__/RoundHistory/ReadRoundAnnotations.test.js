/** @jest-environment node */
import { createClient } from '@libsql/client';
import * as research from '@/services/research/research.repository';
import { GET } from '@/app/api/research/round-annotations/route';
import { createWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { getOpeningRound } from '../../../RoundForecast/utils/roundOpening.utils';
import { createNextRoundTechnical } from '../../../RoundForecast/utils/nextRoundTrend.utils';
import {
  coinbaseFeeds,
  marketAt,
  marketStart,
  observe,
  patternFeeds,
} from '../../../RoundForecast/__tests__/helpers/openingFixtures';

jest.mock('server-only', () => ({}));
jest.mock('@/services/research/research.repository', () => ({
  ...jest.requireActual('@/services/research/research.repository'),
  readOpeningRound: jest.fn(),
  readRoundAssessmentHistory: jest.fn(),
}));

const round = getOpeningRound(marketStart);
const query = (extra = '') =>
  GET(
    new Request(
      'http://localhost:3000/api/research/round-annotations?startsAt=' + round.startsAt + extra,
    ),
  );
let time, client, store;
beforeEach(() => {
  jest.clearAllMocks();
  time = marketStart;
  jest.spyOn(Date, 'now').mockImplementation(() => time);
  client = createClient({ url: ':memory:' });
  store = research.createResearchRepository({ client, now: () => time });
  research.readOpeningRound.mockImplementation(store.readOpeningRound);
  research.readRoundAssessmentHistory.mockImplementation(store.readRoundAssessmentHistory);
});
afterEach(() => {
  jest.restoreAllMocks();
  client.close();
});

it('reads a late opening, successive assessments and settlement from their own vintages and preserves stable IDs on every page', async () => {
  time = marketStart - 60_000;
  const { sample, structure, observedPrices } = observe(patternFeeds(time), time);
  await store.observeOpeningRound({
    round,
    observedAt: time,
    technical: createNextRoundTechnical(round, sample, structure, observedPrices),
  });
  time = marketStart + 10_000;
  const market = marketAt(time, 49_900);
  const opening = await store.observeOpeningRound({
    round,
    observedAt: time,
    market,
    marketAvailableAt: time,
  });
  const worker = createWebRoundMonitoring({
    repository: store,
    recoveryArchive: null,
    now: () => time,
    loadBook: null,
    loadMarket: null,
    loadFeeds: () => ({
      markets: [market],
      marketAvailableAt: time,
      evidence: { marketData: coinbaseFeeds(time) },
    }),
  });
  await worker(() => {});
  time += 20_000;
  await worker(() => {});
  const preclose = time;
  time = round.expiresAt + 2000;
  await createRoundMonitor({ repository: store, now: () => time }).settle(
    {
      ...market,
      status: 'finalized',
      settlementPrice: 50_040,
      receivedAt: time,
      settledAt: time,
      result: 'yes',
    },
    time,
  );
  const early = await (await query('&asOf=' + marketStart)).json();
  expect(early.annotations.map((row) => row.kind)).toContain('opening-thesis');
  expect(early.annotations.map((row) => row.kind)).toContain('round-opening');
  expect(early.annotations.map((row) => row.kind)).not.toContain('contract-target');
  const active = await (await query('&asOf=' + preclose)).json();
  const decision = active.annotations.find((row) => row.kind === 'round-opening');
  expect(decision).toMatchObject({
    basis: 'observed',
    geometry: { type: 'time-marker', points: [{ time: opening.decision.issuedAt }] },
  });
  expect(active.annotations.map((row) => row.kind)).not.toContain('official-settlement');
  const complete = await (await query()).json();
  const paged = new Map();
  let after = '';
  do {
    const page = await (await query('&asOf=' + time + '&limit=1' + after)).json();
    for (const row of page.annotations) {
      if (paged.has(row.id)) expect(row).toEqual(paged.get(row.id));
      paged.set(row.id, row);
    }
    after = page.nextCursor ? '&after=' + page.nextCursor : '';
  } while (after);
  expect([...paged.keys()].sort()).toEqual(complete.annotations.map((row) => row.id).sort());
  expect(complete.annotations).toContainEqual(decision);
  expect(complete.annotations.map((row) => row.kind)).toContain('official-settlement');
  expect(await store.readOpeningRound(round)).toEqual(opening);
});

it('reads an unobserved round without creating tables and rejects invalid times, cursors and repeated parameters', async () => {
  const missing = await query();
  expect(missing.headers.get('cache-control')).toBe('no-store');
  expect(await missing.json()).toMatchObject({
    round,
    status: 'unavailable',
    annotations: [],
    nextCursor: null,
  });
  expect(
    (await client.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows,
  ).toHaveLength(0);
  for (const extra of [
    '&asOf=' + (time + 1),
    '&asOf=NaN',
    '&limit=0',
    '&after=1',
    '&limit=1&limit=2',
    '&extra=1',
  ])
    expect((await query(extra)).status).toBe(400);
  const remote = await GET(
    new Request('http://nonlocal.test/api/research/round-annotations?startsAt=' + marketStart),
  );
  expect([401, 403, 503]).toContain(remote.status);
});
