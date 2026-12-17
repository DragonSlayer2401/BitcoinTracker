/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import {
  patternFeeds,
  coinbaseFeeds,
  marketStart,
  marketAt,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import { trainCandidate } from '../../utils/training.utils';
import { digest, storeSource } from '@/services/research/probabilistic/receipts.repository';
import * as receipts from '@/services/research/probabilistic/receipts.repository';
import { forecastPacket } from '@/services/research/probabilistic/forecast.service';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { readShadow, replayOpening } from '@/services/research/probabilistic/opening.repository';
import {
  advanceLearning,
  readModelReport,
  rollbackProbabilisticModel,
} from '@/services/research/probabilistic/learning.repository';
import { forecastTiming } from '@/features/Forecasting/features/ProbabilisticForecast/utils/forecastTiming.utils';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { chartCollectorEventVersion } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import { randomUUID } from 'node:crypto';
jest.mock('server-only', () => ({}));
jest.mock('@/services/research/probabilistic/receipts.repository', () => ({
  __esModule: true,
  ...jest.requireActual('@/services/research/probabilistic/receipts.repository'),
}));

let client, clock, repo;
const round = getOpeningRound(marketStart);
const cutoff = marketStart - 60_000;
beforeEach(async () => {
  client = createClient({ url: ':memory:' });
  clock = cutoff;
  repo = createResearchRepository({ client, now: () => clock });
  await repo.initialize();
});
afterEach(() => client.close());

const predict = async (feeds) => {
  const evidence = { marketData: feeds };
  return createOpeningRoundObserver(repo).predictNext(
    clock,
    () => readOpeningPriceInputs(clock, evidence),
    evidence,
  );
};
const publish = async (action = 'shadow', publishedAt = cutoff - 1000) => {
  const rows = Array.from({ length: 480 }, (_, i) => {
    const startsAt = marketStart - (520 - i) * 900000;
    const decisionAt = startsAt - 60000;
    return {
      startsAt,
      expiresAt: startsAt + 900000,
      decisionAt,
      settledAt: startsAt + 905000,
      features: { momentum_return5: Math.sin(i) },
      outcome: i % 2 ? 'UP' : 'DOWN',
      anchor: { eventAt: decisionAt, availableAt: decisionAt, price: 50000 },
      target: 50001,
      close: i % 2 ? 50002 : 49999,
      evidence: { paths: [] },
    };
  });
  const { artifact } = trainCandidate(rows, publishedAt);
  const cohortHash = await storeSource(client, rows);
  const model = JSON.stringify({ ...artifact, cohortHash });
  const id = digest(model);
  await client.execute({
    sql: "INSERT INTO probabilistic_training(published_at,examples,status,artifact_id,artifact,report,cohort_hash) VALUES(?,480,'ready',?,?,'{}',?)",
    args: [publishedAt, id, model, cohortHash],
  });
  await client.execute({
    sql: "INSERT INTO probabilistic_deployments(recorded_at,effective_open,artifact_id,action,reason,evaluation) VALUES(?,?,?,?, 'test','{}')",
    args: [publishedAt, marketStart, id, action],
  });
  return id;
};

it('aligns the December 16 recorded cutoff with the full scheduled window', () => {
  const original = getOpeningRound(1797457500000);
  const timing = forecastTiming(original, 1797457440214, {
    eventAt: 1797457440000,
    availableAt: 1797457440214,
  });
  expect(timing).toMatchObject({
    horizonMs: 959786,
    observationHorizonMs: 960000,
    observationAgeMs: 214,
    closingWindow: { startAt: 1797458340000, endAt: 1797458400000 },
  });
});

it('adds the V3 tables to a V2-only store without rewriting decisions or requeuing the journal', async () => {
  const legacy = createClient({ url: ':memory:' });
  try {
    const original = await predict(patternFeeds(cutoff));
    const schema = await client.execute(
      "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'probabilistic_%' AND name NOT LIKE 'recovery_%' AND name NOT LIKE 'contextual_%' ORDER BY rowid",
    );
    await legacy.batch(schema.rows.map((row) => row.sql));
    const tables = ['round_openings', 'round_opening_decisions'];
    for (const table of tables) {
      const { columns, rows } = await client.execute('SELECT * FROM ' + table);
      await legacy.execute({
        sql: 'INSERT INTO ' + table + ' VALUES(' + columns.map(() => '?').join(',') + ')',
        args: columns.map((field) => rows[0][field]),
      });
    }
    const before = await legacy.execute('SELECT * FROM forecast_journal_dirty');
    const upgraded = createResearchRepository({ client: legacy, now: () => clock });
    await upgraded.initialize();
    expect((await upgraded.readOpeningRound(round)).decision).toEqual(original.decision);
    for (const table of tables) {
      const sql = 'SELECT * FROM ' + table;
      expect((await legacy.execute(sql)).rows).toEqual((await client.execute(sql)).rows);
    }
    expect((await legacy.execute('SELECT * FROM forecast_journal_dirty')).rows).toEqual(
      before.rows,
    );
    expect((await replayOpening(legacy, marketStart)).status).toBe('no_original_receipt');
    expect((await legacy.execute('SELECT * FROM recovery_observations')).rows).toHaveLength(0);
    expect((await legacy.execute('SELECT * FROM contextual_snapshots')).rows).toHaveLength(0);
    expect((await legacy.execute('SELECT * FROM contextual_training_inputs')).rows).toHaveLength(0);
  } finally {
    legacy.close();
  }
});

it('replays an early collection schema without mixing its distances with new conflict flags', async () => {
  const freeze = receipts.freezePacket;
  let packet;
  const legacy = jest.spyOn(receipts, 'freezePacket').mockImplementation((...args) => {
    packet = { ...freeze(...args), featureSchemaVersion: 'opening-features-v3.1' };
    return packet;
  });
  try {
    await predict(patternFeeds(cutoff));
  } finally {
    legacy.mockRestore();
  }
  const old = forecastPacket(packet, null);
  const current = forecastPacket({ ...packet, featureSchemaVersion: openingFeatureVersion }, null);
  expect(old.features.timing_proxySamples).toBeUndefined();
  expect(old.evidence.pressure).toBeUndefined();
  expect(current.features.timing_proxySamples).toBe(0);
  expect(current.evidence.pressure).toBeDefined();
  expect(() => forecastPacket(packet, {})).toThrow('Incompatible opening feature schema');
  expect(await replayOpening(client, marketStart)).toMatchObject({
    status: 'exact',
    featureSchemaVersion: 'opening-features-v3.1',
  });
  const report = await readModelReport(client, marketStart);
  expect(report.overall).toMatchObject({ scheduled: 1, v2Issued: 1, valid: 0 });
});

it('keeps the original V2 call after revisions, a newer fit and a restart', async () => {
  const first = await predict(patternFeeds(cutoff));
  expect(first.decision.modelVersion).toBe('coinbase-opening-path-v2');
  expect(first.probabilistic).toMatchObject({
    valid: true,
    direction: null,
    reason: 'insufficient_training_history',
  });
  const saved = JSON.stringify(first.decision);
  clock += 3000;
  await publish('shadow', clock);
  await predict(patternFeeds(clock, 50000, -1));
  const fresh = createResearchRepository({ client, now: () => clock });
  expect(JSON.stringify((await fresh.readOpeningRound(round)).decision)).toBe(saved);
  expect(await replayOpening(client, marketStart)).toMatchObject({
    status: 'exact',
    v2Matches: true,
    direction: null,
  });
  expect((await client.execute('SELECT count(*) AS n FROM probabilistic_openings')).rows[0].n).toBe(
    1,
  );
});

it('predicts without a V2 pattern and records verified settlement on the skipped round', async () => {
  const id = await publish();
  expect(await predict(coinbaseFeeds(cutoff))).toBeNull();
  const saved = await readShadow(client, marketStart, clock);
  expect(saved).toMatchObject({
    role: 'shadow',
    artifactId: id,
    v2Direction: null,
    timing: { horizonMs: 960000 },
    distribution: { status: 'estimated' },
  });
  expect(saved.probabilityUp + saved.probabilityDown).toBe(1);
  expect((await replayOpening(client, marketStart)).status).toBe('exact');
  clock = marketStart + 1000;
  await repo.observeOpeningRound({ round, observedAt: clock });
  clock = round.expiresAt + 5000;
  const market = {
    ...marketAt(marketStart, 50001),
    receivedAt: clock,
    settledAt: clock,
    status: 'finalized',
    result: 'yes',
    settlementPrice: 50001,
  };
  const recorderId = randomUUID();
  await repo.persistChartEvidence([
    {
      version: chartCollectorEventVersion,
      recorderId,
      event: 'outcome',
      eventId: 'chart:' + recorderId + ':' + market.ticker + ':outcome',
      contractTicker: market.ticker,
      contract: getKalshiContract(market),
      outcome: getKalshiOutcome(market, clock),
      recordedAt: clock,
    },
  ]);
  await repo.maintainRoundReviews();
  const report = await readModelReport(client, clock);
  expect(report.eligible).toBe(1);
  expect(report.candidate.newCoverage.scored).toBe(1);
  expect((await repo.readOpeningRound(round)).decision).toBeNull();
  expect(await advanceLearning(client, () => clock)).toMatchObject({ status: 'collecting' });
});

it('supports an activated call with no pattern and a future rollback without repainting', async () => {
  await publish('promoted');
  const active = await predict(coinbaseFeeds(cutoff));
  expect(active.decision.modelVersion).toBe('bitcoin-probabilistic-v3');
  expect(active.decision.side).toBe(active.probabilistic.direction);
  clock = marketStart + 1000;
  const market = marketAt(clock, 50001);
  const linked = await repo.observeOpeningRound({
    round,
    market,
    marketAvailableAt: clock,
    observedAt: clock,
  });
  expect(linked.decision.reference.target).toBe(50001);
  expect((await rollbackProbabilisticModel(client, clock, 'Safety check')).effective).toBe(
    round.expiresAt,
  );
  clock = round.expiresAt - 60000;
  expect((await predict(patternFeeds(clock))).decision.modelVersion).toBe(
    'coinbase-opening-path-v2',
  );
  expect((await repo.readOpeningRound(round)).decision.side).toBe(active.decision.side);
});

it('starts a fresh safety review after a completed look even if labels arrive late', async () => {
  await publish('promoted');
  await predict(patternFeeds(clock));
  const afterMaturity = round.expiresAt + 86400000;
  expect((await readModelReport(client, afterMaturity)).assessment).toMatchObject({
    look: 1,
    accumulated: 1,
  });
  await client.execute({
    sql: "INSERT INTO probabilistic_safety_reviews(deployment,look,cutoff,recorded_at,evaluation) VALUES(1,1,?,?,'{}')",
    args: [marketStart, afterMaturity],
  });
  expect((await readModelReport(client, afterMaturity + 1)).assessment).toMatchObject({
    look: 2,
    accumulated: 0,
  });
});

it.each([
  ['shadow', 'rejected'],
  ['promoted', 'rolled_back'],
])(
  'retires a tampered %s artifact immediately while preserving V2 availability',
  async (role, action) => {
    await publish(role);
    await client.execute("UPDATE probabilistic_training SET artifact='{}'");
    const opening = await predict(patternFeeds(clock));
    expect(opening.decision.modelVersion).toBe('coinbase-opening-path-v2');
    expect(opening.probabilistic.reason).toBe('artifact_verification_failed');
    expect((await advanceLearning(client, () => clock + 60001)).change.action).toBe(action);
    await expect(replayOpening(client, marketStart)).rejects.toThrow('damaged model');
  },
);

it('keeps a delayed candle attempt separate from the later winning input', async () => {
  await predict({ ...patternFeeds(clock), candlesAvailableAt: clock + 5 });
  clock += 5;
  const opening = await predict(patternFeeds(clock));
  expect(opening.probabilistic.timing.observationAgeMs).toBe(5);
  expect((await client.execute('SELECT count(*) AS n FROM probabilistic_attempts')).rows[0].n).toBe(
    1,
  );
  expect((await replayOpening(client, marketStart)).status).toBe('exact');
});
