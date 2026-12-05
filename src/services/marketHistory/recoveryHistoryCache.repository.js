import 'server-only';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { getKalshiRateLimitDatabaseConfiguration } from '../kalshi/rateLimit/rateLimit.repository';

// This is an operational cache. Local installs keep it beside the shared
// limiter and store completed Coinbase candles separately.
// Hosted workers use the same configured shared database.
export const getRecoveryHistoryCacheConfiguration = (environment = process.env) => {
  const configuration = getKalshiRateLimitDatabaseConfiguration(environment);
  if (!configuration.url.startsWith('file:')) return configuration;
  const base = pathToFileURL(process.cwd() + path.sep);
  const directory = path.dirname(fileURLToPath(new URL(configuration.url, base)));
  return { url: pathToFileURL(path.join(directory, 'coinbase-recovery-cache.db')).href };
};

export const signRecoveryHour = (fingerprint, startsAt, receivedAt, availableAt, payload) =>
  createHash('sha256')
    .update(JSON.stringify([fingerprint, startsAt, receivedAt, availableAt, payload]))
    .digest('hex');

export const openRecoveryHistoryCache = async (configuration) => {
  if (configuration.url.startsWith('file:'))
    await mkdir(path.dirname(fileURLToPath(configuration.url)), { recursive: true });
  const client = createClient(configuration);
  try {
    await client.execute(`CREATE TABLE IF NOT EXISTS coinbase_recovery_hours_v1 (
      fingerprint TEXT NOT NULL, starts_at INTEGER NOT NULL,
      payload TEXT, digest TEXT, received_at INTEGER, available_at INTEGER,
      checked_at INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, problem TEXT,
      lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (fingerprint, starts_at)
    )`);
  } catch (error) {
    client.close();
    throw error;
  }
  const fields =
    'starts_at, payload, digest, received_at, available_at, checked_at, retry_at, problem';
  return {
    async read(fingerprint, from, until) {
      const result = await client.execute({
        sql: `SELECT ${fields} FROM coinbase_recovery_hours_v1 WHERE fingerprint = ? AND starts_at >= ? AND starts_at < ?`,
        args: [fingerprint, from, until],
      });
      return result.rows;
    },
    async index(fingerprint, from, until) {
      const result = await client.execute({
        sql: `SELECT starts_at, checked_at, digest, problem, retry_at FROM coinbase_recovery_hours_v1 WHERE fingerprint = ? AND starts_at >= ? AND starts_at < ?`,
        args: [fingerprint, from, until],
      });
      return result.rows;
    },
    async claim(fingerprint, startsAt, clock, lease) {
      const result = await client.execute({
        sql: `INSERT INTO coinbase_recovery_hours_v1 (fingerprint, starts_at, lease, lease_until)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(fingerprint, starts_at) DO UPDATE
              SET lease = excluded.lease, lease_until = excluded.lease_until
              WHERE lease_until <= ? AND retry_at <= ?
              RETURNING ${fields}`,
        args: [fingerprint, startsAt, lease, clock + 60_000, clock, clock],
      });
      return result.rows[0];
    },
    async save(fingerprint, startsAt, lease, row) {
      // A failed request retains the earlier verified vintage.
      const result = await client.execute({
        sql: `UPDATE coinbase_recovery_hours_v1 SET
                payload = COALESCE(?,payload), digest = COALESCE(?,digest),
                received_at = COALESCE(?,received_at), available_at = COALESCE(?,available_at),
                checked_at = ?, retry_at = ?, problem = ?, lease = NULL, lease_until = 0
              WHERE fingerprint = ? AND starts_at = ? AND lease = ?`,
        args: [
          row.payload ?? null,
          row.digest ?? null,
          row.received_at ?? null,
          row.available_at ?? null,
          row.checked_at,
          row.retry_at,
          row.problem,
          fingerprint,
          startsAt,
          lease,
        ],
      });
      return result.rowsAffected === 1;
    },
    async discardInvalid(fingerprint, row) {
      await client.execute({
        sql: `DELETE FROM coinbase_recovery_hours_v1 WHERE fingerprint = ? AND starts_at = ? AND checked_at = ? AND lease IS NULL`,
        args: [fingerprint, row.starts_at, row.checked_at],
      });
    },
    async prune(before) {
      await client.execute({
        sql: `DELETE FROM coinbase_recovery_hours_v1 WHERE starts_at < ?`,
        args: [before],
      });
    },
    close: () => client.close(),
  };
};
