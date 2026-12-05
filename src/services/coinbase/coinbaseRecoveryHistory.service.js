import 'server-only';
import { fetchCoinbaseRecoveryCandles } from './coinbase.service';
import {
  createCoinbaseRecoveryCache,
  openCoinbaseRecoveryCache,
} from './coinbaseRecoveryCache.service';

const hour = 3_600_000;
const maximumHours = 672;
const hourStart = (time) => Math.floor(time / hour) * hour;
const fields = ['open', 'high', 'low', 'close', 'volume'];
const checkHours = (hours) => {
  if (!Number.isInteger(hours) || hours < 12 || hours > maximumHours)
    throw new RangeError('Invalid Coinbase recovery history range.');
};
const assembleHour = (startsAt, batch, previous) => {
  const endsAt = startsAt + hour;
  const minutes = new Map(previous?.minutes.map((row) => [row.time, row]));
  const conflicts = new Set(previous?.conflicts);
  for (const time of batch.conflicts) if (time >= startsAt && time < endsAt) conflicts.add(time);
  for (const row of batch.minutes) {
    if (row.time < startsAt || row.time >= endsAt) continue;
    const prior = minutes.get(row.time);
    if (prior && fields.some((field) => prior[field] !== row[field])) conflicts.add(row.time);
    else minutes.set(row.time, row);
  }
  for (const time of conflicts) minutes.delete(time);
  return Object.freeze({
    startsAt,
    endsAt,
    receivedAt: batch.receivedAt,
    availableAt: batch.availableAt,
    minutes: Object.freeze([...minutes.values()].sort((a, b) => a.time - b.time)),
    conflicts: Object.freeze([...conflicts].sort((a, b) => a - b)),
  });
};

export const createCoinbaseRecoveryHistory = ({
  load = fetchCoinbaseRecoveryCandles,
  now = () => Date.now(),
  openCache = openCoinbaseRecoveryCache,
} = {}) => {
  const cache = new Map();
  const storage = createCoinbaseRecoveryCache(openCache, now, cache, maximumHours);
  let pending;
  let retryAt = 0;
  let problem = null;
  const restore = async (hours = 12) => {
    checkHours(hours);
    await storage.restore(hourStart(now()));
    for (const entry of cache.values()) {
      if (entry.problem && entry.retryAt > now() && entry.retryAt > retryAt) {
        retryAt = entry.retryAt;
        problem = entry.problem;
      }
    }
  };
  const read = (cutoff, hours = 12) => {
    checkHours(hours);
    if (!Number.isSafeInteger(cutoff) || cutoff <= 0)
      throw new RangeError('Invalid Coinbase recovery cutoff.');
    const end = hourStart(cutoff);
    const pages = [];
    let completedHours = 0;
    for (let i = 1; i <= hours; i++) {
      const entry = cache.get(end - i * hour);
      if (!entry || entry.at > cutoff) continue;
      completedHours++;
      if (entry.page && entry.page.availableAt <= cutoff) pages.push(entry.page);
    }
    const availableHours = pages.filter((page) => page.minutes.length).length;
    const ready = pages.length === hours && pages.every((page) => page.minutes.length === 60);
    const status = ready
      ? 'ready'
      : pending
        ? 'loading'
        : completedHours || problem
          ? availableHours
            ? 'partial'
            : 'unavailable'
          : 'idle';
    return {
      sourceId: 'coinbase-btc-usd',
      provenance: 'official-historical',
      intervalSeconds: 60,
      requestedHours: hours,
      completedHours,
      availableHours,
      unavailableHours: completedHours - availableHours,
      pages,
      status,
      reason:
        problem ??
        (status === 'partial'
          ? 'Some Coinbase BTC–USD minute candles are missing or disputed.'
          : null),
    };
  };
  const refresh = async (hours = 12) => {
    checkHours(hours);
    const at = now();
    if (at < retryAt) return;
    if (pending) return pending;
    const end = hourStart(at);
    for (const start of cache.keys()) if (start < end - maximumHours * hour) cache.delete(start);
    pending = (async () => {
      await restore(hours);
      if (now() < retryAt) return;
      let until = end;
      let requests = 0;
      const from = end - hours * hour;
      while (until > from && requests < 3) {
        if ((cache.get(until - hour)?.retryAt ?? 0) > now()) {
          until -= hour;
          continue;
        }
        let start = until - hour;
        while (
          start > from &&
          until - start < 4 * hour &&
          (cache.get(start - hour)?.retryAt ?? 0) <= now()
        )
          start -= hour;
        const { from: first, lease } = await storage.reserve(start, until);
        if (first === until) {
          // A live peer already owns this range. Hydrate its page on a later poll.
          retryAt = now() + 1000;
          break;
        }
        start = first;
        requests++;
        try {
          const batch = await load(start, until);
          if (
            !Number.isSafeInteger(batch.receivedAt) ||
            batch.receivedAt < until ||
            !Number.isSafeInteger(batch.availableAt) ||
            batch.availableAt < batch.receivedAt ||
            batch.availableAt > now()
          )
            throw new Error('Invalid Coinbase history receipt.');
          for (let t = start; t < until; t += hour) {
            const page = assembleHour(t, batch, cache.get(t)?.page);
            const entry = {
              page,
              at: page.availableAt,
              retryAt: page.minutes.length === 60 ? t + (maximumHours + 2) * hour : now() + hour,
            };
            cache.set(t, entry);
            await storage.save(t, lease, entry);
          }
          problem = null;
        } catch (error) {
          const checkedAt = now();
          problem =
            error?.status === 429
              ? 'Coinbase historical requests are waiting for the public rate limit.'
              : 'Some Coinbase BTC–USD minute candles are temporarily unavailable.';
          retryAt =
            checkedAt +
            Math.max(60_000, Number.isSafeInteger(error?.retryAfterMs) ? error.retryAfterMs : 0);
          for (let t = start; t < until; t += hour) {
            const entry = { page: cache.get(t)?.page, at: checkedAt, retryAt, problem };
            cache.set(t, entry);
            await storage.save(t, lease, entry);
          }
          break;
        }
        until = start;
      }
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
  return { read, restore, refresh };
};

const history = createCoinbaseRecoveryHistory();
export const readCoinbaseRecoveryHistory = history.read;
export const restoreCoinbaseRecoveryHistory = history.restore;
export const refreshCoinbaseRecoveryHistory = history.refresh;
