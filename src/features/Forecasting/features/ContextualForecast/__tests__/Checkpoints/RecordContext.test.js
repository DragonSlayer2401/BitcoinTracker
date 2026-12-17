/** @jest-environment node */
import { createClient } from '@libsql/client';
import { randomUUID } from 'node:crypto';
import { getOpeningRound } from '../../../RoundForecast/utils/roundSchedule.utils';
import {
  marketAt,
  marketStart,
  patternFeeds,
} from '../../../RoundForecast/__tests__/helpers/openingFixtures';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { chartCollectorEventVersion } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  readOpeningPriceInputs,
  createOpeningRoundObserver,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { createCheckpointObserver } from '@/services/research/contextual/checkpointObserver.service';
import {
  readContextReport,
  replayContext,
} from '@/services/research/contextual/contextual.repository';
import { advanceContextLearning } from '@/services/research/contextual/contextTraining.repository';
import { readContextDataset } from '@/services/research/contextual/contextDataset.repository';
import { replayOpening } from '@/services/research/probabilistic/opening.repository';
import { openingFeatureVersion } from '../../../ProbabilisticForecast/utils/inference.utils';
import { freezePacket, storeSource } from '@/services/research/probabilistic/receipts.repository';
import {
  trainContextModels,
  contextFeatureSchemaVersion,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.utils';
import { checkpointAt, validContextTiming } from '../../utils/contextTiming.utils';
import { readContextTape } from '../../utils/contextTape.utils';
import { buildContextForecast } from '../../utils/contextForecast.utils';

jest.mock('server-only', () => ({}));
const round = getOpeningRound(marketStart);
const cutoff = marketStart - 60000;
const packetAt = (at, feeds = patternFeeds(at)) => {
  const evidence = { marketData: feeds };
  const prices = readOpeningPriceInputs(at, evidence);
  return freezePacket(round, at, { ...evidence, ...prices }, null, null);
};
let client, clock, repository;
beforeEach(async () => {
  client = createClient({ url: ':memory:' });
  clock = cutoff;
  repository = createResearchRepository({ client, now: () => clock });
  await repository.initialize();
});
afterEach(() => client.close());

it('admits only the half-open checkpoint containing both clocks', () => {
  for (const [offset, name] of [
    [-60001, null],
    [-60000, 'T-60'],
    [-30000, 'T-30'],
    [-15000, 'T-15'],
    [-5000, 'T-5'],
    [-1, 'T-5'],
    [0, 'T'],
    [4999, 'T'],
    [5000, 'T+5'],
    [15000, 'T+15'],
    [30000, 'T+30'],
    [45000, null],
  ])
    expect(checkpointAt(marketStart, marketStart + offset)).toBe(name);
  const candidate = {
    ...round,
    decisionAt: marketStart - 2,
    issuedAt: marketStart,
    checkpoint: 'T-5',
  };
  expect(validContextTiming(candidate)).toBe(false);
  const published = {
    ...round,
    decisionAt: marketStart,
    issuedAt: marketStart + 1,
    checkpoint: 'target',
    target: 50000,
  };
  expect(validContextTiming({ ...published, targetAvailableAt: marketStart + 1 })).toBe(false);
  expect(validContextTiming({ ...published, targetAvailableAt: marketStart })).toBe(true);
});

it('derives complete execution bars from confirmed retained trades and rejects stale and future snapshots', () => {
  const tape = {
    trades: Array.from({ length: 60 }, (_, i) => ({
      time: cutoff + i * 1000,
      receivedAt: cutoff + i * 1000 + 1,
      price: 50000 + i,
      size: 1,
    })),
    availableAt: marketStart,
    completeSince: cutoff + 1,
    confirmedThrough: marketStart,
  };
  const summary = readContextTape(tape, marketStart);
  expect(summary.frames[5]).toHaveLength(11);
  expect(summary.frames[15]).toHaveLength(3);
  expect(summary.frames[30]).toHaveLength(1);
  expect(summary.frames[30][0]).toMatchObject({ open: 50030, close: 50059, volume: 30 });
  expect(readContextTape(tape, marketStart - 1)).toBeNull();
  expect(readContextTape(tape, marketStart + 5001)).toBeNull();
  const packet = packetAt(cutoff);
  const forecast = buildContextForecast(packet, 'T-60');
  expect(forecast).toMatchObject({
    featureSchemaVersion: contextFeatureSchemaVersion,
    price: 50060,
  });
  expect(buildContextForecast({ ...packet, tape: summary }, 'T-60')).toEqual(forecast);
  expect(buildContextForecast({ ...packet, decisionAt: cutoff + 9000 }, 'T-60')).toBeNull();
  expect(buildContextForecast({ ...packet, observedPrices: null }, 'T-60')).toBeNull();
});

it('keeps only the index prefix received by the pre-open cutoff, without using it as a published target', () => {
  const packet = packetAt(marketStart - 15000);
  const sample = {
    eventAt: cutoff + 1000,
    receivedAt: cutoff + 1100,
    availableAt: cutoff + 1200,
    value: '50001.25',
    sourceId: 'cf-brti',
    provenance: 'kalshi-cfbenchmarks-value',
  };
  packet.openingSamples.brti = [
    sample,
    sample,
    {
      ...sample,
      value: '50100',
      eventAt: cutoff + 2000,
      receivedAt: cutoff + 2200,
      availableAt: packet.decisionAt + 1,
    },
  ];
  const trade = {
    eventAt: cutoff + 1000,
    tradeAt: cutoff + 900,
    receivedAt: cutoff + 100,
    heartbeatAt: cutoff + 200,
    confirmedThrough: cutoff + 1000,
    availableAt: cutoff + 1100,
    price: 50002,
  };
  packet.openingSamples.coinbase = [trade, { ...trade, eventAt: cutoff + 2000, price: 50123 }];
  const forecast = buildContextForecast(packet, 'T-15');
  expect(forecast.opening.proxyAverage).toBe(50002);
  expect(forecast.opening.proxyCount).toBe(1);
  expect(forecast.opening.official).toMatchObject({ observedAverage: 50001.25, observedCount: 1 });
  expect(forecast.target).toBeNull();
  packet.openingSamples.brti.push({ ...sample, value: '50001.26' });
  expect(buildContextForecast(packet, 'T-15').opening.official.status).toBe('conflicting');
});

const collect = () =>
  createCheckpointObserver({
    read: () => {
      const markets = clock >= marketStart + 2500 ? [marketAt(clock, 50001)] : [];
      return {
        observedAt: clock,
        evidence: { marketData: patternFeeds(clock), markets, marketAvailableAt: clock },
        markets,
        marketAvailableAt: clock,
      };
    },
    now: () => clock,
    write: repository.recordContextCheckpoint,
  });

it('keeps nine independent receipts and scores neither skipped slots nor a delayed signal as on-time', async () => {
  const tick = collect();
  for (const offset of [-59990, -30000, -15000, -5000, 0, 2000, 2500, 5000, 15000, 30000]) {
    clock = marketStart + offset;
    await tick();
    await tick();
  }
  const history = (
    await client.execute(
      'SELECT checkpoint,decision_at,payload FROM contextual_snapshots ORDER BY decision_at',
    )
  ).rows;
  expect(history.map((r) => r.checkpoint)).toEqual([
    'T-60',
    'T-30',
    'T-15',
    'T-5',
    'T',
    'target',
    'T+5',
    'T+15',
    'T+30',
  ]);
  expect(history[0].decision_at).toBe(cutoff + 10);
  expect(JSON.parse(history[4].payload).target).toBeNull();
  expect(JSON.parse(history[5].payload).targetAvailableAt).toBe(marketStart + 2500);
  expect(await replayContext(client, marketStart, 'target')).toMatchObject({ status: 'exact' });
  const early = await repository.readOpeningRound(round, marketStart);
  expect(early.contextualCheckpoints).toHaveLength(5);
  expect(early.decision).toBeNull();
  expect((await client.execute('SELECT count(*) AS n FROM probabilistic_openings')).rows[0].n).toBe(
    0,
  );
  clock = marketStart;
  expect(await repository.recordContextCheckpoint(packetAt(marketStart - 1), 'T-5')).toBe(false);
});

it('keeps checking for a late official target while the next opening is being observed', async () => {
  clock = round.expiresAt - 30000;
  const tick = collect();
  await tick();
  const records = (
    await client.execute('SELECT starts_at,checkpoint FROM contextual_snapshots ORDER BY starts_at')
  ).rows;
  expect(records).toEqual([
    { starts_at: round.startsAt, checkpoint: 'target' },
    { starts_at: round.expiresAt, checkpoint: 'T-30' },
  ]);
});

const issueOriginal = async () => {
  const evidence = { marketData: patternFeeds(clock) };
  await createOpeningRoundObserver(repository).predictNext(
    clock,
    () => readOpeningPriceInputs(clock, evidence),
    evidence,
  );
};
const settle = async () => {
  clock = marketStart + 1000;
  const reference = marketAt(clock, 50001);
  await repository.observeOpeningRound({
    round,
    observedAt: clock,
    market: reference,
    marketAvailableAt: clock,
  });
  clock = round.expiresAt + 5000;
  const market = {
    ...reference,
    receivedAt: clock,
    settledAt: clock,
    status: 'finalized',
    result: 'yes',
    settlementPrice: 50001,
  };
  const recorderId = randomUUID();
  await repository.persistChartEvidence([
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
  await repository.maintainRoundReviews();
};

it('reconstructs a verified prior V3 packet once without altering any live call, training or publication', async () => {
  await issueOriginal();
  await settle();
  await client.execute(
    "INSERT INTO probabilistic_training(published_at,examples,status,report) VALUES(1,14,'collecting','{}')",
  );
  const original = (await client.execute('SELECT * FROM probabilistic_openings')).rows;
  const progress = (await client.execute('SELECT * FROM probabilistic_training')).rows;
  expect(await advanceContextLearning(client, () => clock)).toMatchObject({
    eligible: 1,
    reconstruction: { added: 1 },
  });
  expect(await advanceContextLearning(client, () => clock + 1)).toMatchObject({
    reconstruction: { added: 0 },
  });
  expect(await replayOpening(client, marketStart)).toMatchObject({
    status: 'exact',
    featureSchemaVersion: openingFeatureVersion,
  });
  expect(await replayContext(client, marketStart, 'T-60')).toMatchObject({
    status: 'exact',
    provenance: 'reconstructed',
  });
  expect((await client.execute('SELECT * FROM probabilistic_openings')).rows).toEqual(original);
  expect((await client.execute('SELECT * FROM probabilistic_training')).rows).toEqual(progress);
  expect(
    (await readContextReport(client, clock + 1)).performance.checkpoints['T-60'].scheduled,
  ).toBe(0);
  expect((await repository.readOpeningRound(round)).contextual).toBeUndefined();
});

it('scores prints independently of settlement and discards damaged source packets even after indexing', async () => {
  const tick = collect();
  await tick();
  clock = marketStart + 5000;
  await tick();
  clock = round.expiresAt + 5000;
  await client.execute({
    sql: 'INSERT INTO contextual_trade_minutes VALUES(?,?,?,?,?,?)',
    args: [
      marketStart,
      marketAt(marketStart + 5000, 50001).ticker,
      marketStart + 60000,
      clock,
      850000,
      230000,
    ],
  });
  const before = await readContextDataset(client, clock);
  expect(before.rows.find((item) => item.checkpoint === 'T-60').execution.UP).toEqual({
    entryPrice: null,
    net: null,
    hit85: true,
  });
  expect(before.damaged).toBe(0);
  await client.execute(
    "UPDATE probabilistic_sources SET compressed=x'00' WHERE digest IN (SELECT source_hash FROM contextual_snapshots WHERE checkpoint='T-60')",
  );
  const after = await readContextDataset(client, clock);
  expect(after.damaged).toBe(1);
  expect(after.rows.find((item) => item.checkpoint === 'T-60').features).toBeUndefined();
});

it('trains the shadow independently, publishes only after the fitting cutoff and learns from a subsequent verified observation', async () => {
  const examples = Array.from({ length: 480 }, (_, i) => {
    const startsAt = marketStart - (500 - i) * 900000;
    return {
      startsAt,
      expiresAt: startsAt + 900000,
      decisionAt: startsAt - 60000,
      issuedAt: startsAt - 59000,
      settledAt: startsAt + 910000,
      provenance: 'prospective',
      featureSchemaVersion: contextFeatureSchemaVersion,
      checkpoint: 'T-60',
      direction: i % 2 ? 'UP' : 'DOWN',
      features: {
        momentum_return5: Math.sin(i),
        rawReturn: Math.cos(i),
        trendEfficiency: Math.sin(i + 10),
        structuralRisk: i % 3,
        frameTransition: i % 5,
        objectiveBalance: i % 4,
      },
    };
  });
  const publishedAt = clock - 1;
  const { artifact } = trainContextModels(examples, publishedAt);
  const id = await storeSource(client, artifact);
  await client.execute({
    sql: "INSERT INTO contextual_runs(published_at,schema_version,artifact_id,history_hashes,report_hash,cohort_key) VALUES(?,?,?,'{}','synthetic','test')",
    args: [publishedAt, contextFeatureSchemaVersion, id],
  });
  await issueOriginal();
  const before = await repository.readOpeningRound(round, clock);
  const tick = collect();
  await tick();
  const view = await repository.readOpeningRound(round, clock);
  expect(view.contextual.predictions.G).toMatchObject({
    probabilityUp: expect.any(Number),
    direction: expect.stringMatching(/UP|DOWN/),
  });
  expect(view.decision).toEqual(before.decision);
  expect(await replayContext(client, marketStart, 'T-60')).toMatchObject({ status: 'exact' });
  await settle();
  expect(await advanceContextLearning(client, () => clock)).toMatchObject({ eligible: 1 });
  const report = await readContextReport(client, clock);
  expect(report.performance.checkpoints['T-60'].models.G.scored).toBe(1);
  expect(report.performance.checkpoints['T+5'].models.G.coverage).toBe(0);
  expect((await client.execute('SELECT * FROM probabilistic_deployments')).rows).toHaveLength(0);
});
