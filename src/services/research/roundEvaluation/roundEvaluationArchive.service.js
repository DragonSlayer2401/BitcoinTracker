import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { isChartCollectorEvent } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import { getRoundPositionContract } from '@/features/Forecasting/features/RoundForecast/utils/roundPosition.utils';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  getKalshiContract,
  getKalshiOutcome,
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';

const tables = [
  'round_openings',
  'round_opening_decisions',
  'round_opening_references',
  'round_opening_gaps',
  'round_opening_conflicts',
  'round_monitoring_assessments',
  'chart_evidence_events',
  'advisor_advice',
  'advisor_events',
  'paper_events',
];
const requireRecord = (condition, table) => {
  if (!condition) throw new Error('Inconsistent archived record in ' + table + '.');
};
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const decodeHashed = (payload, digest, table) => {
  requireRecord(typeof payload === 'string' && sha256(payload) === digest, table);
  return JSON.parse(payload);
};
const addOutcome = (row, source, sourceRowId, payloadSha256, recordedAt, contract, outcome) =>
  row.outcomes.push({
    source,
    sourceRowId,
    payloadSha256,
    recordedAt,
    availableAt: recordedAt,
    contract,
    outcome,
  });

// Both account writers preserve the finalized exchange market inside the hashed
// settlement payload. Require agreement with its captured outcome before using it.
const readLedgerOutcomes = (db, table, roundsByStart, startAt, endAt, asOf) => {
  const settlements = db.prepare(`SELECT id,recorded_at,payload,content_hash FROM ${table}
    WHERE kind='settlement' AND recorded_at BETWEEN ? AND ?
    AND json_extract(payload,'$.market.startsAt')>=? AND json_extract(payload,'$.market.startsAt')<?
    ORDER BY recorded_at,id`);
  let unverified = 0;
  for (const item of settlements.iterate(startAt, asOf, startAt, endAt)) {
    const event = decodeHashed(item.payload, item.content_hash, table);
    requireRecord(
      event.id === item.id && event.kind === 'settlement' && event.recordedAt === item.recorded_at,
      table,
    );
    const row = roundsByStart.get(event.market.startsAt);
    const contract = getKalshiContract(event.market);
    const official = getKalshiOutcome(event.market, event.recordedAt);
    const stored = table === 'paper_events' ? event.kalshiOutcome : event.outcome;
    if (
      !row ||
      !official ||
      !isVerifiedKalshiOutcome(stored, contract, event.recordedAt) ||
      (table === 'advisor_events' && !isSameKalshiContract(event.contract, contract)) ||
      Object.keys(official).some((key) => official[key] !== stored[key])
    ) {
      unverified++;
      continue;
    }
    addOutcome(row, table, item.id, item.content_hash, event.recordedAt, contract, official);
  }
  return unverified;
};

const readRound = (round, asOf, queries) => {
  const { key } = round;
  const issue = queries.technical?.get(key, asOf);
  const technical = issue
    ? decodeHashed(issue.technical, issue.content_hash, 'round_openings')
    : null;
  if (issue)
    requireRecord(
      technical.roundKey === key && issue.observed_at <= issue.issued_at,
      'round_openings',
    );
  const saved = queries.decision?.get(key, asOf);
  const decision = saved ? JSON.parse(saved.decision) : null;
  if (saved)
    requireRecord(
      issue && decision.roundKey === key && decision.issuedAt === saved.issued_at,
      'round_opening_decisions',
    );
  const reference = queries.reference?.get(key, asOf);
  if (reference) {
    requireRecord(
      decision?.schemaVersion === 'round-opening-decision-v2' &&
        reference.starts_at === round.startsAt &&
        reference.recorded_at >= saved.issued_at,
      'round_opening_references',
    );
    decision.reference = { ...JSON.parse(reference.reference), recordedAt: reference.recorded_at };
  }
  const missedAt = queries.gap?.get(key, asOf)?.recorded_at ?? null;
  const status = decision
    ? 'issued'
    : technical
      ? 'missing-reference'
      : missedAt == null
        ? 'awaiting-opening'
        : 'missed-opening';
  const opening = {
    round,
    status,
    technical,
    decision,
    technicalObservedAt: issue?.observed_at ?? null,
    technicalIssuedAt: issue?.issued_at ?? null,
    missedAt,
  };
  const conflicts = queries.conflict?.all(key, asOf) ?? [];
  const assessments = [];
  const row = {
    opening,
    decisionRecordedAt: saved?.issued_at ?? null,
    conflicts,
    assessments,
    outcomes: [],
    fills: [],
  };
  for (const item of queries.assessment?.iterate(key, asOf) ?? []) {
    const assessment = JSON.parse(item.payload);
    requireRecord(
      issue &&
        assessment.schemaVersion === 'round-monitoring-v1' &&
        assessment.round?.key === key &&
        assessment.round.startsAt === round.startsAt &&
        assessment.round.expiresAt === round.expiresAt &&
        assessment.observedAt === item.observed_at &&
        assessment.issuedAt === item.issued_at &&
        assessment.observedAt <= assessment.issuedAt &&
        assessment.openingIssuedAt === issue.issued_at,
      'round_monitoring_assessments',
    );
    assessments.push(assessment);
    if (assessment.outcome)
      addOutcome(
        row,
        'round_monitoring_assessments',
        item.sequence,
        sha256(item.payload),
        assessment.issuedAt,
        getRoundPositionContract(opening, assessment.issuedAt),
        assessment.outcome,
      );
  }
  return row;
};

const readEvidence = (db, startAt, endAt, asOf) => {
  const schema = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name),
  );
  if (!schema.has('round_openings') && !schema.has('chart_evidence_events'))
    throw new Error('The selected SQLite archive has no round openings or chart evidence tables.');
  const query = (table, sql) => (schema.has(table) ? db.prepare(sql) : null);
  const queries = {
    technical: query(
      'round_openings',
      'SELECT issued_at,observed_at,content_hash,technical FROM round_openings WHERE round_key=? AND issued_at<=?',
    ),
    decision: query(
      'round_opening_decisions',
      'SELECT issued_at,decision FROM round_opening_decisions WHERE round_key=? AND issued_at<=?',
    ),
    reference: query(
      'round_opening_references',
      'SELECT starts_at,recorded_at,reference FROM round_opening_references WHERE round_key=? AND recorded_at<=?',
    ),
    gap: query(
      'round_opening_gaps',
      'SELECT recorded_at FROM round_opening_gaps WHERE round_key=? AND recorded_at<=?',
    ),
    conflict: query(
      'round_opening_conflicts',
      'SELECT kind,observed_at AS observedAt,content_hash AS contentHash FROM round_opening_conflicts WHERE round_key=? AND observed_at<=? ORDER BY observed_at,kind,content_hash',
    ),
    assessment: query(
      'round_monitoring_assessments',
      'SELECT sequence,issued_at,observed_at,payload FROM round_monitoring_assessments WHERE round_key=? AND issued_at<=? ORDER BY observed_at,sequence',
    ),
  };
  const roundsByStart = new Map();
  for (let at = startAt; at < endAt; at += openingRoundDurationMs) {
    roundsByStart.set(at, readRound(getOpeningRound(at), asOf, queries));
  }
  const outcomes = query(
    'chart_evidence_events',
    `SELECT event_id,recorded_at,payload,content_hash
    FROM chart_evidence_events WHERE event='outcome' AND recorded_at BETWEEN ? AND ?
    AND json_extract(payload,'$.contract.startsAt')>=? AND json_extract(payload,'$.contract.startsAt')<?
    ORDER BY recorded_at,sequence`,
  );
  for (const item of outcomes?.iterate(startAt, asOf, startAt, endAt) ?? []) {
    const event = decodeHashed(item.payload, item.content_hash, 'chart_evidence_events');
    const row = roundsByStart.get(event.contract?.startsAt);
    requireRecord(
      row &&
        event.event === 'outcome' &&
        event.eventId === item.event_id &&
        event.recordedAt === item.recorded_at &&
        isChartCollectorEvent(event, event.recorderId),
      'chart_evidence_events',
    );
    addOutcome(
      row,
      'chart_evidence_events',
      item.event_id,
      item.content_hash,
      event.recordedAt,
      event.contract,
      event.outcome,
    );
  }
  if (schema.has('advisor_advice') !== schema.has('advisor_events'))
    throw new Error('Incomplete advisor ledger in the selected archive.');
  if (schema.has('advisor_advice')) {
    const sales =
      db.prepare(`SELECT d.id AS intent_id,d.evaluated_at,d.summary_payload AS intent,d.summary_hash AS intent_hash,
      e.id AS event_id,e.recorded_at,e.summary_payload AS execution,e.summary_hash AS event_hash
      FROM advisor_advice d JOIN advisor_events e ON e.advice_id=d.id
      WHERE d.action='sell' AND e.kind='fill' AND d.evaluated_at>=? AND d.evaluated_at<? AND e.recorded_at<=?
      AND json_extract(d.summary_payload,'$.contract.startsAt')>=? AND json_extract(d.summary_payload,'$.contract.startsAt')<?
      ORDER BY e.recorded_at,e.sequence`);
    for (const sale of sales.iterate(startAt, endAt, asOf, startAt, endAt)) {
      const intent = decodeHashed(sale.intent, sale.intent_hash, 'advisor_advice');
      const event = decodeHashed(sale.execution, sale.event_hash, 'advisor_events');
      const row = roundsByStart.get(intent.contract?.startsAt);
      requireRecord(
        row &&
          intent.id === sale.intent_id &&
          intent.action === 'sell' &&
          intent.evaluatedAt === sale.evaluated_at &&
          event.kind === 'fill' &&
          event.action === 'sell' &&
          event.id === sale.event_id &&
          event.id === intent.id + ':execution' &&
          event.adviceId === intent.id &&
          typeof intent.positionId === 'string' &&
          event.positionId === intent.positionId &&
          event.recordedAt === sale.recorded_at &&
          event.recordedAt >= intent.evaluatedAt &&
          isSameKalshiContract(event.contract, intent.contract),
        'advisor_events',
      );
      row.fills.push({ account: 'advisor', intent, event });
    }
  }
  const unverifiedLedgerSettlements = {};
  for (const table of ['paper_events', 'advisor_events']) {
    if (schema.has(table))
      unverifiedLedgerSettlements[table] = readLedgerOutcomes(
        db,
        table,
        roundsByStart,
        startAt,
        endAt,
        asOf,
      );
  }
  return {
    schemaVersion: 'round-evaluation-evidence-v1',
    startAt,
    endAt,
    asOf,
    source: {
      storage: 'local-research-sqlite',
      tables: tables.filter((table) => schema.has(table)),
      unverifiedLedgerSettlements,
    },
    rounds: [...roundsByStart.values()],
  };
};

// One SQLite snapshot includes committed WAL rows and their original receipt clocks.
// This offline reader has no research initializer, network client or write connection.
export const readRoundEvaluationEvidence = async ({ databasePath, startAt, endAt, asOf }) => {
  if (
    typeof databasePath !== 'string' ||
    !databasePath ||
    !getOpeningRound(startAt) ||
    !getOpeningRound(endAt) ||
    startAt % openingRoundDurationMs ||
    endAt % openingRoundDurationMs ||
    startAt >= endAt ||
    !Number.isSafeInteger(asOf) ||
    asOf < endAt ||
    asOf > Date.now()
  )
    throw new Error(
      'Choose a local archive, a completed UTC quarter-hour window and a receipt cutoff through the present.',
    );
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(resolve(databasePath), { readOnly: true });
  try {
    database.exec('PRAGMA query_only=ON');
    database.exec('BEGIN');
    return readEvidence(database, startAt, endAt, asOf);
  } finally {
    // Closing releases the read transaction even if a damaged record was rejected.
    database.close();
  }
};
