import 'server-only';
import { randomUUID } from 'node:crypto';
import { parseCandles } from './coinbase.service';
import {
  getRecoveryHistoryCacheConfiguration,
  openRecoveryHistoryCache,
  signRecoveryHour,
} from '../marketHistory/recoveryHistoryCache.repository';

const hour = 3_600_000;
const source = 'public/coinbase-btc-usd/minute-v1';
export const openCoinbaseRecoveryCache = () =>
  openRecoveryHistoryCache(getRecoveryHistoryCacheConfiguration());

export const restoreCoinbaseHour = (row) => {
  const {
    starts_at: startsAt,
    received_at: receivedAt,
    available_at: availableAt,
    payload,
    digest,
  } = row;
  const endsAt = startsAt + hour;
  if (
    !Number.isSafeInteger(startsAt) ||
    startsAt <= 0 ||
    startsAt % hour ||
    !Number.isSafeInteger(receivedAt) ||
    receivedAt < endsAt ||
    !Number.isSafeInteger(availableAt) ||
    availableAt < receivedAt ||
    payload.length > 32_000 ||
    signRecoveryHour(source, startsAt, receivedAt, availableAt, payload) !== digest
  )
    throw new Error('Invalid cached Coinbase hour.');
  const [tuples, conflicts] = JSON.parse(payload);
  if (!Array.isArray(tuples) || !Array.isArray(conflicts) || tuples.length + conflicts.length > 60)
    throw new Error('Invalid cached Coinbase minute coverage.');
  const minutes = parseCandles(tuples, receivedAt);
  const times = [...minutes.map((row) => row.time), ...conflicts];
  if (
    minutes.length !== tuples.length ||
    minutes.some((row) => !row.volume) ||
    new Set(times).size !== times.length ||
    times.some(
      (time) => !Number.isSafeInteger(time) || time % 60_000 || time < startsAt || time >= endsAt,
    )
  )
    throw new Error('Invalid cached Coinbase minutes.');
  return Object.freeze({
    startsAt,
    endsAt,
    receivedAt,
    availableAt,
    minutes: Object.freeze(minutes.map(Object.freeze)),
    conflicts: Object.freeze(conflicts),
  });
};

// Public data stays available when optional storage is offline. Never replace
// an existing verified hour without holding its bounded cross-worker lease.
export const createCoinbaseRecoveryCache = (open, now, pages, maximumHours) => {
  let connection;
  let retryAt = 0;
  let restoredAt = 0;
  let pending;
  const admit = (row) => {
    if (!Number.isSafeInteger(row.checked_at) || row.checked_at <= 0 || row.checked_at > now())
      return;
    const existing = pages.get(row.starts_at);
    if (
      existing &&
      (existing.at > row.checked_at ||
        (existing.at === row.checked_at && existing.digest === row.digest))
    )
      return;
    const page = row.payload === null ? null : restoreCoinbaseHour(row);
    const problem = [
      'Coinbase historical requests are waiting for the public rate limit.',
      'Some Coinbase BTC–USD minute candles are temporarily unavailable.',
    ].includes(row.problem)
      ? row.problem
      : null;
    pages.set(row.starts_at, {
      page,
      at: row.checked_at,
      retryAt: row.retry_at,
      digest: row.digest,
      problem,
    });
  };
  const optional = async (operation) => {
    if (!open || now() < retryAt) return null;
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Cache timeout')), 1200);
      });
      const run = async () => {
        connection ??= Promise.resolve()
          .then(open)
          .catch((error) => {
            connection = null;
            throw error;
          });
        return operation(await connection);
      };
      return await Promise.race([run(), timeout]);
    } catch {
      retryAt = now() + 60_000;
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  const restore = (until) => {
    if (!open || now() < restoredAt) return pending ?? Promise.resolve();
    if (pending) return pending;
    restoredAt = now() + 30_000;
    pending = optional(async (db) => {
      const from = until - maximumHours * hour;
      await db.prune(from);
      const index = await db.index(source, from, until);
      const changed = index.filter(
        (row) =>
          row.checked_at > 0 &&
          (!pages.has(row.starts_at) ||
            pages.get(row.starts_at).at < row.checked_at ||
            (pages.get(row.starts_at).at === row.checked_at &&
              pages.get(row.starts_at).digest !== row.digest)),
      );
      // Recent hours become usable as soon as they are restored. Older saved
      // hours are read in the same pass without scheduling any network calls.
      for (let end = until; end > from; end -= 24 * hour) {
        const start = Math.max(from, end - 24 * hour);
        if (!changed.some((item) => item.starts_at >= start && item.starts_at < end)) continue;
        const rows = await db.read(source, start, end);
        for (const row of rows) {
          try {
            admit(row);
          } catch {
            await db.discardInvalid(source, row);
          }
        }
      }
    }).finally(() => {
      pending = null;
    });
    return pending;
  };
  const reserve = async (start, end) => {
    const lease = randomUUID();
    const claim = await optional(async (db) => {
      let from = end;
      for (let t = end - hour; t >= start; t -= hour) {
        const previous = await db.claim(source, t, now(), lease);
        if (!previous) break;
        try {
          admit(previous);
        } catch {
          // Our lease can replace a damaged payload with a newly verified response.
        }
        from = t;
      }
      return { from, lease };
    });
    if (claim && claim.from === end) restoredAt = 0;
    return claim ?? { from: start, lease: null };
  };
  const save = async (start, lease, entry) => {
    if (!lease) return;
    const row = { checked_at: entry.at, retry_at: entry.retryAt, problem: entry.problem ?? null };
    if (entry.page) {
      const { receivedAt, availableAt, minutes, conflicts } = entry.page;
      const tuples = minutes.map(({ time, low, high, open, close, volume }) => [
        time / 1000,
        low,
        high,
        open,
        close,
        volume,
      ]);
      const payload = JSON.stringify([tuples, conflicts]);
      Object.assign(row, {
        received_at: receivedAt,
        available_at: availableAt,
        payload,
        digest: signRecoveryHour(source, start, receivedAt, availableAt, payload),
      });
      entry.digest = row.digest;
    }
    await optional((db) => db.save(source, start, lease, row));
  };
  return { restore, reserve, save };
};
