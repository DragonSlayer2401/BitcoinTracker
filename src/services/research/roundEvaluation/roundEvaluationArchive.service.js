import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { isChartCollectorEvent } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import {
  getOpeningRoundContract,
  getStoredRoundContract,
} from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningContract.utils';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getRoundAssessment } from '@/features/Forecasting/features/RoundForecast/utils/roundAssessment.utils';

const tables = [
  'round_openings',
  'round_opening_decisions',
  'round_opening_references',
  'round_opening_gaps',
  'round_opening_conflicts',
  'round_monitoring_assessments',
  'chart_evidence_events',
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

const readRound = (round, asOf, queries) => {
  const { key } = round;
  const issue = queries.technical?.get(key, asOf);
  const technical = issue
    ? decodeHashed(issue.technical, issue.content_hash, 'round_openings')
    : null;
  if (issue)
    requireRecord(
      (technical === null || technical.roundKey === key) && issue.observed_at <= issue.issued_at,
      'round_openings',
    );
  const saved = queries.decision?.get(key, asOf);
  const decision = saved ? JSON.parse(saved.decision) : null;
  if (saved)
    requireRecord(
      issue &&
        (decision === null
          ? technical === null
          : decision.roundKey === key && decision.issuedAt === saved.issued_at),
      'round_opening_decisions',
    );
  const reference = queries.reference?.get(key, asOf);
  if (reference) {
    requireRecord(
      (['round-opening-decision-v2', 'round-opening-decision-v3'].includes(
        decision?.schemaVersion,
      ) ||
        (saved && decision === null)) &&
        reference.starts_at === round.startsAt &&
        reference.recorded_at >= saved.issued_at,
      'round_opening_references',
    );
    if (decision)
      decision.reference = {
        ...JSON.parse(reference.reference),
        recordedAt: reference.recorded_at,
      };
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
    assessments.push(getRoundAssessment(assessment));
    if (assessment.outcome) {
      let contract = getOpeningRoundContract(opening, assessment.issuedAt);
      if (
        !contract &&
        assessment.thesis === null &&
        reference &&
        reference.recorded_at <= assessment.issuedAt
      ) {
        const stored = JSON.parse(reference.reference);
        if (stored.availableAt <= reference.recorded_at)
          contract = getStoredRoundContract(round, stored, assessment.issuedAt);
      }
      addOutcome(
        row,
        'round_monitoring_assessments',
        item.sequence,
        sha256(item.payload),
        assessment.issuedAt,
        contract,
        assessment.outcome,
      );
    }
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
  return {
    schemaVersion: 'round-evaluation-evidence-v1',
    startAt,
    endAt,
    asOf,
    source: {
      storage: 'local-research-sqlite',
      tables: tables.filter((table) => schema.has(table)),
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
