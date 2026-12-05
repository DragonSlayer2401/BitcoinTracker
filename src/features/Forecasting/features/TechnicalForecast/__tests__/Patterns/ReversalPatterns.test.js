import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { createChartPatternTracker } from '../../utils/chartPatterns.utils.js';
import { detectReversalPatterns } from '../../utils/patternDetectors/reversalPatterns.utils.js';
import { classifyStructureRegime } from '../../utils/structureRegimes.utils.js';
import { analyzeStructureSwings } from '../../utils/structureSwings.utils.js';
import { analyzeStructureZones } from '../../utils/structureZones.utils.js';

const minute = 60_000;
const start = Date.UTC(2026, 0, 1);
const repeated = [
  90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100, 97, 94, 91, 94, 97, 100, 97, 94,
];
const shoulders = [
  90, 92, 94, 96, 98, 100, 97, 94, 91, 96, 102, 108, 103, 98, 92, 95, 97, 101, 98, 95,
];

const buildBars = (closes) =>
  closes.map((close, index) => ({
    provenance: 'synthetic-fixture',
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    currency: 'USD',
    construction: 'native-minutes',
    recordingId: null,
    connectionId: null,
    intervalSeconds: 60,
    startAt: start + index * minute,
    endAt: start + (index + 1) * minute,
    availableAt: start + (index + 1) * minute + 100,
    barAvailableAt: start + (index + 1) * minute + 100,
    open: close,
    close,
    high: close + 0.5,
    low: close - 0.5,
  }));

const buildFrame = (bars) => {
  const swings = analyzeStructureSwings(bars);
  const levels = analyzeStructureZones(bars, swings.pivots);
  return { swings, levels, regime: classifyStructureRegime(bars, swings, levels) };
};
const detect = (bars) => detectReversalPatterns({ bars, frame: buildFrame(bars) });
const mirrored = (prices) => prices.map((price) => 200 - price);

describe('Observe reversal geometry across successive completed bars', () => {
  it.each([
    ['double-top', 'double-bottom', repeated.slice(0, 14), [5, 8, 11], 10],
    ['triple-top', 'triple-bottom', repeated, [5, 8, 11, 14, 17], 10],
    ['head-and-shoulders', 'inverse-head-and-shoulders', shoulders, [5, 8, 11, 14, 17], 17.5],
  ])(
    'preserves the anchor and measures mirrored %s and %s objectives',
    (top, bottom, prices, turns, height) => {
      const lastTurn = turns.at(-1);
      const expected = ['emerging', 'developing', 'developing', 'formed'];
      const matches = [prices, mirrored(prices)].map((closes, side) => {
        const bars = buildBars(closes);
        const type = side === 0 ? top : bottom;
        const matching = (prefix) => detect(prefix).find((event) => event.type === type);
        expect(matching(bars.slice(0, lastTurn - 1))).toBeUndefined();
        const snapshots = expected.map((stage, index) => {
          const prefix = bars.slice(0, lastTurn + index);
          const event = matching(prefix);
          expect(event).toMatchObject({
            type,
            category: 'reversal',
            stage,
            bias: side === 0 ? 'bearish' : 'bullish',
            anchorAt: bars[turns[0]].startAt,
            expiryBars: 16,
          });
          expect(event.geometryQuality).toBeGreaterThanOrEqual(0);
          expect(event.geometryQuality).toBeLessThanOrEqual(1);
          expect(Object.values(event.geometry).every(Number.isFinite)).toBe(true);
          const { pivots } = buildFrame(prefix).swings;
          const contributing = event.pivotIds.map((id) => pivots.find((pivot) => pivot.id === id));
          expect(contributing.map((pivot) => pivot.barIndex)).toEqual(
            stage === 'emerging' ? turns.slice(0, -1) : turns,
          );
          for (const pivot of contributing) {
            expect(pivot.confirmedAt ?? pivot.firstObservableAt).toBeLessThanOrEqual(
              prefix.at(-1).availableAt,
            );
          }
          return event;
        });
        expect(snapshots[0].geometry.confirmedPivotFraction).toBeLessThan(1);
        expect(snapshots.at(-1).geometry.confirmedPivotFraction).toBe(1);
        expect(snapshots.at(-1).objectiveDistance).toBeCloseTo(height, 10);
        return snapshots;
      });
      matches[0].forEach((event, index) => {
        const mirror = matches[1][index];
        expect(mirror.geometryQuality).toBeCloseTo(event.geometryQuality, 12);
        expect(mirror.levels.upper).toBeCloseTo(200 - event.levels.lower, 12);
        expect(mirror.levels.lower).toBeCloseTo(200 - event.levels.upper, 12);
        expect(mirror.objectiveDistance).toBeCloseTo(event.objectiveDistance, 12);
      });
    },
  );

  it('projects a tilted neckline from both inner pivots and preserves contrary structure evidence', () => {
    const bars = buildBars(shoulders);
    const pattern = detect(bars).find((item) => item.type === 'head-and-shoulders');
    expect(pattern.levelSlopes.lower).toBeCloseTo(1 / 6, 12);
    expect(pattern.levelSlopes.upper).toBe(0);
    expect(pattern.levels.lower).toBeCloseTo(90.5 + 11 / 6, 12);
    expect(pattern.levels.upper).toBeCloseTo(108.5 + 2.5 / 4, 12);
    expect(pattern.conflictingEvidence).toContain('conflicting-structure');
    expect(pattern.supportingEvidence).toContain('prominent-middle-extreme');
    const { zones } = buildFrame(bars).levels;
    const linked = zones.filter((zone) => pattern.zoneIds.includes(zone.id));
    expect(
      linked.filter((zone) => zone.currentRole === 'resistance').flatMap((zone) => zone.pivotIds),
    ).toEqual(expect.arrayContaining([pattern.pivotIds[2], pattern.pivotIds[4]]));
    expect(
      linked.filter((zone) => zone.currentRole === 'support').flatMap((zone) => zone.pivotIds),
    ).toContain(pattern.pivotIds[1]);
    expect(detect(bars)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'triple-top' })]),
    );
  });

  it.each([
    ['double-top', 'double-bottom', repeated.slice(0, 14)],
    ['triple-top', 'triple-bottom', repeated],
    ['head-and-shoulders', 'inverse-head-and-shoulders', shoulders],
  ])(
    'records %s and %s neckline breaks and failed returns through the market replay tracker',
    (top, bottom, prices) => {
      for (const [type, closes] of [
        [top, [...prices, 89, 96]],
        [bottom, mirrored([...prices, 89, 96])],
      ]) {
        const observations = buildBars(closes).map((bar, index) => ({
          ...bar,
          kind: 'candle',
          id: String(index),
          recordingId: 'fixture',
          eventAt: bar.endAt,
          receivedAt: bar.availableAt,
          volume: 1,
        }));
        const replay = createMarketReplay({ observations, provenance: 'synthetic-fixture' });
        const tracker = createChartPatternTracker({
          sourceId: 'coinbase-btc-usd',
          construction: 'native-minutes',
        });
        const anchor = observations[5].startAt;
        const records = observations.map((bar) =>
          tracker
            .observe(replay.asOf(bar.receivedAt))
            .formations.find(
              (pattern) =>
                pattern.intervalSeconds === 60 &&
                pattern.type === type &&
                pattern.anchorAt === anchor,
            ),
        );
        const [formed, confirmed, failed] = records.slice(-3);
        expect(formed.state).toBe('formed');
        expect(confirmed).toMatchObject({
          id: formed.id,
          state: 'confirmed',
          firstDetectedAt: formed.firstDetectedAt,
        });
        expect(failed).toMatchObject({ id: formed.id, state: 'failed' });
        expect(failed.transitions.map(({ state }) => state)).toEqual([
          'emerging',
          'developing',
          'formed',
          'confirmed',
          'failed',
        ]);
        expect(failed.transitions.at(-1).decisionAt).toBe(observations.at(-1).receivedAt);
        const event = confirmed.transitions.at(-1);
        const move = type === top ? -formed.objectiveDistance : formed.objectiveDistance;
        const edge = type === top ? 'lower' : 'upper';
        expect(event.levels[edge]).toBeCloseTo(formed.levels[edge] + formed.levelSlopes[edge], 12);
        expect(event.objectives[formed.bias]).toBeCloseTo(event.levels[edge] + move, 12);
        expect(tracker.records().find(({ id }) => id === formed.id).state).toBe('failed');
      }
    },
  );

  it.each([
    ['no preceding trend', [98, 98, 98, 98, 98, ...repeated.slice(5, 14)], 'double-top'],
    ['opposing preceding trend', [109, 107, 104, 98, 96, ...repeated.slice(5, 14)], 'double-top'],
    [
      'subscale intervening depth',
      [...repeated.slice(0, 6), 99.8, 99.6, 99.4, 99.6, 99.8, 100, 99.8, 99.6],
      'double-top',
    ],
    ['dissimilar second outer pivot', [...repeated.slice(0, 11), 103, 97, 94], 'double-top'],
    [
      'unrepresentable downside objective',
      [...repeated.slice(0, 6), 75, 45, 15, 45, 75, 100, 75, 45],
      'double-top',
    ],
    ['unequal third outer pivot', [...repeated.slice(0, 17), 103, 97, 94], 'triple-top'],
    [
      'insufficient head prominence',
      [...shoulders.slice(0, 10), 101, 104, 101, ...shoulders.slice(13)],
      'head-and-shoulders',
    ],
    ['unequal shoulders', [...shoulders.slice(0, 17), 104, 98, 95], 'head-and-shoulders'],
    [
      'excess neck tilt',
      [...shoulders.slice(0, 13), 94, 86, ...shoulders.slice(15)],
      'head-and-shoulders',
    ],
    [
      'unequal left and right durations',
      [...repeated.slice(0, 9), ...Array.from({ length: 10 }, (_, i) => 91.9 + 0.9 * i), 97, 94],
      'double-top',
    ],
  ])('withholds a formed %s example', (_, prices, type) => {
    const bars = buildBars(prices);
    const frame = buildFrame(bars);
    expect(frame.swings.pivots).toContainEqual(
      expect.objectContaining({ kind: 'high', barIndex: 5, status: 'confirmed' }),
    );
    expect(
      frame.swings.pivots.some(
        (pivot) => pivot.status === 'confirmed' && pivot.barIndex === bars.length - 3,
      ),
    ).toBe(true);
    expect(
      detectReversalPatterns({ bars, frame }).filter(
        (item) => item.type === type && item.stage === 'formed',
      ),
    ).toEqual([]);
  });

  it('reports an intact late-observed final swing and withholds previously breached or stale levels', () => {
    const brokenOnConfirmation = buildBars([...repeated.slice(0, -1), 88]);
    expect(
      detect(brokenOnConfirmation).filter(
        (item) => item.type === 'triple-top' && item.stage === 'formed',
      ),
    ).toEqual([]);
    const inspect = (suffix) =>
      detect(buildBars([...repeated, ...suffix])).filter(
        (item) => item.type === 'triple-top' && item.stage === 'formed',
      );
    expect(inspect([93, 92])).toMatchObject([
      { anchorAt: start + 5 * minute, levels: { lower: 90.5 } },
    ]);
    expect(inspect([89, 94])).toEqual([]);
    expect(inspect(Array(17).fill(93))).toEqual([]);
  });

  it('keeps a potential retest from reappearing after its rally exceeds the shoulder band', () => {
    const bars = buildBars(shoulders);
    expect(detect(bars.slice(0, 11))).toContainEqual(
      expect.objectContaining({ type: 'double-top', stage: 'developing' }),
    );
    for (const count of [12, 13, 14]) {
      expect(detect(bars.slice(0, count)).filter((item) => item.type === 'double-top')).toEqual([]);
    }
  });

  it('accepts the right wing only at its receipt and discards same-bar ambiguous pivot order', () => {
    const bars = buildBars(repeated.slice(0, 14));
    const final = bars.at(-1);
    const delayed = final.availableAt + 4000;
    const late = [
      ...bars.slice(0, -1),
      { ...final, availableAt: delayed, barAvailableAt: delayed },
    ];
    const frame = buildFrame(late);
    const end = frame.swings.pivots.find((pivot) => pivot.barIndex === 11 && pivot.kind === 'high');
    expect(end.confirmedAt).toBe(delayed);
    expect(detectReversalPatterns({ bars, frame }).some((event) => event.stage === 'formed')).toBe(
      false,
    );
    expect(detectReversalPatterns({ bars: late, frame })).toContainEqual(
      expect.objectContaining({ type: 'double-top', stage: 'formed' }),
    );
    const outside = bars.map((bar, index) => (index === 11 ? { ...bar, low: 84 } : bar));
    const outsideFrame = buildFrame(outside);
    expect(
      outsideFrame.swings.pivots
        .filter((pivot) => pivot.barIndex === 11 && pivot.status === 'confirmed')
        .map((pivot) => pivot.kind),
    ).toEqual(['high', 'low']);
    expect(detectReversalPatterns({ bars: outside, frame: outsideFrame })).toEqual([]);
  });
});
