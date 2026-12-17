/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { createWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';
import { readRecoveryReport } from '@/services/research/roundMonitoring/recovery.repository';
import { storeSource, digest } from '@/services/research/probabilistic/receipts.repository';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  patternFeeds,
  marketStart,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';

jest.mock('server-only', () => ({}));

let at, client, repository;
const round = getOpeningRound(marketStart);
const market = () =>
  createSpecifiedMarket({
    now: at,
    roundingRuleEvidence: null,
    raw: createMarketMetadata({
      yes_bid_dollars: '0.49',
      yes_ask_dollars: '0.50',
      no_bid_dollars: '0.50',
      no_ask_dollars: '0.51',
      yes_bid_size_fp: '1',
      yes_ask_size_fp: '1',
    }),
  });
const loadFeeds = () => {
  const spotTicker = {
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price: 50010,
    time: at,
    receivedAt: at,
    availableAt: at,
  };
  return {
    markets: [market()],
    marketAvailableAt: at,
    evidence: {
      marketData: {
        ...patternFeeds(at),
        spotTicker,
        spotTickerAvailableAt: at,
        spotTrades: [spotTicker],
      },
    },
  };
};
const monitor = () =>
  createWebRoundMonitoring({
    repository,
    now: () => at,
    loadFeeds,
    recoveryArchive: null,
    loadMarket: null,
  });
const open = async () => {
  at = marketStart - 60000;
  const { sample, observedPrices } = readOpeningPriceInputs(at, { marketData: patternFeeds(at) });
  await repository.observeOpeningRound({
    round,
    observedAt: at,
    technical: createNextRoundTechnical(round, sample, sample.structure, observedPrices),
  });
  at = marketStart;
  return repository.observeOpeningRound({
    round,
    observedAt: at,
    market: market(),
    marketAvailableAt: at,
    preRoundOnly: true,
  });
};
const seed = async (count) => {
  const rows = [];
  for (let i = 1; i <= count; i++) {
    const startsAt = marketStart - (i + 1) * 900000;
    const payload = {
      officialAvailableAt: startsAt + 905000,
      officialReceipt: {
        marketTicker: 'fixture-' + i,
        target: 50000,
      },
    };
    const receipt = {
      ticker: 'fixture-' + i,
      target: 50000,
      features: { normalizedDistance: 0.5 },
    };
    rows.push({
      sql: `INSERT INTO round_learning_reviews(starts_at,expires_at,prediction,outcome,issue_status,outcome_status,payload)
      VALUES(?,?,'UP','UP','issued','verified',?)`,
      args: [startsAt, startsAt + 900000, JSON.stringify(payload)],
    });
    rows.push({
      sql: 'INSERT INTO recovery_observations(starts_at,observed_at,issued_at,checkpoint,payload) VALUES(?,?,?,900,?)',
      args: [startsAt, startsAt + 1000, startsAt + 1000, JSON.stringify(receipt)],
    });
  }
  await client.batch(rows);
};
beforeEach(async () => {
  at = marketStart;
  client = createClient({ url: ':memory:' });
  repository = createResearchRepository({ client, now: () => at });
  await repository.initialize();
});
afterEach(() => client.close());

it('persists unique independently scored observations without changing the opening', async () => {
  const original = await open();
  await seed(100);
  at += 1000;
  const tick = monitor();
  const reading = await tick(() => {});
  expect(reading.recoveryEstimate).toMatchObject({
    direction: original.decision.side,
    sampleCount: 100,
    status: 'Supported',
    distanceFromTarget: 10,
    settlement: { status: 'pending' },
  });
  const report = await readRecoveryReport(client, at);
  expect(report.latest).toEqual(reading.recoveryEstimate);
  expect(report.simulation.netProfit).toBeNull();
  at += 10000;
  await tick(() => {});
  const stored = await client.execute({
    sql: 'SELECT checkpoint,payload FROM recovery_observations WHERE starts_at=? ORDER BY observed_at',
    args: [marketStart],
  });
  expect(stored.rows.map((row) => row.checkpoint)).toEqual([900, null]);
  expect(JSON.parse(stored.rows[0].payload).quote).toMatchObject({
    usable: true,
    yesBidSize: 1,
    yesAsk: 0.5,
  });
  expect(await repository.readOpeningRound(round)).toEqual(original);
  expect((await readRecoveryReport(client, at + 16000)).latest).toBeNull();
});

it('uses only verified settlements that reached the recorder by the decision', async () => {
  await open();
  await seed(100);
  await client.execute({
    sql: `UPDATE round_learning_reviews SET payload=json_set(payload,'$.officialAvailableAt',?)
    WHERE starts_at=?`,
    args: [at + 5000, marketStart - 1800000],
  });
  at += 1000;
  const reading = await monitor()(() => {});
  expect(reading.recoveryEstimate).toMatchObject({
    sampleCount: 99,
    status: 'Insufficient evidence',
    probabilityWin: null,
  });
});

it('evaluates shadow-only calls, holds out pending reviews and settles a paper trade once', async () => {
  const source = await storeSource(client, { fixture: true });
  const payload = JSON.stringify({ direction: 'UP', probabilityUp: 0.65, role: 'shadow' });
  const row = [marketStart, round.expiresAt, at - 1000, at - 1000, source, null, payload];
  await client.execute({
    sql: `INSERT INTO probabilistic_openings
    (starts_at,expires_at,decision_at,issued_at,source_hash,artifact_id,payload,content_hash)
    VALUES(?,?,?,?,?,?,?,?)`,
    args: [...row, digest(JSON.stringify(row))],
  });
  await seed(100);
  const tick = monitor();
  for (const time of [1000, 2000]) {
    at = marketStart + time;
    expect(await tick(() => {})).toBeNull();
    const report = await readRecoveryReport(client, at);
    expect(report.latest).toMatchObject({ direction: 'UP', status: 'Supported' });
    expect(report.simulation.eligible).toBe(0);
  }
  const official = {
    officialAvailableAt: round.expiresAt + 1000,
    officialReceipt: {
      marketTicker: market().ticker,
      target: market().target,
    },
  };
  await client.execute({
    sql: `INSERT INTO round_learning_reviews
      (starts_at,expires_at,prediction,outcome,issue_status,outcome_status,payload)
      VALUES(?,?,NULL,'UP','skipped','verified',?)`,
    args: [marketStart, round.expiresAt, JSON.stringify(official)],
  });
  await client.execute({
    sql: `INSERT INTO round_learning_dirty(round_key,refresh_at) VALUES(?,0)`,
    args: [round.key],
  });
  expect((await readRecoveryReport(client, round.expiresAt + 1000)).checkpoints[0].scored).toBe(0);
  await client.execute({
    sql: 'UPDATE round_learning_dirty SET refresh_at=? WHERE round_key=?',
    args: [round.expiresAt + 60000, round.key],
  });
  for (const time of [1500, 12000]) {
    at = round.expiresAt + time;
    await repository.recordRecoveryObservation({ round: getOpeningRound(at), observedAt: at });
    const report = await readRecoveryReport(client, at);
    expect(report.simulation).toMatchObject({
      eligible: 1,
      filled: 1,
      settled: 1,
      unavailable: 0,
      netProfit: 0.4825,
    });
    expect(report.checkpoints[0]).toMatchObject({ scored: 1, accuracy: 1, alerts: 0 });
  }
});
