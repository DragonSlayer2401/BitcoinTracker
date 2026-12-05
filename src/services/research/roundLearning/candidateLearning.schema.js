export const candidateLearningSchema = [
  `CREATE TABLE IF NOT EXISTS coinbase_opening_trial_blocks (
    block INTEGER PRIMARY KEY,
    evaluated_at INTEGER NOT NULL,
    summary TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS opening_model_history (
    sequence INTEGER PRIMARY KEY,
    version TEXT NOT NULL,
    action TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    effective_open INTEGER NOT NULL,
    reason TEXT NOT NULL
  )`,
];
