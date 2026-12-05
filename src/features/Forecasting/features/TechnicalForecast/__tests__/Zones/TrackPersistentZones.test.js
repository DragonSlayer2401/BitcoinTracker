import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { prepareStructureFrames } from '../../utils/marketStructure.utils';
import { createStructureZoneSession } from '../../utils/structureZoneSession.utils';

const start = Date.UTC(2026, 9, 1);
const minute = 60_000;
const series = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
const provenance = 'synthetic-fixture';
const formation = [
  [96, 98, 94, 96],
  [97, 100, 96, 98],
  [99, 104, 98, 101],
  [100, 102, 98, 99],
  [99, 101, 97, 98],
];
const prices = [
  ...formation,
  [99, 104, 98, 99],
  [99, 104, 97, 100],
  [98, 100, 92, 93],
  [96, 100, 95, 99],
  [99, 104, 98, 100],
  [100, 102, 97, 98],
  [100, 104, 99, 101],
  [101, 109, 100, 108],
  [108, 112, 104, 110],
  [110, 111, 101, 104],
];
const mirror = ([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close];
const rows = (paths) =>
  paths.map(([open, high, low, close], index) => {
    const startAt = start + index * minute,
      endAt = startAt + minute;
    return {
      kind: 'candle',
      sourceId: series.sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: 'levels',
      provenance,
      id: 'minute-' + index,
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt,
      open,
      high,
      low,
      close,
      volume: 3,
    };
  });
const read = (session, replay, at) => {
  const snapshot = replay.asOf(at);
  return session
    .observe(snapshot, prepareStructureFrames(snapshot, series))
    .frames.find(({ frame }) => frame.intervalSeconds === 60).frame.levels;
};
const engine = (observations, lookback = 6) =>
  createMarketReplay({ observations, provenance, lookbackMs: lookback * minute });
const seed = (levels, side) =>
  levels.zones.find(
    (zone) => zone.originalAnchor.time === start + 2 * minute && zone.side === side,
  );

it.each([
  ['resistance', 'support', prices],
  ['support', 'resistance', prices.map(mirror)],
])(
  'keeps the %s seed, distinct tests and role when the original pivots roll offscreen',
  (side, role, path) => {
    const observations = rows(path);
    const replay = engine(observations);
    const session = createStructureZoneSession();
    const issues = observations.map(({ receivedAt }) => read(session, replay, receivedAt));
    const original = seed(issues[4], side);
    const weakened = seed(issues[11], side);
    expect(weakened).toMatchObject({
      id: original.id,
      originalAnchor: original.originalAnchor,
      lower: original.lower,
      upper: original.upper,
      touchCount: 3,
      rejectionCount: 3,
      currentRole: side,
      strength: {
        assessment: 'deteriorating',
        deterioration: expect.arrayContaining([
          'contracting_reactions',
          'shortening_test_intervals',
        ]),
      },
    });
    expect(weakened.interactions.map((episode) => episode.startAt)).toEqual(
      [5, 9, 11].map((i) => start + i * minute),
    );
    expect(original.interactions).toEqual([]);
    expect(seed(issues[12], side)).toMatchObject({
      id: original.id,
      currentRole: null,
      lifecycleState: 'broken',
    });
    expect(seed(issues[13], side)).toMatchObject({
      id: original.id,
      currentRole: role,
      lifecycleState: 'role_reversed',
      retestCount: 1,
    });
    expect(seed(issues[14], side)).toMatchObject({
      id: original.id,
      currentRole: role,
      lifecycleState: 'role_reversed',
    });
    expect(issues[14].observedRange).toMatchObject({
      kind: 'observed',
      startAt: start,
      endAt: observations.at(-1).endAt,
      barCount: observations.length,
      upper: Math.max(...path.map((c) => c[1])),
      lower: Math.min(...path.map((c) => c[2])),
    });
  },
);

it('restores independently from a JSON checkpoint and preserves continuous and batched results', () => {
  const observations = rows(prices);
  const replay = engine(observations, 30);
  const session = createStructureZoneSession();
  for (const row of observations.slice(0, 9)) read(session, replay, row.receivedAt);
  const checkpoint = JSON.stringify(session.checkpoint());
  const resumed = createStructureZoneSession(JSON.parse(checkpoint));
  const perBar = observations.slice(9).map((row) => read(session, replay, row.receivedAt));
  const batched = read(resumed, replay, observations.at(-1).receivedAt);
  const original = seed(perBar.at(-1), 'resistance');
  const restored = seed(batched, 'resistance');
  expect(restored).toMatchObject({
    id: original.id,
    originalAnchor: original.originalAnchor,
    touchCount: original.touchCount,
    rejectionCount: original.rejectionCount,
    retestCount: original.retestCount,
    entityVersion: original.entityVersion,
    strength: original.strength,
    currentRole: original.currentRole,
  });
  expect(batched.zoneEvents).toEqual(perBar.at(-1).zoneEvents);
  expect(batched.observedRange).toEqual(perBar.at(-1).observedRange);
  const once = createStructureZoneSession(JSON.parse(checkpoint));
  for (const [i, row] of observations.slice(9).entries())
    expect(read(once, replay, row.receivedAt)).toEqual(perBar[i]);
});

it('revises at receipt, preserves as-issued anchors and retires zones at an actual gap', () => {
  const observations = rows(prices.slice(0, 9));
  const original = observations[2],
    amendedAt = observations.at(-1).receivedAt + 500;
  const corrected = {
    ...original,
    id: 'revised-pivot',
    high: 106,
    receivedAt: amendedAt,
    revision: 2,
    amendedAt,
  };
  const replay = engine([...observations, corrected], 30);
  const session = createStructureZoneSession();
  const before = observations.map((row) => read(session, replay, row.receivedAt)).at(-1);
  const previous = seed(before, 'resistance');
  const revised = read(session, replay, amendedAt);
  const next = seed(revised, 'resistance');
  expect(next).toMatchObject({
    id: previous.id,
    originalAnchor: previous.originalAnchor,
    center: 106,
    firstObservableAt: amendedAt,
  });
  expect(next.entityVersion).toBeGreaterThan(previous.entityVersion);
  expect(previous.center).toBe(104);
  expect(revised.retiredZones).toContainEqual(
    expect.objectContaining({ id: previous.id, reason: 'history_revised', retiredAt: amendedAt }),
  );
  const gap = read(session, replay, observations.at(-1).endAt + minute + 5000);
  expect(gap).toMatchObject({ zones: [], observedRange: null });
  expect(gap.retiredZones).toContainEqual(
    expect.objectContaining({ id: previous.id, reason: 'history_interrupted' }),
  );
});

it('extends the observed range on an older history page without invalidating or replaying prior tests', () => {
  const data = rows(prices);
  const at = data.at(-1).receivedAt + 100;
  const delayed = data.slice(0, 3).map((bar) => ({ ...bar, receivedAt: at }));
  const replay = engine([...delayed, ...data.slice(3)], 30);
  const session = createStructureZoneSession();
  const previous = data
    .slice(3)
    .map((bar) => read(session, replay, bar.receivedAt))
    .at(-1);
  expect(previous.zones.length).toBeGreaterThan(0);
  expect(previous.observedRange.startAt).toBe(data[3].startAt);
  const expanded = read(session, replay, at);
  expect(expanded.observedRange.startAt).toBe(data[0].startAt);
  expect(expanded.observedRange.availableAt).toBe(at);
  expect(expanded.totalRetiredZones).toBe(previous.totalRetiredZones);
  for (const zone of previous.zones) {
    expect(expanded.zones.find((entry) => entry.id === zone.id)).toMatchObject({
      originalAnchor: zone.originalAnchor,
      touchCount: zone.touchCount,
      rejectionCount: zone.rejectionCount,
      interactions: zone.interactions,
      detectedAt: zone.detectedAt,
    });
  }
});

it('learns plateau consolidation boundaries only after separate rejections at both edges', () => {
  const sequence = Array.from({ length: 16 }, (_, i) => {
    const upper = i % 4 < 2;
    return upper ? [100, 105, 99, 101] : [100, 101, 95, 99];
  });
  const data = rows(sequence);
  const replay = engine(data, 30);
  const session = createStructureZoneSession();
  const issues = data.map((row) => read(session, replay, row.receivedAt));
  expect(issues[10].zones).toEqual([]);
  const resistance = issues[11].zones.find((zone) => zone.side === 'resistance');
  expect(resistance).toMatchObject({
    center: 105,
    touchCount: 0,
    originalAnchor: { basis: 'consolidation_boundary' },
    firstObservableAt: data[11].receivedAt,
  });
  expect(issues[13].zones.find((zone) => zone.id === resistance.id)).toMatchObject({
    touchCount: 1,
  });
});

it('expires an untouched band explicitly after 180 bars without losing its original issue', () => {
  const data = rows([...formation, ...Array.from({ length: 182 }, () => [98, 99, 97, 98])]);
  const replay = engine(data, 210);
  const session = createStructureZoneSession();
  const issued = read(session, replay, data[4].receivedAt);
  const expired = read(session, replay, data.at(-1).receivedAt);
  const zone = seed(issued, 'resistance');
  expect(expired.zones.some((item) => item.id === zone.id)).toBe(false);
  expect(expired.retiredZones).toContainEqual(
    expect.objectContaining({
      id: zone.id,
      lifecycleState: 'expired',
      reason: 'no_recent_interaction',
      originalAnchor: zone.originalAnchor,
    }),
  );
  expect(issued.zones[0].lifecycleState).toBe('active');
});

it('rejects a checkpoint with foreign-source zones, future receipts or out-of-order continuation', () => {
  const data = rows(prices);
  const replay = engine(data);
  const session = createStructureZoneSession();
  for (const bar of data) read(session, replay, bar.receivedAt);
  const checkpoint = session.checkpoint();
  checkpoint.frames[60].states[0].zone.source.sourceId = 'other-source';
  expect(() => createStructureZoneSession(checkpoint)).toThrow(/zone.*checkpoint/i);
  const future = session.checkpoint();
  future.frames[60].fingerprints[0][0] = data.at(-1).receivedAt + 1;
  expect(() => createStructureZoneSession(future)).toThrow(/zone.*checkpoint/i);
  const restored = createStructureZoneSession(session.checkpoint());
  expect(() => read(restored, replay, data[1].receivedAt)).toThrow(/increasing/);
});
