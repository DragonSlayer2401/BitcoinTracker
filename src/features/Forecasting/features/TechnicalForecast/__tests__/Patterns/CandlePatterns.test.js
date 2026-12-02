import { buildMarketSnapshot } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { prepareStructureFrames } from '../../utils/marketStructure.utils';
import { detectCandlePatterns } from '../../utils/patternDetectors/candlePatterns.utils';

const start = Date.UTC(2026, 8, 15, 1);
const minute = 60_000;
const series = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
const provenance = 'synthetic-fixture';
const falling = [
  [112, 113, 111, 112],
  [112, 113, 107, 108],
  [108, 109, 103, 104],
  [104, 105, 99, 100],
];
const mirror = (rows) =>
  rows.map(([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close]);
const flat = Array.from({ length: 4 }, () => [100, 101, 99, 100]);
const hammer = [98, 101, 91, 100];
const invertedHammer = [94, 103, 93, 96];
const engulfing = [
  [102, 103, 96, 97],
  [97, 104, 96, 103],
];
const star = [
  [101, 102, 92, 93],
  [93, 95, 91, 94],
  [94, 102, 93, 99],
];
const inside = [
  [101, 110, 90, 99],
  [99, 106, 95, 102],
];
const rejection = [
  [100, 101, 99, 100],
  [100, 101, 99, 100],
  [100, 101, 94, 99],
  [99, 102, 98, 101],
  [101, 104, 99, 103],
  [103, 105, 101, 104],
  [104, 108, 102, 105],
  [105, 106, 102, 103],
  [103, 104, 101, 102],
  [102, 104, 100, 101],
  [101, 111, 88, 106],
];

const getObservations = (rows) =>
  rows.map(([open, high, low, close], index) => {
    const startAt = start + index * minute;
    const endAt = startAt + minute;
    return {
      kind: 'candle',
      sourceId: series.sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      id: 'minute-' + index,
      recordingId: 'fixture',
      provenance,
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt + 200,
      open,
      high,
      low,
      close,
      volume: 1,
    };
  });

const getFrame = (
  observations,
  decisionAt = observations.at(-1).receivedAt,
  selection = series,
) => {
  const snapshot = buildMarketSnapshot({
    observations,
    decisionAt,
    provenance,
    lookbackMs: 20 * minute,
  });
  return prepareStructureFrames(snapshot, selection).frames.find(
    ({ frame }) => frame.intervalSeconds === 60,
  );
};
const detect = (rows) => detectCandlePatterns(getFrame(getObservations(rows)));
const types = (rows) => detect(rows).map((pattern) => pattern.type);

describe('Recognize contextual candlesticks from completed market bars', () => {
  it.each([
    ['hammer', 'shooting-star', [hammer]],
    ['inverted-hammer', 'hanging-man', [invertedHammer]],
    ['bullish-engulfing', 'bearish-engulfing', engulfing],
    ['morning-star', 'evening-star', star],
  ])(
    'recognizes %s and its reflected %s with the same measured objective',
    (type, oppositeType, footprint) => {
      const rows = [...falling, ...footprint];
      const bullish = detect(rows).find((pattern) => pattern.type === type);
      const bearish = detect(mirror(rows)).find((pattern) => pattern.type === oppositeType);
      const upper = Math.max(...footprint.map((row) => row[1]));
      const lower = Math.min(...footprint.map((row) => row[2]));
      for (const pattern of [bullish, bearish]) {
        expect(pattern).toMatchObject({
          category: 'candlestick',
          stage: 'formed',
          geometry: { barCount: footprint.length },
          objectiveDistance: upper - lower,
          expiryBars: 3,
          anchorAt: start + falling.length * minute,
        });
        expect(Object.values(pattern.geometry).every(Number.isFinite)).toBe(true);
        expect(pattern.geometryQuality).toBeGreaterThanOrEqual(0);
        expect(pattern.geometryQuality).toBeLessThanOrEqual(1);
      }
      expect(bullish).toMatchObject({
        bias: 'bullish',
        levels: { upper, lower },
        supportingEvidence: expect.arrayContaining(['prior-bearish-leg']),
      });
      expect(bearish).toMatchObject({
        bias: 'bearish',
        levels: { upper: 200 - lower, lower: 200 - upper },
        supportingEvidence: expect.arrayContaining(['prior-bullish-leg']),
      });
      expect(bearish.geometryQuality).toBeCloseTo(bullish.geometryQuality, 12);
      expect(bearish.geometry.priorEfficiency).toBeCloseTo(-bullish.geometry.priorEfficiency, 12);
    },
  );

  it('preserves a neutral doji, strict inside or outside geometry and the observed overlap', () => {
    const doji = detect([...flat, [99, 105, 95, 100]]).find(({ type }) => type === 'doji');
    expect(doji).toMatchObject({
      bias: 'neutral',
      geometry: {
        bodyFraction: 0.1,
        upperWickFraction: 0.5,
        lowerWickFraction: 0.4,
        closeLocation: 0.5,
        rangeOverlapFraction: 0.2,
      },
    });
    for (const [type, rows] of [
      ['inside-bar', inside],
      ['outside-bar', [...inside].reverse()],
    ]) {
      for (const path of [rows, mirror(rows)]) {
        const pattern = detect([...flat, ...path]).find((item) => item.type === type);
        expect(pattern).toMatchObject({
          bias: 'neutral',
          stage: 'formed',
          objectiveDistance: 20,
          geometry: { rangeOverlapFraction: 11 / 20 },
        });
      }
    }
  });

  it('names a long wick by the prior leg and leaves reversal geometry unassigned without that leg', () => {
    expect(types([...mirror(falling), hammer])).toContain('hanging-man');
    expect(types([...mirror(falling), invertedHammer])).toContain('shooting-star');
    expect(types([...flat, hammer])).not.toContain('hammer');
    expect(types([...flat, ...engulfing])).not.toContain('bullish-engulfing');
    expect(types([...flat, ...star])).not.toContain('morning-star');
    expect(
      types([...flat, ...falling.slice(0, 2), [108, 115, 99, 114], falling.at(-1), hammer]),
    ).not.toContain('hammer');
  });

  it.each([
    ['hammer', [[97, 101, 91, 99]]],
    ['inverted-hammer', [[95, 103, 93, 97]]],
    ['bullish-engulfing', [engulfing[0], [97, 103, 96, 102]]],
    ['bullish-engulfing', [engulfing[0], [98, 105, 96, 103]]],
    ['morning-star', [star[0], star[1], [94, 97, 93, 96.9]]],
    ['morning-star', [star[0], [98, 101, 96, 99], star[2]]],
    ['doji', [[99, 105, 95, 100.1]]],
    ['inside-bar', [inside[0], [99, 110, 95, 102]]],
    ['outside-bar', [inside[1], [101, 110, 95, 99]]],
  ])('rejects the %s near miss', (type, footprint) => {
    expect(types([...falling, ...footprint])).not.toContain(type);
  });

  it('observes the star stall at its own receipt before the third bar completes or misses recovery', () => {
    const rows = [...falling, ...star];
    const observations = getObservations(rows);
    const cutoff = observations.at(-2).receivedAt;
    const detectPrefix = (archive) => detectCandlePatterns(getFrame(archive, cutoff));
    const developing = detectPrefix(observations).find(({ type }) => type === 'morning-star');
    expect(developing).toMatchObject({
      stage: 'developing',
      anchorAt: start + 4 * minute,
      geometry: { barCount: 2 },
      levels: { upper: 102, lower: 91 },
    });
    const missed = getObservations([...rows.slice(0, -1), [94, 97, 93, 96]]);
    expect(detectPrefix(missed)).toEqual(detectPrefix(observations));
    expect(detectCandlePatterns(getFrame(missed)).map(({ type }) => type)).not.toContain(
      'morning-star',
    );
    expect(detect(rows)).toContainEqual(
      expect.objectContaining({
        type: 'morning-star',
        stage: 'formed',
        anchorAt: developing.anchorAt,
      }),
    );
  });

  it.each([
    ['bullish-rejection-candle', 'support', rejection],
    ['bearish-rejection-candle', 'resistance', mirror(rejection)],
  ])(
    'keeps the zone, contradictory rejection and ambiguous OHLC order for %s',
    (type, side, rows) => {
      const prepared = getFrame(getObservations(rows));
      const pattern = detectCandlePatterns(prepared).find((item) => item.type === type);
      const events = prepared.frame.levels.zoneEvents.filter(
        (event) => event.barEndAt === prepared.frame.endAt,
      );
      const rejected = events.find((event) => event.side === side && event.type === 'rejection');
      const opposite = events.find((event) => event.side !== side && event.type === 'rejection');
      const ambiguous = events.find((event) => event.type === 'ambiguous-order');
      expect(pattern).toMatchObject({
        stage: 'formed',
        zoneIds: expect.arrayContaining([rejected.zoneId, opposite.zoneId]),
        pivotIds: expect.arrayContaining([rejected.seedPivotId]),
        supportingEvidence: expect.arrayContaining([rejected.id]),
        conflictingEvidence: expect.arrayContaining([opposite.id, ambiguous.id]),
      });
      expect(pattern.geometry.nearestSupportDistanceUsd).toEqual(expect.any(Number));
      expect(pattern.geometry.nearestResistanceDistanceUsd).toEqual(expect.any(Number));
    },
  );

  it('requires a known zone for a rejection and retains a short-wick zone rejection only as structural evidence', () => {
    expect(types([...flat, rejection.at(-1)])).not.toContain('bullish-rejection-candle');
    const shortWick = [...rejection.slice(0, -1), [98, 115, 90, 108]];
    const prepared = getFrame(getObservations(shortWick));
    expect(prepared.frame.levels.zoneEvents).toContainEqual(
      expect.objectContaining({
        side: 'support',
        type: 'rejection',
        barEndAt: prepared.frame.endAt,
      }),
    );
    expect(detectCandlePatterns(prepared).map(({ type }) => type)).not.toContain(
      'bullish-rejection-candle',
    );
    const observations = getObservations(rejection);
    const receivedAt = observations.at(-1).receivedAt;
    const batched = getFrame(observations.map((bar) => ({ ...bar, receivedAt })));
    expect(detectCandlePatterns(batched).map(({ type }) => type)).not.toContain(
      'bullish-rejection-candle',
    );
  });

  it('excludes zero-range footprints, insufficient surrounding bars, gaps and a different source', () => {
    expect(detect([...falling, [100, 100, 100, 100]])).toEqual([]);
    expect(detect([...falling.slice(1), hammer])).toEqual([]);
    const observations = getObservations([...falling, hammer]);
    const gap = observations.filter((bar) => bar.startAt !== start + 2 * minute);
    expect(getFrame(gap).bars).toHaveLength(2);
    expect(detectCandlePatterns(getFrame(gap))).toEqual([]);
    const indexFrame = getFrame(observations, observations.at(-1).receivedAt, {
      sourceId: 'cf-brti',
      construction: 'index-seconds',
    });
    expect(detectCandlePatterns(indexFrame)).toEqual([]);
    expect(detectCandlePatterns(getFrame(observations, observations.at(-1).endAt - 1))).toEqual([]);
  });

  it('requires representable positive scenario objectives beyond each applicable edge', () => {
    const boundary = 2 ** 50;
    const tinyWidth = boundary - (boundary - 0.125);
    expect(boundary + tinyWidth).toBe(boundary);
    for (const row of [
      [1.3e308, Number.MAX_VALUE, 9e307, 1.3e308],
      [1, 4, 0.1, 1],
      [boundary, boundary, boundary - tinyWidth, boundary],
    ]) {
      const prepared = getFrame(getObservations([...flat, row]));
      expect(prepared.bars).toHaveLength(5);
      expect(detectCandlePatterns(prepared)).toEqual([]);
    }
    const [large] = detect([...flat, [1.3e308, 1.4e308, 1.2e308, 1.3e308]]);
    expect(large.type).toBe('doji');
    expect(Object.values(large.geometry).every(Number.isFinite)).toBe(true);
    expect(large.levels.upper + large.objectiveDistance).toBeGreaterThan(large.levels.upper);
    expect(Number.isFinite(large.levels.upper + large.objectiveDistance)).toBe(true);
    expect(large.levels.lower - large.objectiveDistance).toBeGreaterThan(0);
  });
});
