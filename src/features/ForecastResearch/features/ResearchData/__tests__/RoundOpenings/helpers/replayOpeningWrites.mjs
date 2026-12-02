import assert from 'node:assert/strict';
import { createClient } from '@libsql/client/node';
import { createResearchRepository } from '@/services/research/research.repository';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { getRoundAnnotations } from '@/features/Forecasting/features/ChartAnnotations/utils/roundAnnotations.utils';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { marketStart } from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import {
  createOpeningTechnical,
  createOpeningDecision,
  getOpeningRound,
  openingGraceMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import {
  indexFeeds,
  coinbaseFeeds,
  observe,
  marketAt,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';

const round = getOpeningRound(marketStart);
const snapshot = (feeds) => {
  const { sample, structure } = observe(feeds);
  return createOpeningTechnical(round, sample, structure);
};
const url = process.argv[3];
let clients = [];
let time = marketStart + 200;
const connect = () => {
  const client = createClient({ url });
  clients.push(client);
  return createResearchRepository({ client, now: () => time });
};
const race = async () => {
  const first = connect();
  const second = connect();
  const originalChart = snapshot(indexFeeds(marketStart));
  const spotChart = snapshot(coinbaseFeeds(marketStart));
  assert.notEqual(originalChart.series.sourceId, spotChart.series.sourceId);
  const submit = (store, technical) =>
    store.observeOpeningRound({ round, technical, observedAt: time });
  // Before an observer submits evidence, selecting a round has no write side effect.
  assert.equal(await first.readOpeningRound(round), null);
  const tables = await clients[0].execute(
    "SELECT name FROM sqlite_master WHERE name LIKE 'round_opening%'",
  );
  assert.equal(tables.rows.length, 0);
  const [a, b] = await Promise.all([submit(first, originalChart), submit(second, spotChart)]);
  assert.deepEqual(a, b);
  assert.partialDeepStrictEqual(a, {
    status: 'awaiting-reference',
    technicalIssuedAt: time,
    decision: null,
  });
  assert(
    [originalChart.series.sourceId, spotChart.series.sourceId].includes(
      a.technical.series.sourceId,
    ),
  );
  const beforeReference = time;
  assert.equal(await first.readOpeningRound(round, time - 1), null);
  await Promise.all([submit(first, originalChart), submit(second, spotChart)]);
  time += 90_000;
  const low = marketAt(time, 49_900);
  const high = marketAt(time, 50_100);
  const bind = (store, market) =>
    store.observeOpeningRound({ round, market, marketAvailableAt: time, observedAt: time });
  const [left, right] = await Promise.all([bind(first, low), bind(second, high)]);
  assert.equal(JSON.stringify(left), JSON.stringify(right));
  assert.equal(left.status, 'issued');
  const winner = left.decision.reference.target === low.target ? low : high;
  assert.deepEqual(left.decision, createOpeningDecision(round, a.technical, winner, time, time));
  assert.deepEqual(await second.readOpeningRound(round, beforeReference), a);
  time += 10_000;
  // A refresh of losing evidence with new receipt/availability times is the same conflict.
  for (const strike of [49_900, 50_100])
    assert.deepEqual(await bind(second, marketAt(time, strike)), left);
  const audit = await clients[0].execute(
    'SELECT kind,COUNT(*) AS n FROM round_opening_conflicts GROUP BY kind ORDER BY kind',
  );
  assert.deepEqual(
    audit.rows.map(({ kind, n }) => [kind, n]),
    [
      ['reference', 1],
      ['technical', 1],
    ],
  );
  const assess = (store, reason) =>
    store.appendRoundAssessment({
      opening: left,
      observedAt: time,
      assess: (previous, issuedAt) => ({
        id: String(time),
        observedAt: time,
        issuedAt,
        previousAssessmentId: previous?.id ?? null,
        openingDecisionAt: left.decision.issuedAt,
        thesis: { status: 'viable', reason },
        positions: [],
        outcome: null,
      }),
    });
  const [web, collector] = await Promise.all([assess(first, 'web'), assess(second, 'collector')]);
  assert.deepEqual(web, collector);
  for (const client of clients) client.close();
  clients = [];
  const restarted = connect();
  time = round.expiresAt + 100;
  assert.deepEqual((await restarted.readRoundAssessmentHistory(round)).rows, [web]);
  assert.equal(JSON.stringify(await restarted.readOpeningRound(round)), JSON.stringify(left));
  assert.deepEqual(await bind(restarted, high), left);
  assert.equal(await restarted.readOpeningRound(getOpeningRound(round.expiresAt)), null);
};
const keepSide = async (side, strike, feeds) => {
  const store = connect();
  const technical = snapshot(feeds(marketStart));
  const args = {
    round,
    technical,
    market: marketAt(time, strike),
    marketAvailableAt: time,
    observedAt: time,
  };
  const original = await store.observeOpeningRound(args);
  assert.equal(original.decision.side, side);
  time += 60_000;
  const later = {
    ...args,
    market: marketAt(time, 51_000),
    technical: snapshot(indexFeeds(marketStart, 51_000)),
    marketAvailableAt: time,
    observedAt: time,
  };
  assert.deepEqual(await store.observeOpeningRound(later), original);
  const nextRound = getOpeningRound(round.expiresAt);
  time = nextRound.startsAt + 200;
  const next = await store.observeOpeningRound({
    round: nextRound,
    market: args.market,
    marketAvailableAt: args.marketAvailableAt,
    observedAt: time,
  });
  assert.partialDeepStrictEqual(next, {
    round: nextRound,
    status: 'awaiting-opening',
    technical: null,
    decision: null,
  });
  assert.deepEqual(await store.readOpeningRound(round), original);
};
const delayedWrite = async () => {
  const store = connect();
  const technical = snapshot(indexFeeds(marketStart));
  const timely = marketStart + openingGraceMs - 1;
  const market = marketAt(timely, 49_900);
  time = marketStart + openingGraceMs;
  const missed = await store.observeOpeningRound({ round, technical, observedAt: time });
  assert.partialDeepStrictEqual(missed, {
    status: 'missed-opening',
    technical: null,
    decision: null,
    missedAt: time,
  });
  time += 100;
  assert.deepEqual(
    await store.observeOpeningRound({
      round,
      technical,
      market,
      marketAvailableAt: timely,
      observedAt: time,
    }),
    missed,
  );
  time = round.expiresAt;
  const delayed = await store.observeOpeningRound({
    round,
    technical,
    market,
    marketAvailableAt: timely,
    observedAt: timely,
  });
  assert.partialDeepStrictEqual(delayed, {
    status: 'missing-reference',
    technical,
    technicalObservedAt: timely,
    technicalIssuedAt: time,
    missedAt: missed.missedAt,
    decision: null,
  });
  assert.deepEqual(await store.readOpeningRound(round, round.expiresAt - 1), missed);
  assert.deepEqual(await connect().readOpeningRound(round), delayed);
};
const warmup = async () => {
  const writer = connect();
  const reader = connect();
  time = round.startsAt - 1;
  const recentAt = time;
  const oldAt = recentAt - 10000;
  const save = (store, slot, at, evidence) =>
    store.saveOpeningWarmup({ round: slot, observedAt: at, evidence });
  const index = (at, status = 'live') => ({
    marketData: {
      presentationBenchmark: { status },
      benchmarkAvailableAt: at,
      chartReferenceBatch: { receivedAt: at, rows: [] },
    },
  });
  const spot = (at) => ({ marketData: { candles: [{ close: 50100 }], candlesAvailableAt: at } });
  const checkpoint = (at) => ({
    version: 'technical-structure-checkpoint-v1',
    sourceId: 'cf-brti',
    provenance: 'original-recording',
    decisionAt: at,
  });
  const lateIndex = recentAt - 2000;
  assert.equal(await reader.readOpeningWarmup(round), null);
  // A worker with only spot and a worker with only BRTI may complete in either order.
  await Promise.all([
    save(writer, round, recentAt, spot(recentAt)),
    save(reader, round, lateIndex, index(lateIndex)),
  ]);
  const original = await reader.readOpeningWarmup(round);
  assert.partialDeepStrictEqual(original, {
    observedAt: recentAt,
    evidence: {
      marketData: {
        presentationBenchmark: { status: 'live' },
        benchmarkAvailableAt: lateIndex,
        candlesAvailableAt: recentAt,
        candles: [{ close: 50100 }],
      },
    },
  });
  assert.deepEqual(await save(reader, round, oldAt, index(oldAt, 'stale')), { written: false });
  // Independent sources at an identical heartbeat time are both admitted.
  await save(reader, round, recentAt, {
    model: { id: 'prior' },
    modelAvailableAt: recentAt,
    structureCheckpoint: checkpoint(oldAt),
  });
  await save(writer, round, recentAt, { structureCheckpoint: checkpoint(lateIndex) });
  assert.deepEqual(
    await save(writer, round, recentAt, { structureCheckpoint: checkpoint(round.startsAt + 1000) }),
    { written: false },
  );
  await save(reader, round, recentAt, index(recentAt, 'unavailable'));
  assert.partialDeepStrictEqual(await reader.readOpeningWarmup(round), {
    observedAt: recentAt,
    evidence: {
      structureCheckpoint: checkpoint(lateIndex),
      model: { id: 'prior' },
      marketData: {
        presentationBenchmark: { status: 'unavailable' },
        benchmarkAvailableAt: recentAt,
        candlesAvailableAt: recentAt,
      },
    },
  });
  assert.equal(await reader.readOpeningRound(round), null);
  const next = getOpeningRound(round.expiresAt);
  time = next.startsAt - 20000;
  assert.deepEqual(await save(reader, next, time, spot(time)), { written: true });
  assert.deepEqual(await save(writer, round, oldAt, index(oldAt)), { written: false });
  assert.equal(await reader.readOpeningWarmup(round), null);
  const stored = await connect().readOpeningWarmup(next);
  assert.equal(stored.observedAt, time);
  assert.equal(stored.evidence.marketData.benchmarkAvailableAt, undefined);
  assert.equal(stored.evidence.marketData.candlesAvailableAt, time);
  await assert.rejects(save(writer, next, next.startsAt - 20001, {}), { status: 400 });
  await assert.rejects(save(writer, next, next.startsAt, {}), { status: 400 });
};
const upgrade = async () => {
  const writer = connect();
  const peer = connect();
  const archive = clients[0];
  await archive.executeMultiple(`
    CREATE TABLE round_openings (round_key TEXT PRIMARY KEY,issued_at INTEGER NOT NULL,
      observed_at INTEGER NOT NULL,content_hash TEXT NOT NULL,technical TEXT NOT NULL);
    CREATE TABLE round_opening_decisions (round_key TEXT PRIMARY KEY REFERENCES round_openings(round_key),
      issued_at INTEGER NOT NULL,decision TEXT NOT NULL);
    CREATE TABLE round_monitoring_assessments (sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      round_key TEXT NOT NULL REFERENCES round_openings(round_key),observed_at INTEGER NOT NULL,
      issued_at INTEGER NOT NULL,settled INTEGER NOT NULL DEFAULT 0,payload TEXT NOT NULL,
      UNIQUE(round_key,observed_at));
  `);
  const archiveRows = [
    {
      outcome: { result: 'yes' },
      positions: [{ evidenceStatus: 'available', holdingStatus: 'settled' }],
    },
    {
      outcome: { result: 'no' },
      positions: [{ evidenceStatus: 'available', holdingStatus: 'held' }],
    },
    {
      outcome: { result: 'yes' },
      positions: [{ evidenceStatus: 'unavailable', holdingStatus: 'none' }],
    },
    { outcome: null, positions: [] },
  ];
  const archivedRounds = archiveRows.map((_, index) =>
    getOpeningRound(marketStart - (index + 1) * (round.expiresAt - round.startsAt)),
  );
  for (const [index, entry] of archiveRows.entries()) {
    const prior = archivedRounds[index];
    await archive.batch(
      [
        {
          sql: "INSERT INTO round_openings VALUES (?,?,?,'archived','{}')",
          args: [prior.key, prior.startsAt, prior.startsAt],
        },
        {
          sql: "INSERT INTO round_opening_decisions VALUES (?,?,'{}')",
          args: [prior.key, prior.startsAt],
        },
        {
          sql: 'INSERT INTO round_monitoring_assessments(round_key,observed_at,issued_at,settled,payload) VALUES (?,?,?,?,?)',
          args: [
            prior.key,
            prior.expiresAt,
            prior.expiresAt,
            Number(Boolean(entry.outcome)),
            JSON.stringify(entry),
          ],
        },
      ],
      'write',
    );
  }

  const observation = {
    round,
    technical: snapshot(indexFeeds(marketStart)),
    observedAt: time,
    market: marketAt(time, 49_900),
    marketAvailableAt: time,
  };
  const [first, second] = await Promise.all([
    writer.observeOpeningRound(observation),
    peer.observeOpeningRound(observation),
  ]);
  assert.equal(first.status, 'issued');
  assert.deepEqual(first, second);
  const restarted = connect();
  await restarted.initialize();
  assert.deepEqual(await restarted.readOpeningRound(round), first);
  const { rows } = await archive.execute(
    'SELECT sequence,settled,reconciled,payload FROM round_monitoring_assessments ORDER BY sequence',
  );
  assert.deepEqual(
    rows.map(({ sequence, settled, reconciled, payload }) => [
      sequence,
      settled,
      reconciled,
      payload,
    ]),
    archiveRows.map((entry, index) => [
      index + 1,
      Number(Boolean(entry.outcome)),
      index === 0 ? 1 : 0,
      JSON.stringify(entry),
    ]),
  );
  assert.deepEqual(await restarted.nextRoundForSettlement(marketStart), archivedRounds[1]);
};
const preRound = async () => {
  const writer = connect();
  const peer = connect();
  const cutoff = marketStart - 60_000;
  time = cutoff + 60;
  const technicalAt = (tick, price, sign, targetRound = round) => {
    const { sample, structure } = observe(indexFeeds(tick, price, sign * 0.02), tick);
    return createNextRoundTechnical(targetRound, sample, structure);
  };
  const publish = (store, technical) =>
    store.observeOpeningRound({ round, observedAt: cutoff, technical });
  const [first, competing] = await Promise.all([
    publish(writer, technicalAt(cutoff, 50_000, 1)),
    publish(peer, technicalAt(cutoff, 49_000, -1)),
  ]);
  assert.deepEqual(competing, first);
  assert.equal(first.status, 'issued');
  assert.ok(['UP', 'DOWN'].includes(first.decision.side));
  assert.equal(first.decision.issuedAt, time);
  assert.equal(first.decision.reference, null);
  assert.equal(await peer.readOpeningRound(round, time - 1), null);
  const savedDecision = async () =>
    (await clients[0].execute('SELECT decision FROM round_opening_decisions')).rows[0].decision;
  const immutablePayload = await savedDecision();
  const annotate = (opening, asOf) =>
    getRoundAnnotations({
      opening,
      asOf,
      series: opening.technical.series,
      provenance: opening.technical.provenance,
    });
  const preMarkers = annotate(first, time);
  const openingMarker = preMarkers.find((marker) => marker.kind === 'round-opening');
  assert.equal(openingMarker.evidence.side, first.decision.side);
  assert.equal(openingMarker.detectedAt, time);
  assert.equal(
    preMarkers.some((marker) => marker.kind === 'contract-target'),
    false,
  );

  time = marketStart + 10_000;
  const market = marketAt(time, 50_000);
  const monitor = createRoundMonitor({
    repository: writer,
    now: () => time,
    loadMarket: () => market,
  });
  const assess = async (opening) => {
    const { sample, structure } = observe(indexFeeds(time), time);
    return monitor.observe({ opening, sample, structure, market, marketAvailableAt: time });
  };
  const unbound = await assess(first);
  assert.equal(unbound.thesis.side, first.decision.side);
  assert.equal(unbound.positions[0].evidenceStatus, 'unavailable');
  time += 100;
  const attach = (store, terms) =>
    store.observeOpeningRound({
      round,
      observedAt: time,
      market: terms,
      marketAvailableAt: terms.receivedAt,
      preRoundOnly: true,
    });
  const [bound, alternative] = await Promise.all([
    attach(writer, market),
    attach(peer, marketAt(time, 49_999)),
  ]);
  assert.deepEqual(alternative, bound);
  assert.equal(bound.decision.reference.recordedAt, time);
  assert.equal(bound.decision.side, first.decision.side);
  assert.equal(bound.decision.issuedAt, first.decision.issuedAt);
  const correctMarket =
    bound.decision.reference.target === market.target ? market : marketAt(time, 49_999);
  const peerRestart = connect();
  assert.deepEqual((await peerRestart.readOpeningRound(round, time - 1)).decision, first.decision);
  assert.deepEqual((await peerRestart.readOpeningRound(round, time)).decision, bound.decision);
  assert.deepEqual(
    annotate(bound, time - 1).find((row) => row.kind === 'round-opening'),
    openingMarker,
  );
  assert.deepEqual(
    annotate(bound, time).find((row) => row.kind === 'round-opening'),
    openingMarker,
  );
  assert.equal(
    annotate(bound, time).find((row) => row.kind === 'contract-target').availableAt,
    time,
  );
  assert.equal(await peer.nextRoundForSettlement(time), null);
  assert.equal(await savedDecision(), immutablePayload);

  time = round.expiresAt + 1000;
  assert.deepEqual(await peerRestart.nextRoundForSettlement(time), round);
  const finalMarket = {
    ...correctMarket,
    receivedAt: time,
    status: 'finalized',
    result: 'yes',
    settledAt: time,
    settlementPrice: 50100,
  };
  const settlementMonitor = createRoundMonitor({
    repository: peerRestart,
    now: () => time,
    loadMarket: () => finalMarket,
  });
  await settlementMonitor.checkSettlement();
  assert.equal((await peer.readRoundAssessment(round)).outcome.result, 'yes');
  assert.equal(await peer.nextRoundForSettlement(time), null);
  assert.equal(await savedDecision(), immutablePayload);

  const next = getOpeningRound(round.expiresAt);
  const lastTimelyObservation = next.startsAt - 1000;
  const lateTechnical = technicalAt(lastTimelyObservation, 51_000, 1, next);
  const late = await peer.observeOpeningRound({
    round: next,
    observedAt: lastTimelyObservation,
    technical: lateTechnical,
  });
  assert.equal(late.technical, null);
  assert.equal(late.decision, null);
  // The deadline can also pass after SQLite accepts the INSERTs, before commit.
  let clockReads = 0;
  const delayedCommit = createResearchRepository({
    client: clients[0],
    now: () => (++clockReads < 3 ? lastTimelyObservation : next.startsAt),
  });
  const rolledBack = await delayedCommit.observeOpeningRound({
    round: next,
    observedAt: lastTimelyObservation,
    technical: lateTechnical,
  });
  assert.equal(rolledBack.decision, null);
  assert.equal(await peer.readOpeningRound(next, time), null);
  const missed = await peer.observeOpeningRound({
    round: next,
    observedAt: time,
    preRoundOnly: true,
  });
  assert.equal(missed.status, 'missed-opening');
};
const scenarios = {
  race,
  UP: () => keepSide('UP', 49900, indexFeeds),
  DOWN: () => keepSide('DOWN', 50100, indexFeeds),
  PASS: () => keepSide('PASS', 49900, coinbaseFeeds),
  delayedWrite,
  warmup,
  upgrade,
  preRound,
};
try {
  await scenarios[process.argv[2]]();
} finally {
  for (const client of clients) client.close();
}
