/** @jest-environment node */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRoundEvaluationEvidence } from '@/services/research/roundEvaluation/roundEvaluationArchive.service';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  getKalshiOutcome,
  KALSHI_OUTCOME_DEFINITION,
} from '@/features/MarketData/utils/kalshi/contract.utils';

const round = getOpeningRound(Date.UTC(2026, 0, 2, 0, 0));
const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
const testArchive = DatabaseSync ? it : it.skip;
const second = getOpeningRound(round.expiresAt);
const asOf = second.expiresAt + 1000;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const issuedAt = round.startsAt - 10_000;
const technical = {
  schemaVersion: 'round-opening-technical-v2',
  roundKey: round.key,
  decisionAt: issuedAt - 10,
};
const decision = {
  schemaVersion: 'round-opening-decision-v2',
  roundKey: round.key,
  issuedAt,
  technicalDecisionAt: technical.decisionAt,
  side: 'UP',
};
const contract = {
  ticker: 'KXBTC15M-TEST-01',
  eventTicker: 'KXBTC15M-TEST',
  seriesTicker: 'KXBTC15M',
  target: 50_000,
  startsAt: round.startsAt,
  expiresAt: round.expiresAt,
  comparison: 'greater_or_equal',
  roundDigits: 2,
  outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
  rulesVerified: true,
};
const market = {
  ...contract,
  status: 'settled',
  result: 'yes',
  settlementPrice: 50_005,
  settledAt: round.expiresAt + 1000,
  receivedAt: round.expiresAt + 2000,
};
const outcome = getKalshiOutcome(market, asOf);
const recorderId = '01234567-89ab-cdef-0123-456789abcdef';
const receipt = {
  version: 'chart-collector-event-v1',
  recorderId,
  eventId: 'chart:' + recorderId + ':' + contract.ticker + ':outcome',
  event: 'outcome',
  recordedAt: asOf,
  contractTicker: contract.ticker,
  contract,
  outcome,
};
const reference = {
  ...contract,
  version: 'kalshi-market-spec-v1',
  referenceSource: { id: 'cf-brti' },
  closingWindow: { endAt: round.expiresAt },
  targetValue: '50000.00',
  availableAt: round.startsAt + 1000,
};
let directory;
let databasePath;
let db;
const extract = (overrides = {}) =>
  readRoundEvaluationEvidence({
    databasePath,
    startAt: round.startsAt,
    endAt: second.expiresAt,
    asOf,
    ...overrides,
  });

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'research-round-evaluation-'));
  databasePath = join(directory, 'isolated.sqlite');
  db = new DatabaseSync(databasePath);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE round_openings(round_key TEXT PRIMARY KEY,issued_at INTEGER,observed_at INTEGER,content_hash TEXT,technical TEXT);
    CREATE TABLE round_opening_decisions(round_key TEXT,issued_at INTEGER, decision TEXT);
    CREATE TABLE round_opening_references(round_key TEXT, starts_at INTEGER, recorded_at INTEGER,reference TEXT);
    CREATE TABLE round_opening_gaps(round_key TEXT, recorded_at INTEGER);
    CREATE TABLE round_opening_conflicts(round_key TEXT,kind TEXT,observed_at INTEGER,content_hash TEXT);
    CREATE TABLE round_monitoring_assessments(sequence INTEGER PRIMARY KEY,round_key TEXT, observed_at INTEGER,issued_at INTEGER,payload TEXT);
    CREATE TABLE chart_evidence_events(sequence INTEGER PRIMARY KEY,event_id TEXT,event TEXT,recorded_at INTEGER,payload TEXT,content_hash TEXT);
    CREATE TABLE advisor_advice(id TEXT,evaluated_at INTEGER,action TEXT,summary_payload TEXT,summary_hash TEXT);
    CREATE TABLE advisor_events(sequence INTEGER PRIMARY KEY,id TEXT,advice_id TEXT,kind TEXT,recorded_at INTEGER,
      summary_payload TEXT,summary_hash TEXT,payload TEXT,content_hash TEXT);
    CREATE TABLE paper_events(id TEXT,kind TEXT,recorded_at INTEGER,payload TEXT,content_hash TEXT);`);
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

testArchive(
  'freezes complete scheduled intervals from one committed snapshot at the requested receipt cutoff',
  async () => {
    const text = JSON.stringify(technical);
    db.prepare('INSERT INTO round_openings VALUES(?,?,?,?,?)').run(
      round.key,
      issuedAt,
      issuedAt - 5,
      hash(text),
      text,
    );
    db.prepare('INSERT INTO round_opening_decisions VALUES(?,?,?)').run(
      round.key,
      issuedAt,
      JSON.stringify(decision),
    );
    db.prepare('INSERT INTO round_opening_references VALUES(?,?,?,?)').run(
      round.key,
      round.startsAt,
      round.startsAt + 1010,
      JSON.stringify(reference),
    );
    db.prepare('INSERT INTO round_opening_gaps VALUES(?,?)').run(second.key, second.startsAt + 100);
    db.prepare('INSERT INTO round_opening_conflicts VALUES(?,?,?,?)').run(
      round.key,
      'reference',
      asOf + 1,
      'later',
    );
    const monitor = {
      schemaVersion: 'round-monitoring-v1',
      round,
      observedAt: asOf - 10,
      issuedAt: asOf,
      openingIssuedAt: issuedAt,
      outcome,
      positions: [],
      thesis: {},
    };
    db.prepare('INSERT INTO round_monitoring_assessments VALUES(?,?,?,?,?)').run(
      1,
      round.key,
      monitor.observedAt,
      asOf,
      JSON.stringify(monitor),
    );
    const event = JSON.stringify(receipt);
    db.prepare('INSERT INTO chart_evidence_events VALUES(?,?,?,?,?,?)').run(
      1,
      receipt.eventId,
      'outcome',
      asOf,
      event,
      hash(event),
    );
    db.exec('BEGIN');
    db.prepare('INSERT INTO round_opening_conflicts VALUES(?,?,?,?)').run(
      round.key,
      'technical',
      asOf,
      'uncommitted',
    );
    const originalDb = readFileSync(databasePath);
    const originalWal = readFileSync(databasePath + '-wal');
    const earlier = await extract({ asOf: asOf - 1 });
    expect(earlier.rounds[0].outcomes).toEqual([]);
    const frozen = await extract();
    expect(frozen.rounds).toHaveLength(2);
    expect(frozen.rounds[0]).toMatchObject({
      opening: {
        round,
        technical,
        technicalIssuedAt: issuedAt,
        decision: { ...decision, reference: { ...reference, recordedAt: round.startsAt + 1010 } },
      },
      decisionRecordedAt: issuedAt,
      conflicts: [],
      assessments: [monitor],
      outcomes: [
        {
          source: 'round_monitoring_assessments',
          sourceRowId: 1,
          payloadSha256: hash(JSON.stringify(monitor)),
          recordedAt: asOf,
          contract,
          outcome,
        },
        {
          source: 'chart_evidence_events',
          sourceRowId: receipt.eventId,
          payloadSha256: hash(event),
          availableAt: asOf,
          contract,
          outcome,
        },
      ],
    });
    expect(frozen.rounds[1].opening).toMatchObject({
      round: second,
      status: 'missed-opening',
      decision: null,
      technical: null,
    });
    expect(await extract()).toEqual(frozen);
    expect(readFileSync(databasePath)).toEqual(originalDb);
    expect(readFileSync(databasePath + '-wal')).toEqual(originalWal);
    db.exec('ROLLBACK');
  },
);

testArchive(
  'keeps realized advisor cash separate from verified exchange results and excludes unsupported payouts',
  async () => {
    const intent = {
      id: 'i',
      positionId: 'p',
      evaluatedAt: round.startsAt + 3000,
      contract,
      action: 'sell',
      side: 'yes',
    };
    const fill = {
      id: 'i:execution',
      positionId: 'p',
      adviceId: 'i',
      recordedAt: intent.evaluatedAt + 1000,
      kind: 'fill',
      action: 'sell',
      side: 'yes',
      quantity: 2,
      netProceeds: 1.2,
      contract,
    };
    const text = JSON.stringify(intent),
      execution = JSON.stringify(fill);
    db.prepare('INSERT INTO advisor_advice VALUES(?,?,?,?,?)').run(
      'i',
      intent.evaluatedAt,
      'sell',
      text,
      hash(text),
    );
    db.prepare('INSERT INTO advisor_events VALUES(?,?,?,?,?,?,?,?,?)').run(
      1,
      fill.id,
      'i',
      'fill',
      fill.recordedAt,
      execution,
      hash(execution),
      execution,
      hash(execution),
    );
    const appendSettlement = (id, official) => {
      const raw = JSON.stringify({
        id,
        kind: 'settlement',
        market,
        payout: 2,
        recordedAt: asOf,
        kalshiOutcome: official,
      });
      db.prepare('INSERT INTO paper_events VALUES(?,?,?,?,?)').run(
        id,
        'settlement',
        asOf,
        raw,
        hash(raw),
      );
    };
    appendSettlement('verified', outcome);
    appendSettlement('payout-only', null);
    const result = await extract();
    expect(result.rounds[0].fills).toEqual([{ account: 'advisor', intent, event: fill }]);
    expect(result.rounds[0].outcomes).toEqual([
      {
        source: 'paper_events',
        sourceRowId: 'verified',
        payloadSha256: db.prepare("SELECT content_hash FROM paper_events WHERE id='verified'").get()
          .content_hash,
        recordedAt: asOf,
        availableAt: asOf,
        contract,
        outcome,
      },
    ]);
    expect(result.source.unverifiedLedgerSettlements.paper_events).toBe(1);
  },
);

testArchive(
  'rejects a corrupted original and refuses a partial interval or an unrecognized archive',
  async () => {
    db.prepare('INSERT INTO round_openings VALUES(?,?,?,?,?)').run(
      round.key,
      issuedAt,
      issuedAt,
      'incorrect',
      JSON.stringify(technical),
    );
    await expect(extract()).rejects.toThrow('round_openings');
    await expect(extract({ startAt: round.startsAt + 1 })).rejects.toThrow('UTC quarter-hour');
    db.exec('DROP TABLE round_openings; DROP TABLE chart_evidence_events');
    await expect(extract()).rejects.toThrow('no round openings or chart evidence');
  },
);
