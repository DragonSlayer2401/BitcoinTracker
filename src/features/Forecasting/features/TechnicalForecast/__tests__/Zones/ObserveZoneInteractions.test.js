import { buildMarketSnapshot } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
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
  [99, 103.5, 98, 101], // First rejection.
  [101, 104, 100, 101.5], // Continued contact.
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
    ['resistance', evolution, 104, 'breakout', 'failed-breakout'],
    ['support', evolution.map(reflect), 96, 'breakdown', 'failed-breakdown'],
  ])(
    'tracks touches, rejections, a break, retest and failure for %s',
    (side, candles, center, breakType, failureType) => {
      const { zones, zoneEvents } = readLevels(candles);
      const zone = zones.find((item) => item.side === side && item.center === center);
      expect(zone).toMatchObject({
        lower: center - 1.1,
        upper: center + 1.1,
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
      expect(onBar(5).map((event) => event.type)).toEqual(['touch', 'rejection']);
      expect(onBar(6)).toEqual([]);
      expect(onBar(8).map((event) => event.type)).toEqual([
        'touch',
        'candidate-liquidity-sweep',
        'rejection',
        'repeated-rejection',
        'ambiguous-order',
      ]);
      expect(
        onBar(8).find((event) => event.type === 'candidate-liquidity-sweep').wickPenetrationAtr,
      ).toBeCloseTo(0.9 / 4.4);
      const broken = onBar(9).find((event) => event.type === breakType);
      expect(broken.closeDistanceAtr).toBeCloseTo(2.9 / 4.4);
      expect(onBar(9).some((event) => event.type === 'retest')).toBe(false);
      const retest = onBar(10).find((event) => event.type === 'retest');
      expect(retest.breakId).toBe(broken.id);
      expect(retest.retestDepthAtr).toBeCloseTo(1.1 / 4.4);
      expect(onBar(11)).toContainEqual(
        expect.objectContaining({ type: failureType, breakId: broken.id, closedInside: true }),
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

  it('reinforces the original band with another confirmed pivot inside its frozen bounds', () => {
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
      lower: seed.lower,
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
