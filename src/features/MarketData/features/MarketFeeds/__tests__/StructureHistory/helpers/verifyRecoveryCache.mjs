import assert from 'node:assert/strict';
import { afterEach, beforeEach, it, mock } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openRecoveryHistoryCache } from '@/services/marketHistory/recoveryHistoryCache.repository';
import { createCoinbaseRecoveryHistory } from '@/services/coinbase/coinbaseRecoveryHistory.service';

const hour = 3_600_000;
const end = Date.UTC(2026, 11, 5, 7);
let directory;
let configuration;
let handles;
let clock;
beforeEach(async () => {
  directory = await mkdtemp(path.join(process.env.MARKET_HISTORY_TEST_DIRECTORY, 'cache-'));
  configuration = { url: pathToFileURL(path.join(directory, 'cache.db')).href };
  clock = end + 120_000;
  handles = [];
});
afterEach(async () => {
  for (const cache of handles) cache.close();
});

it('restores 28 days of public BTC-USD candles on the first twelve-hour visit without requesting them again', async () => {
  const openCache = async () => {
    const db = await openRecoveryHistoryCache(configuration);
    handles.push(db);
    return db;
  };
  const load = mock.fn(async (start, stop) => {
    clock += 5;
    const minutes = Array.from({ length: (stop - start) / 60_000 }, (_, i) =>
      Object.freeze({
        time: start + i * 60_000,
        open: 101,
        close: 103,
        low: 99,
        high: 104,
        volume: 18,
      }),
    );
    return {
      startsAt: start,
      endsAt: stop,
      receivedAt: clock,
      availableAt: clock,
      minutes,
      conflicts: [],
    };
  });
  const settings = { load, now: () => clock, openCache };
  const writer = createCoinbaseRecoveryHistory(settings);
  const hours = 28 * 24;
  for (let i = 0; i < hours / 12; i++) await writer.refresh(hours);
  assert.equal(writer.read(clock, hours).availableHours, hours);
  const firstSeen = writer.read(clock, hours).pages.at(-1).availableAt;
  const reader = createCoinbaseRecoveryHistory(settings);
  clock += 1000;
  await reader.refresh(12);
  assert.equal(reader.read(clock, hours).availableHours, hours);
  assert.equal(reader.read(clock, hours).pages.at(-1).availableAt, firstSeen);
  assert.ok(reader.read(firstSeen - 1, hours).pages.every((page) => page.availableAt < firstSeen));
  assert.equal(load.mock.callCount(), hours / 4);
});

it('continues using public Coinbase reads with an inaccessible optional disk cache', async () => {
  const load = mock.fn(async (start) => ({
    receivedAt: clock,
    availableAt: clock,
    minutes: [{ time: start, open: 100, close: 101, low: 98, high: 102, volume: 1 }],
    conflicts: [],
  }));
  const history = createCoinbaseRecoveryHistory({
    load,
    now: () => clock,
    openCache: async () => {
      throw new Error('Storage offline');
    },
  });
  await history.refresh();
  assert.equal(load.mock.callCount(), 3);
  assert.equal(history.read(clock).availableHours, 3);
});
