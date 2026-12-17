// This ledger has no deployment actions. Reconstructed examples cannot
// occupy a live slot and are never exposed as prospective predictions.
export const contextualSchema = [
  `CREATE TABLE IF NOT EXISTS contextual_snapshots (
 starts_at INTEGER NOT NULL,
 checkpoint TEXT NOT NULL,
 provenance TEXT NOT NULL,
 decision_at INTEGER NOT NULL,
 issued_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 schema_version TEXT NOT NULL,
 source_hash TEXT NOT NULL,
 artifact_id TEXT,
 history_hash TEXT,
 payload TEXT NOT NULL,
 content_hash TEXT NOT NULL,
 PRIMARY KEY(starts_at,checkpoint,provenance,schema_version),
 CHECK(decision_at>=starts_at-60000 AND decision_at<=issued_at AND issued_at<starts_at+900000 AND issued_at<=recorded_at)
 )`,
  `CREATE TABLE IF NOT EXISTS contextual_training_inputs (
 receipt_hash TEXT PRIMARY KEY,
 source_hash TEXT NOT NULL,
 payload BLOB NOT NULL,
 checksum TEXT NOT NULL
 )`,
  `CREATE INDEX IF NOT EXISTS contextual_input_source ON contextual_training_inputs(source_hash)`,
  // A changed packet or receipt must pass the full checksum check again.
  `CREATE TRIGGER IF NOT EXISTS contextual_source_changed AFTER UPDATE ON probabilistic_sources
 BEGIN DELETE FROM contextual_training_inputs WHERE source_hash=OLD.digest; END`,
  `CREATE TRIGGER IF NOT EXISTS contextual_source_removed AFTER DELETE ON probabilistic_sources
 BEGIN DELETE FROM contextual_training_inputs WHERE source_hash=OLD.digest; END`,
  `CREATE TRIGGER IF NOT EXISTS contextual_snapshot_changed AFTER UPDATE ON contextual_snapshots
 BEGIN DELETE FROM contextual_training_inputs WHERE receipt_hash=OLD.content_hash; END`,
  `CREATE TABLE IF NOT EXISTS contextual_runs (
 sequence INTEGER PRIMARY KEY,
 published_at INTEGER NOT NULL,
 schema_version TEXT NOT NULL,
 artifact_id TEXT,
 history_hashes TEXT NOT NULL,
 report_hash TEXT NOT NULL,
 cohort_key TEXT NOT NULL
 )`,
  `CREATE TABLE IF NOT EXISTS contextual_price_checks (
 starts_at INTEGER PRIMARY KEY,
 attempted_at INTEGER NOT NULL
 )`,
  `CREATE TABLE IF NOT EXISTS contextual_trade_minutes (
 starts_at INTEGER NOT NULL,
 ticker TEXT NOT NULL,
 start_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 high_micros INTEGER,
 low_micros INTEGER,
 PRIMARY KEY(starts_at,ticker,start_at)
 )`,
];
