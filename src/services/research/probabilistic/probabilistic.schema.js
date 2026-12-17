// Append-only receipts are independent of the mutable journal projections.
export const probabilisticSchema = [
  `CREATE TABLE IF NOT EXISTS probabilistic_sources (
 digest TEXT PRIMARY KEY,
 compressed BLOB NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_attempts (
 starts_at INTEGER NOT NULL,
 decision_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 reason TEXT NOT NULL,
 source_hash TEXT NOT NULL REFERENCES probabilistic_sources(digest),
 PRIMARY KEY(starts_at,decision_at,source_hash)
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_openings (
 starts_at INTEGER PRIMARY KEY,
 expires_at INTEGER NOT NULL,
 decision_at INTEGER NOT NULL,
 issued_at INTEGER NOT NULL,
 source_hash TEXT NOT NULL REFERENCES probabilistic_sources(digest),
 artifact_id TEXT,
 payload TEXT NOT NULL,
 content_hash TEXT NOT NULL,
 CHECK(decision_at>=starts_at-60000 AND decision_at<=issued_at AND issued_at<starts_at)
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_pretraining (
 sequence INTEGER PRIMARY KEY,
 published_at INTEGER NOT NULL,
 effective_open INTEGER NOT NULL,
 examples INTEGER NOT NULL,
 artifact_id TEXT UNIQUE,
 artifact TEXT,
 report TEXT NOT NULL,
 cohort_hash TEXT REFERENCES probabilistic_sources(digest)
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_progress (
 reviewed_at INTEGER PRIMARY KEY,
 resume_at INTEGER NOT NULL,
 summary TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_reviews (
 sequence INTEGER PRIMARY KEY,
 started_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 status TEXT NOT NULL,
 eligible INTEGER,
 retry_at INTEGER
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_training (
 sequence INTEGER PRIMARY KEY,
 published_at INTEGER NOT NULL,
 examples INTEGER NOT NULL,
 status TEXT NOT NULL,
 artifact_id TEXT UNIQUE,
 artifact TEXT,
 report TEXT NOT NULL,
 cohort_hash TEXT REFERENCES probabilistic_sources(digest)
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_deployments (
 sequence INTEGER PRIMARY KEY,
 recorded_at INTEGER NOT NULL,
 effective_open INTEGER NOT NULL,
 artifact_id TEXT REFERENCES probabilistic_training(artifact_id),
 action TEXT NOT NULL CHECK(action IN ('shadow','promoted','rejected','rolled_back')),
 reason TEXT NOT NULL,
 evaluation TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_safety_reviews (
 deployment INTEGER NOT NULL REFERENCES probabilistic_deployments(sequence),
 look INTEGER NOT NULL,
 cutoff INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 evaluation TEXT NOT NULL,
 PRIMARY KEY(deployment,look)
)`,
  `CREATE TABLE IF NOT EXISTS probabilistic_settlements (
 starts_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 digest TEXT NOT NULL,
 receipt TEXT NOT NULL,
 PRIMARY KEY(starts_at,digest)
)`,
  `CREATE INDEX IF NOT EXISTS probabilistic_artifact_rounds ON probabilistic_openings(artifact_id,starts_at)`,
];
