import { buildMarketSnapshot } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { classifyStructureZones } from '../../utils/zoneEvidence.utils.js';
import { ZONE_DETECTION as limits } from '../../zoneDetection.config.js';
import { analyzeMarketStructure } from '../../utils/marketStructure.utils.js';

const start = Date.UTC(2026, 9, 1);
const minute = 60_000;
const provenance = 'synthetic-fixture';
const series = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
// A high at 104 is confirmed on bar 4. Its five true ranges are 4, 4, 6, 4, 4.
const formation = [
  [96, 98, 94, 96],
  [97, 100, 96, 98],
  [99, 104, 98, 101],
  [100, 102, 98, 99],
  [99, 101, 97, 98],
];
const evolution = [
  ...formation,
  [99, 103.5, 98, 101], // Approaches the localized band.
  [101, 104, 100, 101.5], // First rejection.
  [100, 102, 98, 99], // A whole bar away separates tests.
  [99, 106, 98, 101], // A wick clears the band and closes back below.
  [101, 109, 100, 108], // A close breaks resistance.
  [108, 112, 104, 110], // Tests the broken band and holds above it.
  [110, 111, 101, 104], // Closes back inside.
  [104, 108, 101, 104], // Opens inside and visits both sides in unknown order.
];
const reflect = ([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close];

const readLevels = (candles, receipt = (i) => start + (i + 1) * minute) => {
  const observations = candles.map(([open, high, low, close], i) => {
    const startAt = start + i * minute;
    const endAt = startAt + minute;
    return {
      sourceId: series.sourceId,
      kind: 'candle',
      instrument: 'BTC-USD',
      currency: 'USD',
      id: 'minute-' + i,
      recordingId: 'recorder',
      provenance,
      eventAt: endAt,
      startAt,
      endAt,
      receivedAt: receipt(i),
      open,
      high,
      low,
      close,
      volume: 1,
    };
  });
  const decisionAt = Math.max(...observations.map((row) => row.receivedAt));
  const snapshot = buildMarketSnapshot({ observations, provenance, decisionAt });
  return analyzeMarketStructure(snapshot, series).timeframes.find(
    (frame) => frame.intervalSeconds === 60,
  ).levels;
};

describe('Observe support and resistance on a causal market snapshot', () => {
  it.each([
    ['resistance', evolution, 104, 'breakout', 'support'],
    ['support', evolution.map(reflect), 96, 'breakdown', 'resistance'],
  ])(
    'tracks touches, rejections, a break, retest and subsequent defense for %s',
    (side, candles, center, breakType, newRole) => {
      const { zones, zoneEvents } = readLevels(candles);
      const zone = zones.find((item) => item.side === side && item.center === center);
      expect(zone).toMatchObject({
        lower: center - 0.3,
        upper: center + 0.3,
        currentRole: newRole,
        atr: 4.4,
        atrBarCount: 5,
        ageBars: 8,
        atrWindowStartAt: start,
        atrWindowEndAt: start + 5 * minute,
        firstObservableAt: start + 5 * minute,
        rejectionCount: 2,
        retestCount: 1,
        breakCount: 1,
        status: 'active',
      });
      const events = zoneEvents.filter((event) => event.zoneId === zone.id);
      const onBar = (i) => events.filter((event) => event.barStartAt === start + i * minute);
      expect(onBar(5)).toEqual([]);
      expect(onBar(6).map((event) => event.type)).toEqual(['touch', 'rejection']);
      expect(onBar(8).map((event) => event.type)).toEqual([
        'touch',
        'candidate-liquidity-sweep',
        'rejection',
        'repeated-rejection',
      ]);
      expect(
        onBar(8).find((event) => event.type === 'candidate-liquidity-sweep').wickPenetrationAtr,
      ).toBeCloseTo(1.7 / 4.4);
      const broken = onBar(9).find((event) => event.type === breakType);
      expect(broken.closeDistanceAtr).toBeCloseTo(3.7 / 4.4);
      expect(onBar(9).some((event) => event.type === 'retest')).toBe(false);
      const retest = onBar(10).find((event) => event.type === 'retest');
      expect(retest.breakId).toBe(broken.id);
      expect(retest.retestDepthAtr).toBeCloseTo(0.3 / 4.4);
      expect(onBar(11)).toContainEqual(
        expect.objectContaining({
          type: 'candidate-liquidity-sweep',
          side: newRole,
          closedInside: true,
        }),
      );
      expect(onBar(12)).toContainEqual(
        expect.objectContaining({ type: 'ambiguous-order', intrabarOrder: 'unknown' }),
      );
      const byPrefix = readLevels(candles.slice(0, 10));
      expect(events.filter((event) => event.observedAt <= start + 10 * minute)).toEqual(
        byPrefix.zoneEvents.filter((event) => event.zoneId === zone.id),
      );
    },
  );

  it('refits the same zone around two nearby confirmed pivots', () => {
    const prefix = readLevels(formation);
    const later = readLevels([
      ...formation,
      [98, 100, 97, 99],
      [99, 103.6, 98, 100],
      [100, 101, 98, 99],
      [99, 100, 97, 98],
    ]);
    const seed = prefix.zones[0];
    const reinforced = later.zones.find((zone) => zone.id === seed.id);
    expect(reinforced).toMatchObject({
      lower: 103.3,
      center: 103.8,
      upper: seed.upper,
      atr: seed.atr,
      firstObservableAt: seed.firstObservableAt,
    });
    expect(seed.pivotIds).toHaveLength(1);
    expect(reinforced.pivotIds).toHaveLength(2);
    expect(readLevels(formation.slice(0, -1)).zones).toEqual([]);
  });

  it.each([88, 99, 109])(
    'preserves unknown order across bands even when closing at %s',
    (close) => {
      const twoSided = formation.map((candle, i) => (i === 2 ? [99, 104, 91, 101] : candle));
      const { zoneEvents, zones } = readLevels([...twoSided, [98, 109, 88, close]]);
      expect(zones).toHaveLength(2);
      const ambiguous = zoneEvents.filter((event) => event.type === 'ambiguous-order');
      expect(ambiguous).toHaveLength(2);
      for (const event of ambiguous) {
        expect(event.intrabarOrder).toBe('unknown');
        expect(event.relatedZoneIds).toEqual(
          zones.filter((zone) => zone.id !== event.zoneId).map((zone) => zone.id),
        );
      }
    },
  );

  it('dates the frozen band by the late range input outside the five pivot bars', () => {
    const prices = [99, 100, 101, 102, 104, 102, 101, 108, 107];
    const candles = prices.map((price) => [price, price + 0.1, price - 0.1, price]);
    const lateReceipt = start + 8.5 * minute;
    const { zones, zoneEvents } = readLevels(candles, (index) =>
      index === 0 ? lateReceipt : start + (index + 1) * minute,
    );
    const band = zones.find((zone) => zone.side === 'resistance' && zone.center === 104.1);
    expect(band.firstObservableAt).toBe(lateReceipt);
    expect(
      zoneEvents.filter((event) => event.zoneId === band.id && event.type === 'breakout'),
    ).toEqual([]);
  });

  it('retains the closing break when its ATR-normalized distance exceeds numeric range', () => {
    const prices = [100, 100.01, 100.03, 100.02, 100.01, 1e308];
    const { zoneEvents } = readLevels(
      prices.map((price) => [price, price + 0.001, price - 0.001, price]),
    );
    expect(zoneEvents.find((event) => event.type === 'breakout')).toMatchObject({
      close: 1e308,
      closeDistanceAtr: null,
      wickPenetrationAtr: 0,
      scaleReason: 'unrepresentable_atr_distance',
    });
  });

  it('keeps close-only evidence for a midbar confirmation and rejects same-receipt backfilled interactions', () => {
    const candles = [...formation, [98, 111, 96, 108]];
    const { zoneEvents } = readLevels(
      candles,
      (i) => start + (i + 1) * minute + (i === 4 ? 400 : 0),
    );
    expect(zoneEvents).toEqual([
      expect.objectContaining({ type: 'breakout', wickPenetrationAtr: null }),
    ]);
    expect(readLevels(candles, () => start + candles.length * minute + 1).zoneEvents).toEqual([]);
  });

  it('scales bands with quote prices and keeps evidence invariant to that change of units', () => {
    const original = readLevels(evolution);
    const scaled = readLevels(evolution.map((candle) => candle.map((price) => price * 8)));
    expect(scaled.zones[0].lower).toBe(original.zones[0].lower * 8);
    expect(scaled.zones[0].upper).toBe(original.zones[0].upper * 8);
    expect(scaled.zoneEvents.map(({ type, closeDistanceAtr }) => [type, closeDistanceAtr])).toEqual(
      original.zoneEvents.map(({ type, closeDistanceAtr }) => [type, closeDistanceAtr]),
    );
  });
});

const quietRange = [
  [100, 101, 99, 100],
  [100, 101, 99, 100],
  [100, 102, 99.5, 101],
  [101, 101.3, 99.8, 100],
  [100, 101, 99, 100],
  [100, 100.8, 98, 99],
  [99, 100.7, 98.8, 100],
  [100, 101.2, 99.2, 101],
];

it.each([1, 0.01, 1.5])('localizes both edges after a volatility shock at scale %s', (factor) => {
  const shock = Array.from({ length: 8 }, () => [100, 150, 50, 100]);
  const candles = [...shock, ...quietRange, ...quietRange, ...quietRange, ...quietRange].map(
    (bar) => bar.map((price) => 100 + (price - 100) * factor),
  );
  // At the first 102 swing confirmation (index 12), the former +/- 0.25 ATR
  // geometry included both 98 and 102. The mirrored low had the same problem.
  const oldAtr = candles.slice(0, 13).reduce((sum, [, high, low]) => sum + high - low, 0) / 13;
  const upperPivot = candles[10][1];
  const lowerPivot = candles[13][2];
  expect(upperPivot - oldAtr / 4).toBeLessThan(lowerPivot);
  const { zones } = readLevels(candles);
  const support = zones.find(
    (zone) => zone.classification === 'support' && Math.abs(zone.center - lowerPivot) < 1e-8,
  );
  const resistance = zones.find(
    (zone) => zone.classification === 'resistance' && Math.abs(zone.center - upperPivot) < 1e-8,
  );
  for (const zone of [support, resistance]) {
    expect(zone.confirmationStatus).toBe('confirmed');
    expect(zone.upper - zone.lower).toBeLessThanOrEqual(zone.atr * limits.maximumWidthAtr + 1e-9);
    expect(zone.upper - zone.lower).toBeLessThanOrEqual(
      (upperPivot - lowerPivot) * limits.maximumRangeFraction + 1e-9,
    );
    expect(zone.pivotPoints.every(({ price }) => price >= zone.lower && price <= zone.upper)).toBe(
      true,
    );
  }
  expect(support.upper).toBeLessThan(resistance.lower);
});

it.each([
  [0, true],
  [0.5, false],
])('publishes the shared prices of opposing reactions (low offset %s)', (delta, contained) => {
  // The page arrives together. Two different sets of swing wings reject the same
  // prices, with no sustained pair of closes beyond the old resistance.
  const path = [
    ...formation,
    [106, 111, 104.7, 109],
    [104.8, 106, 104.7, 104.8],
    [107, 110, 104 + delta, 108],
    [104.8, 105, 104.7, 104.8],
    [105, 113, 104.7, 110],
  ];
  const receipt = start + (path.length + 1) * minute;
  const { zones, zoneEvents } = readLevels(path, () => receipt);
  const contested = zones.find((zone) => zone.classification === 'contested');
  expect(contested).toMatchObject({
    currentRole: null,
    lifecycleState: 'contested',
    firstObservableAt: receipt,
  });
  const [a, b] = contested.memberBounds;
  expect(
    (a.lower >= b.lower && a.upper <= b.upper) || (b.lower >= a.lower && b.upper <= a.upper),
  ).toBe(contained);
  expect(contested.lower).toBe(Math.max(a.lower, b.lower));
  expect(contested.upper).toBe(Math.min(a.upper, b.upper));
  expect(zones.some((zone) => contested.memberZoneIds.includes(zone.id))).toBe(false);
  expect(contested.pivotPoints.map(({ price }) => price).sort()).toEqual([104, 104 + delta]);
  expect(zoneEvents).toEqual([]);
});

it('uses the dominant observed reactions when a provisional opposing pivot overlaps', () => {
  const defended = readLevels([
    ...formation,
    [99, 104, 98, 99],
    [99, 101, 98, 99],
    [99, 104, 98, 99],
    [99, 101, 98, 99],
    [99, 104, 98, 99],
    [99, 101, 98, 99],
  ]).zones.find((zone) => zone.center === 104);
  const opposite = readLevels(
    formation.map(([open, high, low, close]) => [208 - open, 208 - low, 208 - high, 208 - close]),
  ).zones[0];
  const end = start + 11 * minute;
  const resolved = classifyStructureZones([{ zone: defended }, { zone: opposite }], end);
  expect(defended.strength.score - opposite.strength.score).toBeGreaterThanOrEqual(
    limits.dominancePoints,
  );
  expect(resolved.map((zone) => zone.id)).toEqual([defended.id]);
});

it('publishes one neutral intersection when nearby levels acquire opposing live roles', () => {
  const candles = [
    [102.4, 103.8, 102.4, 103.5],
    [105.7, 107.1, 105.4, 106.9],
    [104.9, 106.2, 104.7, 105.9],
    [108.1, 108.9, 107.7, 108.6],
    [107.2, 107.4, 106.5, 106.9],
    [105.8, 106.1, 105, 105],
    [106.6, 108, 106.4, 107.7],
    [105.7, 107.1, 105.3, 107],
    [106.4, 106.8, 105.5, 105.5],
    [106.7, 107.9, 106.4, 107.5],
    [105.2, 105.3, 105.2, 105.2],
    [106, 106.2, 105.8, 105.8],
    [108.2, 108.6, 106.8, 107.1],
    [104.5, 105.9, 104.5, 105.9],
    [106.8, 108.5, 106.7, 108.1],
    [110.5, 111.2, 110.5, 111.2],
    [110.3, 110.5, 109, 109.2],
    [108.1, 108.8, 108.1, 108.8],
  ];
  const before = readLevels(candles.slice(0, -1));
  expect(before.zones.some((zone) => zone.classification === 'contested')).toBe(false);
  const { zones } = readLevels(candles);
  const contested = zones.find((zone) => zone.classification === 'contested');
  expect(contested).toMatchObject({
    currentRole: null,
    firstObservableAt: start + candles.length * minute,
  });
  expect(contested.memberBounds.map(({ role }) => role).sort()).toEqual(['resistance', 'support']);
  expect(zones.some((zone) => contested.memberZoneIds.includes(zone.id))).toBe(false);
});

it('confirms an independent reaction once when consecutive candles and a delayed pivot describe it', () => {
  const path = [
    ...formation,
    [99, 103.9, 98, 99],
    [99, 104.1, 98, 99],
    [99, 103.9, 98, 99],
    [99, 101, 98, 99],
  ];
  const seed = readLevels(formation).zones[0];
  expect(seed).toMatchObject({
    confirmationStatus: 'provisional',
    strength: { independentTouches: 1 },
  });
  const zone = readLevels(path).zones.find((item) => item.id === seed.id);
  expect(zone).toMatchObject({
    confirmationStatus: 'confirmed',
    touchCount: 1,
    strength: { independentTouches: 2 },
  });
  expect(zone.pivotIds).toHaveLength(2);
  expect(zone.strength.score).toBeGreaterThan(seed.strength.score);
  expect(seed.pivotIds).toHaveLength(1);
});

it.each([
  ['resistance', formation],
  ['support', formation.map(reflect)],
])('invalidates repeatedly violated %s and does not count a wick as a break', (side, base) => {
  const adapt = (bar) => (side === 'support' ? reflect(bar) : bar);
  const wick = adapt([99, 107, 98, 99]);
  const breached = adapt([101, 109, 100, 108]);
  const reclaimed = adapt([107, 108, 100, 102]);
  const intact = readLevels([...base, wick]).zones.find((zone) => zone.side === side);
  expect(intact).toMatchObject({ classification: side, breakCount: 0 });
  const falseBreak = readLevels([...base, wick, breached, reclaimed]).zones.find(
    (zone) => zone.id === intact.id,
  );
  expect(falseBreak).toMatchObject({
    classification: side,
    lifecycleState: 'reclaimed',
    breakCount: 1,
    reversalCount: 0,
  });
  const invalid = readLevels([
    ...base,
    wick,
    breached,
    reclaimed,
    breached,
    reclaimed,
    breached,
  ]).zones.find((zone) => zone.id === intact.id);
  expect(invalid).toMatchObject({
    classification: 'invalidated',
    currentRole: null,
    breakCount: 3,
  });
  expect(invalid.strength.score).toBeLessThan(intact.strength.score);
});

it.each([false, true])(
  'reinforces the new role with a later pivot after acceptance (mirrored %s)',
  (mirror) => {
    const path = [
      ...formation,
      [101, 109, 100, 108],
      [108, 111, 106, 110],
      [109, 110, 106, 108],
      [105, 109, 104.1, 108],
      [108, 111, 106, 110],
      [110, 112, 108, 111],
    ];
    const { zones, zoneEvents } = readLevels(mirror ? path.map(reflect) : path);
    const founding = zones.find((zone) => zone.originalAnchor.time === start + 2 * minute);
    expect(founding).toMatchObject({
      currentRole: mirror ? 'resistance' : 'support',
      lifecycleState: 'role_reversed',
      confirmationStatus: 'confirmed',
      reversalCount: 1,
      retestCount: 1,
    });
    expect(founding.pivotIds).toHaveLength(2);
    const accepted = zoneEvents.find(
      (event) => event.zoneId === founding.id && event.type === 'acceptance',
    );
    const retest = zoneEvents.find(
      (event) => event.zoneId === founding.id && event.type === 'retest',
    );
    expect(retest.observedAt).toBeGreaterThan(accepted.observedAt);
    expect(retest.breakId).toBe(accepted.breakId);
    expect(
      zoneEvents.filter((event) => event.zoneId === founding.id && event.type === 'acceptance'),
    ).toHaveLength(1);
    expect(
      zones.filter(
        (zone) =>
          zone.currentRole === founding.currentRole &&
          zone.lower <= founding.upper &&
          zone.upper >= founding.lower,
      ),
    ).toHaveLength(1);
  },
);

it('withdraws a historical level already breached before the first live cutoff', () => {
  const path = [...formation, [108, 112, 107, 110], [109, 112, 108, 110], [110, 114, 109, 111]];
  const batched = readLevels(path, () => start + (path.length + 1) * minute);
  expect(batched.zones.find((zone) => zone.center === 104)).toMatchObject({
    classification: 'invalidated',
    currentRole: null,
    breakCount: 0,
  });
  expect(batched.zoneEvents).toEqual([]);
  const sequential = readLevels(path);
  expect(sequential.zones.find((zone) => zone.center === 104)).toMatchObject({
    currentRole: 'support',
    reversalCount: 1,
    breakCount: 1,
  });
});

it('rejects a tiny swing inside wick noise and waits for both confirming bars', () => {
  const path = [
    [98, 104, 94, 100],
    [100, 105, 94, 100],
    [100, 105.01, 94, 104.99],
    [105, 105, 94, 104.98],
    [105, 104.99, 94, 104.97],
  ];
  path[4][0] = 104.97;
  expect(readLevels(path).zones).toEqual([]);
  expect(readLevels(formation.slice(0, 4)).zones).toEqual([]);
  expect(readLevels(formation).zones).toHaveLength(1);
});
