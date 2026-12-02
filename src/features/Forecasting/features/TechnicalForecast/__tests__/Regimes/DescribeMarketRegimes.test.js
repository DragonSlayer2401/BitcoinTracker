import { createMarketReplay } from '../../../../../MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { analyzeMarketStructure } from '../../utils/marketStructure.utils.js';

const start = Date.UTC(2026, 0, 1, 12);
const provenance = 'synthetic-fixture';
const coinbase = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };

const minuteRows = (closes, radii = closes.map(() => 0.125)) =>
  closes.map((close, index) => {
    const startAt = start + index * 60000;
    const endAt = startAt + 60000;
    return {
      kind: 'candle',
      sourceId: coinbase.sourceId,
      recordingId: 'test-minute-batch',
      instrument: 'BTC-USD',
      currency: 'USD',
      provenance,
      id: 'minute-' + index,
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt,
      receiptKind: 'batch',
      open: close,
      high: close + radii[index],
      low: close - radii[index],
      close,
      volume: 1,
    };
  });
const analyzeMinuteRows = (observations, decisionAt = observations.at(-1).endAt) =>
  analyzeMarketStructure(
    createMarketReplay({ observations, provenance }).asOf(decisionAt),
    coinbase,
  );

const analyzeMinutes = (closes, radii) =>
  analyzeMinuteRows(minuteRows(closes, radii)).timeframes.find(
    (frame) => frame.intervalSeconds === 60,
  );

describe('Describe concurrent chart regimes at the market clock', () => {
  it.each([
    [1, 'bullish'],
    [-1, 'bearish'],
  ])('distinguishes strong and weak trends on mirrored paths (%s)', (sign, direction) => {
    const prices = (offsets) => offsets.map((offset) => 100 + offset * sign);
    const strong = analyzeMinutes(prices([0, 1, 2, 3, 4, 5, 6])).regime;
    const weak = analyzeMinutes(prices([0, 2, 1, 3, 2, 4, 4])).regime;
    expect(strong.descriptors).toContain('strong-' + direction);
    expect(strong.measurements.efficiency).toBe(sign);
    expect(weak.descriptors).toContain('weak-' + direction);
    expect(weak.measurements.efficiency).toBe(sign * 0.5);
    expect(weak.evidence).toContainEqual(
      expect.objectContaining({ kind: 'close-path', direction }),
    );
  });

  it('measures compression and expansion over separate true-range windows even with equal closes', () => {
    const flat = Array(7).fill(100);
    const compressed = analyzeMinutes(flat, [0, 3, 3, 3, 2, 2, 2]).regime;
    expect(compressed).toMatchObject({
      direction: 'neutral',
      descriptors: expect.arrayContaining(['compression', 'consolidation']),
      measurements: { rangeRatio: 2 / 3 },
    });
    const expanded = analyzeMinutes(flat, [0, 2, 2, 2, 3, 3, 3]).regime;
    expect(expanded.measurements.rangeRatio).toBe(1.5);
    expect(expanded.descriptors).toContain('expansion');
    const fromFlat = analyzeMinutes(flat, [0, 0, 0, 0, 1, 1, 1]).regime;
    expect(fromFlat.measurements.rangeRatio).toBeNull();
    expect(fromFlat.descriptors).toContain('expansion');
    expect(analyzeMinutes(flat, Array(7).fill(0)).regime.descriptors).toEqual(['consolidation']);
    expect(analyzeMinutes(flat.slice(1)).regime).toMatchObject({
      direction: 'uncertain',
      reason: 'insufficient_regime_history',
      measurements: null,
    });
  });

  it('distinguishes repeated range oscillation from a single V-shaped reversal', () => {
    const range = analyzeMinutes([100, 104, 100, 104, 100, 104, 100]).regime;
    expect(range.descriptors).toContain('consolidation');
    expect(range.measurements.directionChanges).toBe(5);
    const reversal = analyzeMinutes([100, 102, 104, 106, 104, 102, 100]).regime;
    expect(reversal.descriptors).toContain('possible-reversal');
    expect(reversal.descriptors).not.toContain('consolidation');
  });

  it('preserves the seven-bar evidence time when an older bar arrives late', () => {
    const rows = minuteRows([100, 101, 102, 103, 104, 105, 106, 107]);
    const lastCloseAt = rows.at(-1).endAt;
    const decisionAt = lastCloseAt + 2000;
    rows[0].receivedAt = decisionAt;
    const regime = analyzeMinuteRows(rows, decisionAt).timeframes.find(
      (frame) => frame.intervalSeconds === 60,
    ).regime;
    expect(regime.availableAt).toBe(decisionAt);
    expect(regime.evidence[0]).toMatchObject({ kind: 'close-path', observedAt: lastCloseAt });
  });

  it('reports an unrepresentable travel distance explicitly', () => {
    const extremes = [1, 1e308, 1, 1e308, 1, 1e308, 1];
    expect(analyzeMinutes(extremes, Array(7).fill(0)).regime).toMatchObject({
      direction: 'uncertain',
      reason: 'unrepresentable_regime_scale',
      measurements: null,
    });
  });

  it.each([1, -1])(
    'distinguishes a slowing leg from an opposing reversal candidate (%s)',
    (sign) => {
      const prices = (offsets) => offsets.map((offset) => 100 + offset * sign);
      const slowing = analyzeMinutes(prices([0, 2, 4, 6, 7, 8, 9])).regime;
      expect(slowing.descriptors).toContain('exhaustion');
      expect(slowing.descriptors).not.toContain('possible-reversal');
      const reversing = analyzeMinutes(prices([0, 2, 4, 6, 5, 4, 3])).regime;
      expect(reversing.descriptors).toEqual(
        expect.arrayContaining(['exhaustion', 'possible-reversal']),
      );
      expect(reversing.measurements).toMatchObject({
        prior: { move: 6 * sign },
        recent: { move: -3 * sign },
      });
    },
  );

  it.each([
    [1, 'breakout', 'breakdown'],
    [-1, 'breakdown', 'breakout'],
  ])(
    'traces a closing break and a later conflicting change of character (%s)',
    (sign, first, second) => {
      const prices = [0, 1, 5, 2, 0, 1, 7, 6, 5, 4, -1].map((offset) => 100 + sign * offset);
      const broken = analyzeMinutes(prices.slice(0, 7));
      expect(broken.regime.descriptors).toContain(first);
      expect(broken.regime.evidence).toContainEqual(
        expect.objectContaining({
          kind: first,
          type: 'break-of-structure',
          eventId: broken.swings.breaks.at(-1).id,
          pivotId: broken.swings.breaks.at(-1).pivotId,
        }),
      );
      const reversed = analyzeMinutes(prices);
      expect(reversed.regime).toMatchObject({
        direction: 'uncertain',
        reason: 'conflicting_evidence',
        descriptors: expect.arrayContaining([second, 'possible-reversal', 'conflicting']),
      });
      expect(reversed.regime.evidence).toContainEqual(
        expect.objectContaining({
          kind: second,
          type: 'change-of-character',
          eventId: reversed.swings.breaks.at(-1).id,
        }),
      );
      expect(reversed.regime.evidence).toContainEqual(
        expect.objectContaining({
          kind: 'confirmed-pivot-comparison',
          pivotIds: expect.arrayContaining([expect.any(String)]),
        }),
      );
      const zoneBreak = reversed.levels.zoneEvents.find(
        (event) => event.type === second && event.barEndAt === reversed.endAt,
      );
      expect(reversed.regime.evidence).toContainEqual(
        expect.objectContaining({
          kind: second,
          zoneId: zoneBreak.zoneId,
          eventId: zoneBreak.id,
        }),
      );
    },
  );
});

describe('Compare completed market intervals at one cutoff', () => {
  const observations = Array.from({ length: 120 }, (_, index) => {
    const second = index + 1;
    const at = start + second * 1000;
    return {
      sourceId: 'cf-brti',
      kind: 'reference',
      instrument: 'BRTI',
      currency: 'USD',
      recordingId: 'test-index',
      provenance,
      id: 'index-' + second,
      eventAt: at,
      receivedAt: at,
      price: second <= 90 ? 1000 - 2 * second : 820 + (second - 90) / 2,
    };
  });

  it('retains a bullish bounce as a possible retracement inside its bearish parent', () => {
    const replay = createMarketReplay({ observations, provenance });
    const analysis = analyzeMarketStructure(replay.asOf(start + 120000));
    expect(analysis.context).toMatchObject([
      {
        sourceId: 'cf-brti',
        construction: 'index-seconds',
        lower: { intervalSeconds: 5, direction: 'bullish', endAt: start + 120000 },
        higher: { intervalSeconds: 15, direction: 'bearish', endAt: start + 120000 },
        alignment: 'conflicting',
        lowerRole: 'possible-retracement',
      },
    ]);
    const aligned = analyzeMarketStructure(replay.asOf(start + 105000));
    // Seven closed 15s bars are first available here; the 5s leg still contains its descent.
    expect(aligned.context[0]).toMatchObject({
      alignment: 'aligned',
      lowerRole: 'with-parent-trend',
    });
    expect(analyzeMarketStructure(replay.asOf(start + 104999)).context).toEqual([]);
  });

  it('skips a comparison when a missing second interrupts the required lower and higher histories', () => {
    const gapped = observations.filter((row) => row.eventAt !== start + 90000);
    const replay = createMarketReplay({ observations: gapped, provenance });
    const analysis = analyzeMarketStructure(replay.asOf(start + 120000));
    expect(analysis.context).toEqual([]);
    expect(analysis.timeframes.find((frame) => frame.intervalSeconds === 5).regime.reason).toBe(
      'insufficient_regime_history',
    );
  });

  it('does not revive a breached parent swing when a child later returns inside the old level', () => {
    const parents = [
      120, 121, 124, 121, 119, 121, 125, 126, 126, 125, 124, 122, 120, 118, 116, 114, 112, 103,
    ];
    const closes = parents
      .flatMap((price) => [price, price, price])
      .concat([104, 105, 106, 107, 108, 109]);
    const analysis = analyzeMinuteRows(minuteRows(closes));
    expect(analysis.context[0]).toMatchObject({
      lower: { intervalSeconds: 60, direction: 'bullish', close: 109 },
      higher: { intervalSeconds: 180, direction: 'bearish' },
      higherRetracementBoundary: {
        kind: 'confirmed-pivot',
        price: 124.125,
        breach: { endAt: start + 7 * 180000, close: 125, observedAt: start + 7 * 180000 },
      },
      alignment: 'conflicting',
      lowerRole: 'countertrend',
    });
  });
});
