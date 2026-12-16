import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@libsql/client/node';
import { GET } from '@/app/api/research/forecast-journal/route';
import { createResearchRepository } from '@/services/research/research.repository';
import { createRoundReviewRecorder } from '@/services/research/forecastJournal/forecastJournalRecording.service';
import { getJournalTradeScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';
import { getResearchWriteTransaction } from '@/services/research/research.connection';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createNextRoundDecision,
  createNextRoundTechnical,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  marketAt,
  marketStart,
  observe,
  patternFeeds,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';

const at = (index) => marketStart + openingRoundDurationMs * index;
let clock = at(35);
Date.now = () => clock;
const client = createClient({ url: process.env.TURSO_DATABASE_URL });
const writer = createResearchRepository({ client });
const request = (query = '') =>
  GET(new Request('http://localhost/api/research/forecast-journal' + query));
const read = async (query) => {
  const response = await request(query);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
};
const readCalls = (before) => read('?view=calls' + (before == null ? '' : '&before=' + before));
const original = (i, step = 1) => {
  const round = getOpeningRound(at(i));
  const now = round.startsAt - 60000;
  const { sample, structure } = observe(patternFeeds(now, 50000, step), now);
  const technical = createNextRoundTechnical(round, sample, structure, null);
  return {
    round,
    technical,
    observedAt: now,
    decision: createNextRoundDecision(round, technical, now),
  };
};
const official = (
  round,
  result,
  { ticker, target = 50000, recordedAt = round.expiresAt + 1000 } = {},
) => {
  const market = {
    ...marketAt(recordedAt, target),
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    receivedAt: recordedAt,
    status: 'finalized',
    result,
    settlementPrice: result === 'yes' ? target + 4 : target - 5,
  };
  if (ticker) market.ticker = ticker;
  const contract = getKalshiContract(market);
  const outcome = getKalshiOutcome(market, recordedAt);
  assert.ok(outcome);
  const recorderId = randomUUID();
  return {
    version: 'chart-collector-event-v1',
    recorderId,
    event: 'outcome',
    eventId: 'chart:' + recorderId + ':' + contract.ticker + ':outcome',
    contractTicker: contract.ticker,
    contract,
    recordedAt,
    outcome,
  };
};
const archived = async ({ round, technical, decision, observedAt }, connection = client) => {
  const text = JSON.stringify(technical);
  await connection.execute({
    sql: 'INSERT INTO round_openings VALUES(?,?,?,?,?)',
    args: [
      round.key,
      decision.issuedAt,
      observedAt,
      createHash('sha256').update(text).digest('hex'),
      text,
    ],
  });
  await connection.execute({
    sql: 'INSERT INTO round_opening_decisions VALUES(?,?,?)',
    args: [round.key, decision.issuedAt, JSON.stringify(decision)],
  });
};
const history = async () => {
  const empty = await read();
  assert.deepEqual(empty.accuracy, { correct: 0, incorrect: 0, scored: 0 });
  assert.deepEqual(empty.entries, []);
  assert.deepEqual(empty.reviews, []);
  assert.equal(empty.nextBefore, null);
  assert.equal(empty.reviewNextBefore, null);
  assert.ok(empty.learning);
  assert.deepEqual(await readCalls(), { accuracy: empty.accuracy, entries: [], nextBefore: null });
  assert.equal(
    (await client.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.length,
    0,
  );
  // Existing installations may have materialized excluded entries before the
  // directional-only journal migration. Include one with no surviving source.
  await client.executeMultiple(`CREATE TABLE forecast_journal(starts_at INTEGER PRIMARY KEY,expires_at INTEGER NOT NULL,prediction TEXT,outcome TEXT,status TEXT NOT NULL,issued_at INTEGER);
    INSERT INTO forecast_journal VALUES(${at(1)},${at(2)},'DOWN','UP','incorrect',${at(1) - 60000});
    INSERT INTO forecast_journal VALUES(${at(32)},${at(33)},'UP','DOWN','incorrect',${at(32) - 60000});
    INSERT INTO forecast_journal VALUES(${at(33)},${at(34)},'PASS',NULL,'unscored',${at(33)});
    INSERT INTO forecast_journal VALUES(${at(34)},${at(35)},NULL,NULL,'unscored',NULL);`);
  await client.executeMultiple(`CREATE TABLE round_openings(round_key TEXT PRIMARY KEY,issued_at INTEGER NOT NULL,observed_at INTEGER NOT NULL,content_hash TEXT NOT NULL,technical TEXT NOT NULL);
    CREATE TABLE round_opening_decisions(round_key TEXT PRIMARY KEY,issued_at INTEGER NOT NULL,decision TEXT NOT NULL);
    CREATE TABLE round_opening_gaps(round_key TEXT PRIMARY KEY,recorded_at INTEGER NOT NULL);`);
  const first = original(0);
  for (const invalid of [
    '?before=no',
    '?before=1',
    '?before=',
    '?other=1',
    '?view=unknown',
    '?view=calls&view=calls',
    '?before=' + at(1) + '&before=' + at(0),
  ])
    assert.equal((await request(invalid)).status, 400);
  assert.equal(
    (await client.execute("SELECT name FROM sqlite_master WHERE name='journal_directional_insert'"))
      .rows.length,
    0,
  );
  const second = original(1, -1);
  const third = original(2);
  for (const item of [first, second, third]) await archived(item);
  const late = original(3);
  await archived({ ...late, decision: { ...late.decision, issuedAt: at(3) } });
  const legacy = original(4);
  const legacyIssue = {
    ...legacy.technical,
    schemaVersion: 'round-opening-technical-v1',
    decisionAt: at(4),
  };
  await archived({
    ...legacy,
    observedAt: at(4),
    technical: legacyIssue,
    decision: {
      ...legacy.decision,
      side: 'PASS',
      schemaVersion: 'round-opening-decision-v1',
      issuedAt: at(4),
      technicalDecisionAt: at(4),
    },
  });
  for (let i = 5; i < 30; i++) await archived(original(i));
  const missed = getOpeningRound(at(30));
  await client.execute({
    sql: 'INSERT INTO round_opening_gaps VALUES(?,?)',
    args: [missed.key, missed.startsAt],
  });
  // Some historical rounds have both an issue and a missed-observation record.
  await client.execute({
    sql: 'INSERT INTO round_opening_gaps VALUES(?,?)',
    args: [first.round.key, first.round.startsAt],
  });
  const backfill = await read();
  assert.equal(backfill.entries.length, 25);
  assert.deepEqual(backfill.accuracy, { correct: 0, incorrect: 0, scored: 0 });
  assert.equal(backfill.entries[0].startsAt, at(29));
  assert.equal(backfill.entries[0].status, 'pending');
  assert.equal(backfill.entries[0].pendingReason, 'awaiting_contract');
  const storedCount = async () =>
    (await client.execute('SELECT COUNT(*) AS n FROM forecast_journal')).rows[0].n;
  assert.equal(await storedCount(), 28);
  // Writes from an older running producer cannot recreate a filtered entry.
  await client.execute({
    sql: 'INSERT INTO forecast_journal(starts_at,expires_at,prediction,outcome,status,issued_at) VALUES(?,?,?,?,?,?)',
    args: [at(33), at(34), 'PASS', null, 'pending', at(33)],
  });
  await client.execute({
    sql: 'INSERT INTO forecast_journal(starts_at,expires_at,prediction,outcome,status,issued_at) VALUES(?,?,?,?,?,?)',
    args: [at(33), at(34), 'UP', null, 'unscored', at(33)],
  });
  assert.equal(await storedCount(), 28);
  assert.equal(
    (
      await client.execute(
        "SELECT COUNT(*) AS n FROM round_opening_decisions WHERE json_extract(decision,'$.side')='PASS'",
      )
    ).rows[0].n,
    1,
  );
  const yes = official(first.round, 'yes');
  await writer.persistChartEvidence([
    yes,
    official(second.round, 'yes'),
    official(legacy.round, 'yes'),
  ]);
  assert.deepEqual(await writer.persistChartEvidence([yes]), { inserted: 0, duplicates: 1 });
  assert.deepEqual((await read()).accuracy, { correct: 1, incorrect: 0, scored: 1 });
  assert.deepEqual((await readCalls()).accuracy, { correct: 0, incorrect: 0, scored: 0 });
  const awaitingTrades = (await readCalls(at(2))).entries[0];
  assert.equal(awaitingTrades.pendingReason, 'awaiting_trade_history');
  const historical = await writer.nextForecastJournalPriceCheck();
  assert.equal(historical.startsAt, second.round.startsAt);
  await writer.recordForecastJournalPrices({
    ...historical,
    throughAt: historical.expiresAt,
    highYesBps: 6000,
    lowYesBps: 1500.01,
    complete: true,
  });
  const winner = await writer.nextForecastJournalPriceCheck();
  assert.equal(winner.startsAt, first.round.startsAt);
  await writer.recordForecastJournalPrices({
    ...winner,
    throughAt: winner.expiresAt,
    highYesBps: 8499.99,
    lowYesBps: 5000,
    complete: true,
  });
  const page = await read();
  assert.deepEqual(page.accuracy, { correct: 1, incorrect: 1, scored: 2 });
  assert.equal(page.nextBefore, at(5));
  assert.equal(page.entries.at(-1).status, 'pending');
  const older = await read('?before=' + page.nextBefore);
  const calls = await readCalls();
  const olderCalls = await readCalls(calls.nextBefore);
  assert.deepEqual(Object.keys(calls).sort(), ['accuracy', 'entries', 'nextBefore']);
  assert.deepEqual(calls.accuracy, { correct: 0, incorrect: 2, scored: 2 });
  assert.equal(calls.nextBefore, page.nextBefore);
  assert.deepEqual(olderCalls.accuracy, calls.accuracy);
  assert.equal(olderCalls.nextBefore, null);
  assert.deepEqual(
    olderCalls.entries.map(({ startsAt, status, resultReason }) => [
      startsAt,
      status,
      resultReason,
    ]),
    [
      [third.round.startsAt, 'pending', null],
      [second.round.startsAt, 'incorrect', 'threshold_missed'],
      [first.round.startsAt, 'incorrect', 'threshold_missed'],
    ],
  );
  assert.deepEqual(older.accuracy, page.accuracy);
  assert.deepEqual(
    older.entries.map(({ prediction, outcome, status, resultReason }) => [
      prediction,
      outcome,
      status,
      resultReason,
    ]),
    [
      ['UP', null, 'pending', null],
      ['DOWN', 'UP', 'incorrect', 'settlement'],
      ['UP', 'UP', 'correct', 'settlement'],
    ],
  );
  assert.equal(older.nextBefore, null);
  const beyond = await read('?before=' + at(0));
  assert.deepEqual(beyond, {
    accuracy: page.accuracy,
    entries: [],
    nextBefore: null,
    reviews: [],
    reviewNextBefore: null,
  });
  const receipt = official(third.round, 'no', { recordedAt: clock + 1000 });
  await writer.persistChartEvidence([receipt]);
  assert.equal((await read('?before=' + at(3))).entries[0].status, 'pending');
  clock = receipt.recordedAt;
  assert.equal((await read('?before=' + at(3))).entries[0].status, 'pending');
  const finalCheck = await writer.nextForecastJournalPriceCheck();
  assert.equal(finalCheck.startsAt, third.round.startsAt);
  await writer.recordForecastJournalPrices({
    ...finalCheck,
    throughAt: finalCheck.expiresAt,
    highYesBps: null,
    lowYesBps: null,
    complete: true,
  });
  assert.deepEqual((await read('?before=' + at(3))).accuracy, {
    correct: 1,
    incorrect: 2,
    scored: 3,
  });
  await client.execute({
    sql: "UPDATE forecast_journal SET status='unscored' WHERE starts_at=?",
    args: [at(29)],
  });
  assert.equal(await storedCount(), 27);
};
const settlement = async () => {
  const { round, technical, observedAt } = original(0);
  clock = observedAt;
  const input = { round, technical, observedAt, preRoundOnly: true };
  const originalCall = await writer.observeOpeningRound(input);
  assert.equal(originalCall.decision.side, 'UP');
  assert.deepEqual(await writer.observeOpeningRound(input), originalCall);
  const entry = async () => (await readCalls()).entries[0];
  assert.equal((await entry()).status, 'pending');
  assert.equal((await entry()).pendingReason, 'before_open');
  clock = round.startsAt + 100;
  const market = marketAt(clock, 50000);
  const bound = await writer.observeOpeningRound({
    round,
    observedAt: clock,
    market,
    marketAvailableAt: clock,
    preRoundOnly: true,
  });
  assert.ok(bound.decision.reference);
  const assess = (outcome) =>
    writer.appendRoundAssessment({
      opening: bound,
      observedAt: clock,
      assess: (prior, issuedAt) => ({
        schemaVersion: 'round-monitoring-v1',
        round,
        observedAt: clock,
        issuedAt,
        openingIssuedAt: bound.technicalIssuedAt,
        openingDecisionAt: bound.decision.issuedAt,
        thesis: { status: 'viable' },
        outcome,
      }),
    });
  assert.equal((await entry()).pendingReason, 'round_open');
  await assess(null);
  assert.equal(
    (await client.execute('SELECT COUNT(*) AS n FROM forecast_journal_dirty')).rows[0].n,
    0,
  );
  clock = round.expiresAt + 2000;
  assert.equal((await entry()).pendingReason, 'awaiting_trade_history');
  assert.equal((await read()).entries[0].pendingReason, 'awaiting_settlement');
  const stale = {
    schemaVersion: 'round-monitoring-v1',
    round,
    observedAt: clock,
    issuedAt: clock,
    openingIssuedAt: bound.technicalIssuedAt,
    openingDecisionAt: bound.decision.issuedAt - 1,
    outcome: official(round, 'yes').outcome,
  };
  await client.execute({
    sql: 'INSERT INTO round_monitoring_assessments(round_key,observed_at,issued_at,payload) VALUES(?,?,?,?)',
    args: [round.key, clock, clock, JSON.stringify(stale)],
  });
  assert.equal((await entry()).status, 'pending');
  clock += 1000;
  const mismatched = official(round, 'no', { target: 49999 });
  await writer.persistChartEvidence([mismatched]);
  assert.equal((await entry()).status, 'pending');
  // A different round's final receipt cannot resolve this call. A second, matching
  // receipt with a conflicting contract is intentionally excluded from accuracy.
  await writer.persistChartEvidence([official(getOpeningRound(round.expiresAt), 'yes')]);
  assert.equal((await entry()).status, 'pending');
  const correct = official(round, 'yes');
  // Insert the archived receipt directly here: the deliberately stale prior
  // payload above represents imported data outside the current monitor writer.
  await client.execute({
    sql: 'INSERT INTO round_monitoring_assessments(round_key,observed_at,issued_at,payload) VALUES(?,?,?,?)',
    args: [
      round.key,
      clock,
      clock,
      JSON.stringify({
        ...stale,
        observedAt: clock,
        issuedAt: clock,
        openingDecisionAt: bound.decision.issuedAt,
        outcome: correct.outcome,
      }),
    ],
  });
  assert.equal(await entry(), undefined);
  assert.equal((await client.execute('SELECT COUNT(*) AS n FROM forecast_journal')).rows[0].n, 0);
  // A separate round settles from its original monitoring record.
  const later = original(2);
  clock = later.observedAt;
  await writer.observeOpeningRound({ ...later, preRoundOnly: true });
  clock = later.round.startsAt + 500;
  const laterMarket = createSpecifiedMarket({
    raw: createMarketMetadata({ startsAt: later.round.startsAt }),
    now: clock,
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });
  const reference = await writer.observeOpeningRound({
    round: later.round,
    observedAt: clock,
    market: laterMarket,
    marketAvailableAt: clock,
    preRoundOnly: true,
  });
  assert.ok(reference.decision.reference);
  clock = later.round.expiresAt + 2000;
  const result = official(later.round, 'yes');
  await writer.appendRoundAssessment({
    opening: reference,
    observedAt: clock,
    assess: (prior, issuedAt) => ({
      schemaVersion: 'round-monitoring-v1',
      round: later.round,
      observedAt: clock,
      issuedAt,
      openingIssuedAt: reference.technicalIssuedAt,
      openingDecisionAt: reference.decision.issuedAt,
      thesis: { status: 'settled' },
      outcome: result.outcome,
    }),
  });
  const peer = createClient({ url: process.env.TURSO_DATABASE_URL });
  try {
    const restarted = createResearchRepository({ client: peer });
    const [a, b] = await Promise.all([
      readCalls(),
      restarted.readForecastJournal({ view: 'calls' }),
    ]);
    assert.deepEqual(a, JSON.parse(JSON.stringify(b)));
    assert.deepEqual(a.accuracy, { correct: 0, incorrect: 0, scored: 0 });
    assert.equal(a.entries[0].issuedAt, later.observedAt);
    assert.equal(a.entries[0].status, 'pending');
    assert.equal(a.entries[0].pendingReason, 'awaiting_trade_history');
    const winner = await restarted.nextForecastJournalPriceCheck();
    assert.equal(winner.startsAt, later.round.startsAt);
    await restarted.recordForecastJournalPrices({
      ...winner,
      throughAt: winner.expiresAt,
      highYesBps: 8499.99,
      lowYesBps: 5000,
      complete: true,
    });
    const missed = await readCalls();
    assert.deepEqual(missed.accuracy, { correct: 0, incorrect: 1, scored: 1 });
    assert.deepEqual([missed.entries[0].prediction, missed.entries[0].outcome], ['UP', 'UP']);
    assert.equal(missed.entries[0].status, 'incorrect');
    assert.equal(
      (
        await client.execute({
          sql: 'SELECT reconciled FROM round_monitoring_assessments WHERE round_key=?',
          args: [later.round.key],
        })
      ).rows[0]?.reconciled,
      1,
    );
    // Earlier review versions carried an exit comparison. Read the warning and keep the archive intact.
    await client.execute({
      sql: "UPDATE round_learning_reviews SET payload=json_set(payload,'$.analysis.earlyExit',json_object('status','helped')) WHERE starts_at=?",
      args: [later.round.startsAt],
    });
    const legacy = await restarted.readForecastJournal();
    assert.deepEqual(legacy.accuracy, { correct: 1, incorrect: 0, scored: 1 });
    for (const row of [legacy.entries[0], legacy.reviews[0]]) {
      assert.equal(row.status, 'correct');
      assert.equal(row.resultReason, 'settlement');
    }
    assert.ok(!Object.hasOwn(legacy.reviews[0].analysis, 'earlyExit'));
    assert.ok(legacy.reviews[0].analysis.warning);
    assert.equal(
      (
        await client.execute({
          sql: "SELECT json_extract(payload,'$.analysis.earlyExit.status') AS preserved FROM round_learning_reviews WHERE starts_at=?",
          args: [later.round.startsAt],
        })
      ).rows[0].preserved,
      'helped',
    );
    // A retained Kalshi receipt can verify the result after its forecast has been removed.
    await client.batch(
      [
        {
          sql: "UPDATE round_openings SET technical='null',content_hash=? WHERE round_key=?",
          args: [createHash('sha256').update('null').digest('hex'), later.round.key],
        },
        {
          sql: "UPDATE round_opening_decisions SET decision='null' WHERE round_key=?",
          args: [later.round.key],
        },
        {
          sql: "UPDATE round_monitoring_assessments SET payload=json_set(payload,'$.thesis',json('null')) WHERE round_key=?",
          args: [later.round.key],
        },
        {
          sql: 'INSERT OR REPLACE INTO forecast_journal_dirty(round_key,refresh_at) VALUES(?,?)',
          args: [later.round.key, 0],
        },
      ],
      'write',
    );
    const retired = await restarted.readOpeningRound(later.round);
    assert.equal(retired.technical, null);
    assert.equal(retired.decision, null);
    const finalReceipt = await restarted.readRoundAssessment(later.round);
    assert.equal(finalReceipt.thesis, null);
    assert.equal(finalReceipt.outcome.result, 'yes');
    const history = await restarted.readRoundAssessmentHistory(later.round, {});
    assert.equal(history.rows.at(-1).thesis, null);
    const retained = await restarted.readForecastJournal();
    const outcomeOnly = retained.reviews.find((row) => row.startsAt === later.round.startsAt);
    assert.equal(outcomeOnly.outcome, 'UP');
    assert.equal(outcomeOnly.prediction, null);
    assert.deepEqual(retained.accuracy, { correct: 0, incorrect: 0, scored: 0 });
    // A retained competing reference disqualifies this round on every page,
    // even if the exchange had already reported the matching side.
    await client.execute({
      sql: "INSERT INTO round_opening_conflicts(round_key,kind,content_hash,observed_at,payload) VALUES(?,'reference',?,?,?)",
      args: [later.round.key, 'alternate-reference', later.round.startsAt + 1000, '{}'],
    });
    const conflicted = await restarted.readForecastJournal();
    assert.deepEqual(conflicted.accuracy, { correct: 0, incorrect: 0, scored: 0 });
    assert.deepEqual(conflicted.entries, []);
    assert.equal((await client.execute('SELECT COUNT(*) AS n FROM forecast_journal')).rows[0].n, 0);
  } finally {
    peer.close();
  }
};

const heldWriter = async () => {
  const local = createClient({ url: ':memory:' });
  const store = createResearchRepository({ client: local });
  try {
    await store.initialize();
    const tx = await getResearchWriteTransaction(local);
    const call = original(0);
    let reading;
    let nextWriter;
    const assertWaiting = async (read) => {
      const pending = Symbol();
      assert.equal(
        await Promise.race([read, new Promise((resolve) => setImmediate(() => resolve(pending)))]),
        pending,
      );
    };
    try {
      await archived(call, tx);
      reading = createResearchRepository({ client: local }).readForecastJournal();
      nextWriter = getResearchWriteTransaction(local);
      await assertWaiting(reading);
      await tx.commit();
    } finally {
      tx.close();
    }
    // A cold repository first checks for openings and then verifies its schema.
    // Another queued writer may own this same native connection between the two.
    const secondTransaction = await nextWriter;
    try {
      await assertWaiting(reading);
      await secondTransaction.commit();
    } finally {
      secondTransaction.close();
    }
    const journal = await reading;
    assert.equal(journal.entries[0].startsAt, call.round.startsAt);
    assert.equal(journal.entries[0].status, 'pending');
  } finally {
    local.close();
  }
};

const prices = async () => {
  const originalCall = original(0);
  const { round, observedAt, technical } = originalCall;
  clock = observedAt;
  await writer.observeOpeningRound({ round, technical, observedAt, preRoundOnly: true });
  assert.equal(await writer.nextForecastJournalPriceCheck(), null);
  clock = round.startsAt + 100;
  const market = marketAt(clock, 50000);
  await writer.observeOpeningRound({
    round,
    observedAt: clock,
    market,
    marketAvailableAt: clock,
    preRoundOnly: true,
  });
  clock = round.startsAt + 59999;
  assert.equal(await writer.nextForecastJournalPriceCheck(), null);
  clock++;
  const peerClient = createClient({ url: process.env.TURSO_DATABASE_URL });
  try {
    const peer = createResearchRepository({ client: peerClient });
    const candidates = await Promise.all([
      writer.nextForecastJournalPriceCheck(),
      peer.nextForecastJournalPriceCheck(),
    ]);
    const [candidate] = candidates.filter(Boolean);
    assert.equal(candidates.filter(Boolean).length, 1);
    assert.deepEqual(
      { ...candidate },
      { ticker: market.ticker, startsAt: round.startsAt, expiresAt: round.expiresAt },
    );
    const partial = {
      ...candidate,
      throughAt: clock,
      highYesBps: 8499.99,
      lowYesBps: 1000,
      complete: false,
    };
    for (const invalid of [
      { expiresAt: round.expiresAt + 60000 },
      { throughAt: clock + 60000 },
      { throughAt: clock - 1 },
      { throughAt: round.startsAt - 60000 },
      { complete: true },
      { lowYesBps: null },
      { highYesBps: 8499.999 },
    ])
      await assert.rejects(() => peer.recordForecastJournalPrices({ ...partial, ...invalid }), {
        name: 'ResearchDataError',
      });
    assert.deepEqual(
      await writer.recordForecastJournalPrices({ ...partial, ticker: 'KXBTC15M-OTHER' }),
      { recorded: false },
    );
    assert.deepEqual(await writer.recordForecastJournalPrices(partial), { recorded: true });
    let row = (await readCalls()).entries[0];
    assert.deepEqual([row.status, row.resultReason, row.outcome], ['pending', null, null]);
    clock += 60000;
    const qualifying = { ...partial, throughAt: clock, highYesBps: 8500, lowYesBps: 8500 };
    await writer.recordForecastJournalPrices(qualifying);
    assert.deepEqual(await peer.recordForecastJournalPrices(partial), { recorded: false });
    row = (await readCalls()).entries[0];
    assert.deepEqual(
      [row.status, row.resultReason, row.outcome],
      ['correct', 'price_threshold', null],
    );
    assert.equal(await writer.nextForecastJournalPriceCheck(), null);
    clock = round.expiresAt + 1000;
    await writer.persistChartEvidence([official(round, 'no')]);
    row = (await peer.readForecastJournal({ view: 'calls' })).entries[0];
    assert.deepEqual(
      [row.status, row.resultReason, row.outcome],
      ['correct', 'price_threshold', 'DOWN'],
    );

    // Unbound contracts are linked only through their own verified final receipts.
    // Two closed calls with opposite final results alternate even when one request fails.
    const down = original(1, -1);
    const up = original(2);
    await archived(down);
    await archived(up);
    clock = at(3) + 2000;
    const downResult = official(down.round, 'yes', { ticker: 'KXBTC15M-SECOND' });
    const upResult = official(up.round, 'no', { ticker: 'KXBTC15M-THIRD' });
    await writer.persistChartEvidence([downResult, upResult]);
    const newer = await peer.nextForecastJournalPriceCheck();
    const older = await writer.nextForecastJournalPriceCheck();
    assert.equal(newer.ticker, upResult.contractTicker);
    assert.equal(older.ticker, downResult.contractTicker);
    assert.equal(await writer.nextForecastJournalPriceCheck(), null);
    const downPrices = {
      ...older,
      throughAt: older.expiresAt,
      highYesBps: 2000,
      lowYesBps: 1500.01,
      complete: false,
    };
    assert.deepEqual(
      await writer.recordForecastJournalPrices({ ...downPrices, ticker: newer.ticker }),
      { recorded: false },
    );
    await writer.recordForecastJournalPrices(downPrices);
    row = (await readCalls(up.round.startsAt)).entries[0];
    assert.deepEqual([row.outcome, row.status, row.resultReason], ['UP', 'pending', null]);
    await peer.recordForecastJournalPrices({
      ...downPrices,
      throughAt: older.startsAt + 60000,
      lowYesBps: 1500,
    });
    const missed = {
      ...newer,
      throughAt: newer.expiresAt,
      highYesBps: 8499.99,
      lowYesBps: 1600,
      complete: false,
    };
    await writer.recordForecastJournalPrices(missed);
    assert.equal((await readCalls()).entries[0].status, 'pending');
    await writer.recordForecastJournalPrices({ ...missed, complete: true });
    const settled = await readCalls();
    assert.deepEqual(settled.accuracy, { correct: 2, incorrect: 1, scored: 3 });
    assert.deepEqual(
      settled.entries.map(({ prediction, outcome, status, resultReason }) => [
        prediction,
        outcome,
        status,
        resultReason,
      ]),
      [
        ['UP', 'DOWN', 'incorrect', 'threshold_missed'],
        ['DOWN', 'UP', 'correct', 'price_threshold'],
        ['UP', 'DOWN', 'correct', 'price_threshold'],
      ],
    );
    // Merging a delayed partial receipt must preserve the larger covered window,
    // the smallest traded YES, and the largest traded YES.
    const proof = await client.execute({
      sql: 'SELECT through_at,high_yes_micros,low_yes_micros FROM forecast_journal_prices WHERE starts_at=?',
      args: [older.startsAt],
    });
    assert.deepEqual(
      { ...proof.rows[0] },
      { through_at: older.expiresAt, high_yes_micros: 200000, low_yes_micros: 150000 },
    );
    assert.equal(await peer.nextForecastJournalPriceCheck(), null);
  } finally {
    peerClient.close();
  }
};
const priceQueue = async () => {
  const opening = original(0);
  const next = original(1);
  const bind = async ({ round }) => {
    clock = round.startsAt + 100;
    const market = createSpecifiedMarket({
      raw: createMarketMetadata({ startsAt: round.startsAt }),
      now: clock,
      quantityRuleEvidence: null,
      roundingRuleEvidence: null,
    });
    await writer.observeOpeningRound({
      round,
      observedAt: clock,
      market,
      marketAvailableAt: clock,
      preRoundOnly: true,
    });
  };
  const claim = async (time) => {
    clock = time;
    return (await writer.nextForecastJournalPriceCheck())?.startsAt ?? null;
  };
  clock = opening.observedAt;
  await writer.observeOpeningRound({ ...opening, preRoundOnly: true });
  await bind(opening);
  clock = next.observedAt;
  await writer.observeOpeningRound({ ...next, preRoundOnly: true });
  const closed = opening.round.startsAt;
  const live = next.round.startsAt;
  assert.equal(await claim(live - 1000), closed);
  assert.equal(await claim(live), closed);
  await bind(next);
  assert.equal(await claim(live + 29_999), null);
  // Do not let an archive backlog postpone a retry for a late closing candle.
  const older = original(-1);
  await archived(older);
  const archivedOutcome = official(older.round, 'yes', { ticker: 'KXBTC15M-OLDER' });
  await writer.persistChartEvidence([archivedOutcome]);
  assert.equal(await claim(live + 30_000), closed);
  // Neither request has yielded the latest candle. Both rounds can be checked
  // at +75s, so give the closing round its turn before retrying the live one.
  assert.equal(await claim(live + 60_000), live);
  assert.equal(await claim(live + 75_000), closed);
  // A failed live read is eligible again 15 seconds later. Give an unattempted
  // archive its turn before retrying that same published minute.
  assert.equal(await claim(live + 75_001), older.round.startsAt);
  assert.equal(await claim(live + 91_000), live);
  await writer.recordForecastJournalPrices({
    ...older.round,
    ticker: archivedOutcome.contractTicker,
    throughAt: older.round.expiresAt,
    highYesBps: null,
    lowYesBps: null,
    complete: true,
  });
  await writer.recordForecastJournalPrices({
    ...next.round,
    ticker: marketAt(clock, 50000).ticker,
    throughAt: live + 60_000,
    highYesBps: 9000,
    lowYesBps: 8000,
    complete: false,
  });
  assert.equal(await claim(live + 5 * 60_000 + 1), null);
  assert.equal(await claim(live + 75_000 + 5 * 60_000), closed);
  await writer.recordForecastJournalPrices({
    ...opening.round,
    ticker: marketAt(closed + 100, 50000).ticker,
    throughAt: opening.round.expiresAt,
    highYesBps: 8499.99,
    lowYesBps: 4000,
    complete: true,
  });
  const graded = (await readCalls()).entries.find((entry) => entry.startsAt === closed);
  assert.deepEqual([graded.outcome, graded.status], [null, 'incorrect']);
};

const guardPrices = async () => {
  for (const [index, resolution] of [
    'missing_comparison',
    'opposite_settles',
    'both_hit',
    'agree',
    'neither_hits',
  ].entries()) {
    const round = getOpeningRound(at(index));
    clock = round.startsAt - 60_000;
    const marketData = patternFeeds(clock, 50_060, resolution === 'agree' ? 1 : -1);
    // Keep the observed fallback rising even when lower swing highs and lows support DOWN.
    if (resolution !== 'agree')
      Object.assign(marketData.candles.at(-16), { close: 50_059, low: 50_058 });
    const { sample, observedPrices } = readOpeningPriceInputs(clock, { marketData });
    const anchor = sample.issue.anchor.price;
    // A trained endpoint at the anchor puts the flat-chart guard into play.
    const forecasts = sample.issue.forecasts.map((entry) => ({
      ...entry,
      mode: 'trained',
      status: 'issued',
      expectedPrice:
        entry.horizonSeconds === 900 ? anchor : anchor + (resolution === 'agree' ? -10 : 10),
    }));
    const packet = { ...sample, issue: { ...sample.issue, forecasts } };
    const technical = createNextRoundTechnical(round, packet, packet.structure, observedPrices);
    const liveSide = resolution === 'agree' ? 'UP' : 'DOWN';
    assert.equal(technical.trend.side, liveSide);
    assert.equal(technical.trend.method, 'trained_chart_trend');
    assert.equal(technical.trend.pattern.direction, liveSide === 'UP' ? 'bullish' : 'bearish');
    await writer.observeOpeningRound({
      round,
      technical:
        resolution === 'missing_comparison'
          ? { ...technical, readiness: { firstCheckedAt: clock, lastReason: null } }
          : technical,
      observedAt: clock,
      comparisonEvidence:
        resolution === 'missing_comparison' ? null : { marketData, sample: packet, observedPrices },
    });
    if (resolution === 'agree') {
      // An older agreement has its pre-open midpoint receipt and no newer guard or retry record.
      await client.execute({
        sql: `UPDATE round_opening_guard_comparisons
          SET comparison=json_remove(comparison,'$.live','$.liveMidpointOnly','$.downContinuation')
          WHERE round_key=?`,
        args: [round.key],
      });
    }
    clock = round.startsAt + 100;
    const market = createSpecifiedMarket({
      raw: createMarketMetadata({ startsAt: round.startsAt }),
      now: clock,
      quantityRuleEvidence: null,
      roundingRuleEvidence: null,
    });
    await writer.observeOpeningRound({
      round,
      observedAt: clock,
      market,
      marketAvailableAt: clock,
      preRoundOnly: true,
    });
    clock = round.startsAt + 60_000;
    const prices = {
      ...round,
      ticker: market.ticker,
      throughAt: clock,
      highYesBps: resolution === 'agree' ? 8500 : 8499.99,
      lowYesBps: ['opposite_settles', 'both_hit', 'missing_comparison'].includes(resolution)
        ? 1500
        : 1500.01,
      complete: false,
    };
    await writer.recordForecastJournalPrices(prices);
    const tradeScores = async () => {
      const proof = await client.execute({
        sql: 'SELECT * FROM forecast_journal_prices WHERE starts_at=? AND ticker=?',
        args: [round.startsAt, market.ticker],
      });
      return ['UP', 'DOWN'].map((side) => getJournalTradeScore(side, proof.rows[0]));
    };
    assert.deepEqual(await tradeScores(), [
      prices.highYesBps === 8500 ? 'correct' : 'pending',
      prices.lowYesBps === 1500 ? 'correct' : 'pending',
    ]);
    clock += 60_000;
    assert.equal((await writer.nextForecastJournalPriceCheck())?.startsAt, round.startsAt);
    if (resolution === 'both_hit') {
      // DOWN hit first. Persist the later UP hit and stop before the closing minute.
      await writer.recordForecastJournalPrices({
        ...prices,
        throughAt: clock,
        highYesBps: 8500,
        lowYesBps: 8499.99,
      });
      clock += 60_000;
      assert.deepEqual(await tradeScores(), ['correct', 'correct']);
      assert.equal(await writer.nextForecastJournalPriceCheck(), null);
    }
    clock = round.expiresAt + 1000;
    if (resolution === 'opposite_settles')
      await writer.persistChartEvidence([official(round, 'yes', { ticker: market.ticker })]);
    const candidate = await writer.nextForecastJournalPriceCheck();
    if (resolution !== 'both_hit') {
      assert.equal(candidate?.startsAt, round.startsAt);
      // The exchange can return the final bar while an interior minute is still missing.
      await writer.recordForecastJournalPrices({ ...prices, throughAt: round.expiresAt });
      assert.ok((await tradeScores()).includes('pending'));
      assert.equal(await writer.nextForecastJournalPriceCheck(), null);
      clock += 30_000;
      assert.equal((await writer.nextForecastJournalPriceCheck())?.startsAt, round.startsAt);
      await writer.recordForecastJournalPrices({
        ...prices,
        throughAt: round.expiresAt,
        complete: true,
      });
      assert.deepEqual(await tradeScores(), [
        prices.highYesBps === 8500 ? 'correct' : 'incorrect',
        prices.lowYesBps === 1500 ? 'correct' : 'incorrect',
      ]);
    } else assert.equal(candidate, null);
    clock += 5 * 60_000;
    assert.equal(await writer.nextForecastJournalPriceCheck(), null);
    const latest = (await readCalls()).entries[0];
    assert.equal(latest.prediction, liveSide);
    assert.equal(latest.status, resolution === 'neither_hits' ? 'incorrect' : 'correct');
  }
};
const reviews = async () => {
  const first = original(0);
  clock = first.observedAt;
  const opening = await writer.observeOpeningRound(first);
  const win = official(first.round, 'yes');
  clock = at(1) + 10_000;
  await writer.persistChartEvidence([win]);
  await writer.maintainRoundReviews();
  const third = original(3, -1);
  clock = third.observedAt;
  await writer.observeOpeningRound(third);
  clock = at(4) + 10_000;
  await writer.persistChartEvidence([official(third.round, 'yes')]);
  const connection = createClient({ url: process.env.TURSO_DATABASE_URL });
  try {
    const restarted = createResearchRepository({ client: connection });
    const retry = createRoundReviewRecorder({
      maintain: restarted.maintainRoundReviews,
      now: () => clock,
      loadMarket: async (round) => ({
        ...marketAt(clock, 50000),
        ...round,
        receivedAt: clock,
        result: 'no',
        status: 'finalized',
        settlementPrice: 49999,
      }),
      save: restarted.persistChartEvidence,
    });
    // The recorder was offline during round two. Preserve its outcome without inventing a call.
    await retry();
    const journal = await restarted.readForecastJournal();
    const byStart = Object.fromEntries(journal.reviews.map((row) => [row.startsAt, row]));
    assert.equal(journal.reviews.length, 5);
    assert.equal(journal.learning.scheduled, 4);
    assert.equal(journal.learning.missing, 2);
    assert.equal(byStart[at(0)].issuedAt, opening.decision.issuedAt);
    assert.equal(byStart[at(0)].cutoffAt, opening.technical.decisionAt);
    assert.equal(byStart[at(0)].rule, opening.technical.trend.method);
    assert.equal(byStart[at(0)].modelVersion, opening.technical.modelVersion);
    assert.equal(byStart[at(0)].sourceId, opening.technical.series.sourceId);
    assert.deepEqual(byStart[at(0)].anchor, opening.technical.anchor);
    assert.equal(byStart[at(0)].outcome, 'UP');
    assert.equal(byStart[at(0)].prediction, 'UP');
    assert.equal(byStart[at(3)].outcome, 'UP');
    assert.equal(byStart[at(3)].prediction, 'DOWN');
    assert.equal(byStart[at(2)].issueStatus, 'missed');
    assert.equal(byStart[at(2)].outcome, 'DOWN');
    assert.equal(byStart[at(1)].outcomeStatus, 'unresolved');
    await restarted.persistChartEvidence([win]);
    const replay = await restarted.readForecastJournal();
    assert.deepEqual(replay.reviews, journal.reviews);
  } finally {
    connection.close();
  }
};

try {
  await { reviews, history, settlement, prices, priceQueue, guardPrices, writer: heldWriter }[
    process.argv[2]
  ]();
} finally {
  client.close();
}
