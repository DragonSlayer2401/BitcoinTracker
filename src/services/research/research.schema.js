import 'server-only';
import { getResearchWriteTransaction } from './research.connection';
import { ResearchDataError } from './researchDataError';

// The chart recorder keeps its evidence separate from the historical forecast archive.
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
];

const requiredSchemaObjects = schemaStatements.map((statement) => {
  const [, type, name] = statement.match(/CREATE (TABLE|INDEX) IF NOT EXISTS ([a-z_]+)/);
  return {
    name,
    type: type.toLowerCase(),
    columns: [...statement.matchAll(/^\s*([a-z_]+)\s+(?:TEXT|INTEGER)\b/gm)].map(
      (match) => match[1],
    ),
  };
});
async function hasInitializedSchema(client) {
  const schema = await client.execute(
    "SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
  );
  const existingObjects = new Map(schema.rows.map((row) => [row.name, row.type]));
  const hasMissingObjects = requiredSchemaObjects.some(
    (item) => existingObjects.get(item.name) !== item.type,
  );
  if (hasMissingObjects) return false;

  for (const table of requiredSchemaObjects.filter((item) => item.type === 'table')) {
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
  // Older assessments marked every exchange outcome as settled, even when a position
  // or its account evidence was still pending. Keep those rounds in the settlement queue.
  await transaction.execute(`UPDATE round_monitoring_assessments SET reconciled=1
    WHERE settled=1 AND CASE WHEN json_valid(payload) THEN
      json_type(payload, '$.outcome')='object'
      AND json_type(payload, '$.positions')='array'
      AND NOT EXISTS (
        SELECT 1 FROM json_each(payload, '$.positions') AS position
        WHERE json_extract(payload, position.fullkey || '.evidenceStatus') IS NOT 'available'
          OR COALESCE(json_extract(payload, position.fullkey || '.holdingStatus'), 'pending')
            IN ('held', 'pending')
      ) END`);
};

export const initializeResearchSchema = async (client) => {
  // A current archive remains readable while a database viewer holds a write lock.
  if (await hasInitializedSchema(client)) return;

  // An independent web or collector process may have upgraded the same database
  // since the initial read. Inspect the legacy columns only after acquiring the write lock.
  const transaction = await getResearchWriteTransaction(client);
  try {
    await upgradeRoundMonitoring(transaction);
    await transaction.batch(schemaStatements);
    if (!(await hasInitializedSchema(transaction))) {
      throw new ResearchDataError(
        'Research storage has an incomplete schema. Existing data is retained; restore the missing schema objects before recording more evidence.',
        503,
      );
    }
    await transaction.commit();
  } finally {
    transaction.close();
  }
};
