export const recoverySchema = [
  `CREATE TABLE IF NOT EXISTS recovery_observations (
    starts_at INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,
    issued_at INTEGER NOT NULL,
    checkpoint INTEGER,
    payload TEXT NOT NULL,
    PRIMARY KEY(starts_at,observed_at),
    CHECK(starts_at<=observed_at AND observed_at<=issued_at AND issued_at<starts_at+900000)
  )`,
  'CREATE INDEX IF NOT EXISTS recovery_sample ON recovery_observations(checkpoint,starts_at) WHERE checkpoint IS NOT NULL',
  `CREATE TABLE IF NOT EXISTS recovery_simulations (
    starts_at INTEGER PRIMARY KEY,
    recorded_at INTEGER NOT NULL,
    payload TEXT NOT NULL
  )`,
];
