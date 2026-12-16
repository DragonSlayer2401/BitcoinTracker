import assert from 'node:assert/strict';
import { createClient } from '@libsql/client/node';
import { exerciseSupportTrial } from './exerciseSupportTrial.mjs';
import { createResearchRepository } from '@/services/research/research.repository';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { getRoundAnnotations } from '@/features/Forecasting/features/ChartAnnotations/utils/roundAnnotations.utils';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { marketStart } from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  coinbaseFeeds,
  observe,
  marketAt,
  patternFeeds,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';

const round = getOpeningRound(marketStart);
const url = process.argv[3];
let clients = [];
let time = marketStart + 200;
const connect = () => {
  const client = createClient({ url });
  clients.push(client);
  return createResearchRepository({ client, now: () => time });
};
const technicalAt = (tick, price, sign, targetRound = round) => {
  const { sample, structure } = observe(patternFeeds(tick, price, sign), tick);
  return createNextRoundTechnical(targetRound, sample, structure);
};
const warmup = async () => {
  const writer = connect();
  const reader = connect();
  time = round.startsAt - 1;
  const recentAt = time;
  const oldAt = recentAt - 10000;
  const save = (store, slot, at, evidence) =>
    store.saveOpeningWarmup({ round: slot, observedAt: at, evidence });
  const trade = (at, price = 50_000) => ({
    marketData: {
      spotTicker: {
        price,
        time: at,
        receivedAt: at,
        availableAt: at,
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
      },
      spotTickerAvailableAt: at,
      spotTrades: [],
    },
  });
  const spot = (at) => ({ marketData: { candles: [{ close: 50100 }], candlesAvailableAt: at } });
  const checkpoint = (at) => ({
    version: 'technical-structure-checkpoint-v1',
    sourceId: 'coinbase-btc-usd',
    provenance: 'original-recording',
    decisionAt: at,
  });
  const tradeAt = recentAt - 2000;
  assert.equal(await reader.readOpeningWarmup(round), null);
  // A worker with only candles and a worker with only trades may complete in either order.
  await Promise.all([
    save(writer, round, recentAt, spot(recentAt)),
    save(reader, round, tradeAt, trade(tradeAt)),
  ]);
  const original = await reader.readOpeningWarmup(round);
  assert.partialDeepStrictEqual(original, {
    observedAt: recentAt,
    evidence: {
      marketData: {
        spotTicker: { price: 50_000 },
        spotTickerAvailableAt: tradeAt,
        candlesAvailableAt: recentAt,
        candles: [{ close: 50100 }],
      },
    },
  });
  assert.deepEqual(await save(reader, round, oldAt, trade(oldAt, 49_000)), { written: false });
  // Independent sources at an identical heartbeat time are both admitted.
  await save(reader, round, recentAt, {
    model: { id: 'prior' },
    modelAvailableAt: recentAt,
    structureCheckpoint: checkpoint(oldAt),
  });
  await save(writer, round, recentAt, { structureCheckpoint: checkpoint(tradeAt) });
  assert.deepEqual(
    await save(writer, round, recentAt, { structureCheckpoint: checkpoint(round.startsAt + 1000) }),
    { written: false },
  );
  await save(reader, round, recentAt, trade(recentAt, 51_000));
  assert.partialDeepStrictEqual(await reader.readOpeningWarmup(round), {
    observedAt: recentAt,
    evidence: {
      structureCheckpoint: checkpoint(tradeAt),
      model: { id: 'prior' },
      marketData: {
        spotTicker: { price: 51_000 },
        spotTickerAvailableAt: recentAt,
        candlesAvailableAt: recentAt,
      },
    },
  });
  assert.equal(await reader.readOpeningRound(round), null);
  const next = getOpeningRound(round.expiresAt);
  time = next.startsAt - 20000;
  assert.deepEqual(await save(reader, next, time, spot(time)), { written: true });
  assert.deepEqual(await save(writer, round, oldAt, trade(oldAt)), { written: false });
  assert.equal(await reader.readOpeningWarmup(round), null);
  const stored = await connect().readOpeningWarmup(next);
  assert.equal(stored.observedAt, time);
  assert.equal(stored.evidence.marketData.spotTickerAvailableAt, undefined);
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

  time = marketStart - 60_000;
  const observation = {
    round,
    technical: technicalAt(time, 50_000, 1),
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
      Number(Boolean(entry.outcome)),
      JSON.stringify(entry),
    ]),
  );
  assert.deepEqual(await restarted.nextRoundForSettlement(marketStart), archivedRounds[3]);
};
const preRound = async () => {
  const writer = connect();
  const peer = connect();
  const cutoff = marketStart - 60_000;
  time = cutoff + 60;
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
    const { sample, structure } = observe(coinbaseFeeds(time), time);
    return monitor.observe({ opening, sample, structure, market, marketAvailableAt: time });
  };
  const unbound = await assess(first);
  assert.equal(unbound.thesis.side, first.decision.side);
  assert.ok(!Object.hasOwn(unbound, 'positions'));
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
  assert.partialDeepStrictEqual(
    annotate(bound, time).find((row) => row.kind === 'contract-target'),
    {
      availableAt: time,
      label: 'Kalshi target',
      geometry: { type: 'point', points: [{ time, price: bound.decision.reference.target }] },
    },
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
  supportTrial: () => exerciseSupportTrial(url),
  warmup,
  upgrade,
  preRound,
};
try {
  await scenarios[process.argv[2]]();
} finally {
  for (const client of clients) client.close();
}
