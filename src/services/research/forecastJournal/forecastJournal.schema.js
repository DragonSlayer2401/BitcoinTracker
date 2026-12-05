import { KALSHI_SERIES } from '../../../features/MarketData/utils/kalshi/contract.utils';

export const chartOutcomeStart =
  "CASE WHEN json_valid(payload) THEN json_extract(payload,'$.contract.startsAt') END";
export const monitoringOutcomePredicate =
  "CASE WHEN json_valid(payload) THEN json_type(payload,'$.outcome')='object' END";

// Older processes can still attempt to materialize their broader journal on this
// database. Drop those rows while allowing their refresh transaction to complete.
const ineligible = (prefix) =>
  `(${prefix}prediction IS NULL OR ${prefix}prediction NOT IN ('UP','DOWN') OR
    ${prefix}status IS NULL OR ${prefix}status NOT IN ('pending','correct','incorrect'))`;
export const purgeIneligibleJournalRows = `DELETE FROM forecast_journal WHERE ${ineligible('')}
  OR NOT EXISTS (SELECT 1 FROM round_openings WHERE round_key=
    'kalshi/${KALSHI_SERIES}/BTC-USD/' || forecast_journal.starts_at || '/' || forecast_journal.expires_at)`;
const filterJournalWrite = (
  operation,
) => `CREATE TRIGGER IF NOT EXISTS journal_directional_${operation}
  BEFORE ${operation} ON forecast_journal WHEN ${ineligible('NEW.')}
  BEGIN
    DELETE FROM forecast_journal WHERE starts_at=${operation === 'insert' ? 'NEW' : 'OLD'}.starts_at;
    SELECT RAISE(IGNORE);
  END`;

const invalidate = (name, table, condition = '', roundKey = 'NEW.round_key') =>
  `
  CREATE TRIGGER IF NOT EXISTS journal_${name} AFTER INSERT ON ${table}
  ${condition ? 'WHEN ' + condition : ''}
  BEGIN
    INSERT INTO forecast_journal_dirty(round_key,refresh_at) VALUES(${roundKey},0)
    ON CONFLICT(round_key) DO UPDATE SET refresh_at=0;
  END`.trim();

// These indexes only contain outcome-bearing receipts. Ordinary monitoring ticks
// never invalidate a forecast or require rereading its technical snapshot.
export const forecastJournalSchema = [
  `CREATE TABLE IF NOT EXISTS round_learning_reviews (
    starts_at INTEGER PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    prediction TEXT,
    outcome TEXT,
    issue_status TEXT NOT NULL,
    outcome_status TEXT NOT NULL,
    payload TEXT NOT NULL,
    settlement_attempt_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS review_settlement_queue ON round_learning_reviews(settlement_attempt_at,expires_at)
    WHERE outcome_status='unresolved'`,
  `CREATE TABLE IF NOT EXISTS round_learning_coverage (
    slot INTEGER PRIMARY KEY CHECK(slot=1),
    through_start INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS forecast_journal (
    starts_at INTEGER PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    prediction TEXT,
    outcome TEXT,
    status TEXT NOT NULL,
    issued_at INTEGER,
    ticker TEXT,
    result_reason TEXT,
    price_attempt_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS forecast_journal_prices (
    starts_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ticker TEXT NOT NULL,
    through_at INTEGER NOT NULL,
    high_yes_micros INTEGER,
    low_yes_micros INTEGER,
    complete INTEGER NOT NULL CHECK (complete IN (0,1)),
    PRIMARY KEY(starts_at,expires_at,ticker)
  )`,
  `CREATE TABLE IF NOT EXISTS forecast_journal_dirty (
    round_key TEXT PRIMARY KEY,
    refresh_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_learning_dirty (
    round_key TEXT PRIMARY KEY,
    refresh_at INTEGER NOT NULL
  )`,
  // Existing installations may have an older journal reader draining its queue.
  // Keep a separate acknowledgement for the learning projection.
  ...['insert', 'update'].map(
    (operation) => `CREATE TRIGGER IF NOT EXISTS review_dirty_${operation}
    AFTER ${operation} ON forecast_journal_dirty WHEN NEW.refresh_at=0 BEGIN
    INSERT INTO round_learning_dirty(round_key,refresh_at) VALUES(NEW.round_key,0)
    ON CONFLICT(round_key) DO UPDATE SET refresh_at=0; END`,
  ),
  'CREATE INDEX IF NOT EXISTS journal_score ON forecast_journal(status)',
  "CREATE INDEX IF NOT EXISTS journal_price_queue ON forecast_journal(price_attempt_at,starts_at) WHERE status='pending' AND ticker IS NOT NULL",
  filterJournalWrite('insert'),
  filterJournalWrite('update'),
  `CREATE INDEX IF NOT EXISTS journal_monitor_outcomes ON round_monitoring_assessments(round_key)
    WHERE ${monitoringOutcomePredicate}`,
  `CREATE INDEX IF NOT EXISTS journal_chart_outcomes ON chart_evidence_events(${chartOutcomeStart})
    WHERE event='outcome'`,
  invalidate('opening', 'round_openings'),
  invalidate('decision', 'round_opening_decisions'),
  invalidate('gap', 'round_opening_gaps'),
  invalidate('reference', 'round_opening_references'),
  invalidate('reference_conflict', 'round_opening_conflicts', "NEW.kind='reference'"),
  invalidate(
    'monitor_result',
    'round_monitoring_assessments',
    monitoringOutcomePredicate.replaceAll('payload', 'NEW.payload'),
  ),
  invalidate(
    'chart_result',
    'chart_evidence_events',
    "NEW.event='outcome' AND CASE WHEN json_valid(NEW.payload) THEN json_type(NEW.payload,'$.contract.startsAt')='integer' AND json_type(NEW.payload,'$.contract.expiresAt')='integer' END",
    `'kalshi/${KALSHI_SERIES}/BTC-USD/' || json_extract(NEW.payload,'$.contract.startsAt') || '/' || json_extract(NEW.payload,'$.contract.expiresAt')`,
  ),
];
