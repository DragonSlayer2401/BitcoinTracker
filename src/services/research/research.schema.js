import 'server-only';
import { getResearchWriteTransaction, runResearchConnectionOperation } from './research.connection';
import { ResearchDataError } from './researchDataError';
import { candidateLearningSchema } from './roundLearning/candidateLearning.schema';
import { probabilisticSchema } from './probabilistic/probabilistic.schema';
import { recoverySchema } from './roundMonitoring/recovery.schema';
import { contextualSchema } from './contextual/contextual.schema';
import {
  forecastJournalSchema,
  chartOutcomeStart,
  monitoringOutcomePredicate,
  purgeIneligibleJournalRows,
} from './forecastJournal/forecastJournal.schema';

// The recorder stores as-issued chart forecasts and their supporting evidence.
const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS chart_evidence_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    event TEXT NOT NULL CHECK(event IN ('forecast','outcome')),
    recorded_at INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    payload TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS chart_evidence_recorded_at ON chart_evidence_events(recorded_at)',
  `CREATE TABLE IF NOT EXISTS collector_heartbeats (
    collector_id TEXT PRIMARY KEY,
    heartbeat_at INTEGER NOT NULL,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_openings (
    round_key TEXT PRIMARY KEY,
    issued_at INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    technical TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_opening_gaps (
    round_key TEXT PRIMARY KEY,
    recorded_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_opening_checks (
    round_key TEXT PRIMARY KEY,
    first_checked_at INTEGER,
    last_checked_at INTEGER,
    reason TEXT NOT NULL,
    retry_needed INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TRIGGER IF NOT EXISTS opening_gap_reason AFTER INSERT ON round_opening_gaps
    BEGIN
      INSERT INTO round_opening_checks(round_key,reason) VALUES(NEW.round_key,'no_pre_open_check')
      ON CONFLICT(round_key) DO NOTHING;
    END`,
  `CREATE TABLE IF NOT EXISTS round_opening_decisions (
    round_key TEXT PRIMARY KEY REFERENCES round_openings(round_key),
    issued_at INTEGER NOT NULL,
    decision TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_opening_references (
    round_key TEXT PRIMARY KEY REFERENCES round_opening_decisions(round_key),
    starts_at INTEGER NOT NULL,
    recorded_at INTEGER NOT NULL,
    reference TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_opening_conflicts (
    round_key TEXT NOT NULL REFERENCES round_openings(round_key),
    kind TEXT NOT NULL CHECK (kind IN ('technical','reference')),
    content_hash TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (round_key, kind, content_hash)
  )`,
  `CREATE TABLE IF NOT EXISTS round_opening_warmup (
    slot INTEGER PRIMARY KEY CHECK (slot = 1),
    round_key TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    evidence TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_monitoring_assessments (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    round_key TEXT NOT NULL REFERENCES round_openings(round_key),
    observed_at INTEGER NOT NULL,
    issued_at INTEGER NOT NULL,
    reconciled INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    UNIQUE (round_key, observed_at)
  )`,
  'CREATE INDEX IF NOT EXISTS round_monitoring_reconciled ON round_monitoring_assessments(round_key) WHERE reconciled=1',
  ...forecastJournalSchema,
  ...candidateLearningSchema,
  ...probabilisticSchema,
  ...recoverySchema,
  ...contextualSchema,
];

const requiredSchemaObjects = schemaStatements.map((statement) => {
  const [, type, name] = statement.match(/CREATE (TABLE|INDEX|TRIGGER) IF NOT EXISTS ([a-z_0-9]+)/);
  return {
    name,
    type: type.toLowerCase(),
    columns: [...statement.matchAll(/^\s*([a-z_0-9]+)\s+(?:TEXT|INTEGER|BLOB)\b/gm)].map(
      (match) => match[1],
    ),
  };
});
async function hasInitializedSchema(client, legacyOnly = false) {
  const schema = await client.execute(
    "SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
  );
  const existingObjects = new Map(schema.rows.map((row) => [row.name, row.type]));
  const required = legacyOnly
    ? requiredSchemaObjects.slice(
        0,
        -probabilisticSchema.length - recoverySchema.length - contextualSchema.length,
      )
    : requiredSchemaObjects;
  const hasMissingObjects = required.some((item) => existingObjects.get(item.name) !== item.type);
  if (hasMissingObjects) return false;

  for (const table of required.filter((item) => item.type === 'table')) {
    const result = await client.execute(`PRAGMA table_info(${table.name})`);
    const existingColumns = new Set(result.rows.map((row) => row.name));
    if (table.columns.some((column) => !existingColumns.has(column))) return false;
  }
  return true;
}

const upgradeRoundMonitoring = async (transaction) => {
  const { rows } = await transaction.execute('PRAGMA table_info(round_monitoring_assessments)');
  const columns = new Set(rows.map((column) => column.name));
  if (!columns.has('settled') || columns.has('reconciled')) return;

  await transaction.execute(
    'ALTER TABLE round_monitoring_assessments ADD COLUMN reconciled INTEGER NOT NULL DEFAULT 0',
  );
  await transaction.execute(`UPDATE round_monitoring_assessments SET reconciled=1
    WHERE settled=1 AND ${monitoringOutcomePredicate}`);
};

const upgradeForecastJournal = async (transaction) => {
  const { rows } = await transaction.execute('PRAGMA table_info(forecast_journal)');
  if (!rows.length) return;
  const columns = new Set(rows.map((row) => row.name));
  for (const [name, type] of [
    ['ticker', 'TEXT'],
    ['result_reason', 'TEXT'],
    ['price_attempt_at', 'INTEGER'],
  ]) {
    if (!columns.has(name))
      await transaction.execute(`ALTER TABLE forecast_journal ADD COLUMN ${name} ${type}`);
  }
};

export const initializeResearchSchema = async (client) => {
  // A current archive remains readable while a database viewer holds a write lock.
  if (await runResearchConnectionOperation(client, () => hasInitializedSchema(client))) return;

  // An independent web or collector process may have upgraded the same database
  // since the initial read. Inspect the legacy columns only after acquiring the write lock.
  const transaction = await getResearchWriteTransaction(client);
  try {
    if (await hasInitializedSchema(transaction)) return;
    const additiveOnly = await hasInitializedSchema(transaction, true);
    await upgradeRoundMonitoring(transaction);
    await upgradeForecastJournal(transaction);
    await transaction.batch(schemaStatements);
    if (!(await hasInitializedSchema(transaction))) {
      throw new ResearchDataError(
        'Research storage has an incomplete schema. Existing data is retained; restore the missing schema objects before recording more evidence.',
        503,
      );
    }
    // Adding the shadow ledger alone must not refresh or remove historical evaluations.
    if (additiveOnly) {
      await transaction.commit();
      return;
    }
    await transaction.execute(purgeIneligibleJournalRows);
    // Rebuild from original facts on migration or repair. Initializing an already-current
    // schema is read-only, including when another process just completed this migration.
    await transaction.execute(`INSERT INTO forecast_journal_dirty(round_key,refresh_at)
      SELECT round_key,0 FROM round_openings UNION SELECT round_key,0 FROM round_opening_gaps WHERE true
      ON CONFLICT(round_key) DO UPDATE SET refresh_at=0`);
    // A verified receipt may be the only local evidence of a round after downtime.
    await transaction.execute(`INSERT OR IGNORE INTO forecast_journal_dirty(round_key,refresh_at)
      SELECT 'kalshi/KXBTC15M/BTC-USD/' || ${chartOutcomeStart} || '/' || json_extract(payload,'$.contract.expiresAt'),0
      FROM chart_evidence_events WHERE event='outcome' AND ${chartOutcomeStart} IS NOT NULL`);
    await transaction.commit();
  } finally {
    transaction.close();
  }
};
