import { analyzeStructureSwings } from '../../utils/structureSwings.utils.js';

const minute = 60000;
const start = Date.UTC(2026, 0, 1);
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
    availableAt: start + (index + 1) * minute + 15,
    state: 'complete',
    open: close,
    high: close + 0.5,
    low: close - 0.5,
    close,
  }));

const reversal = [100, 102, 104, 102, 100, 102, 105, 107, 105, 103, 105, 108, 110, 107, 105, 102];
const channelWaves = Array.from(
  { length: 25 },
  (_, index) => 100 + index + [0, 2, 4, 2, 0, -2, -4, -2][index % 8],
);

it('records when each swing became provisional, confirmed or invalidated and leaves the input intact', () => {
  const bars = buildBars([100, 101, 103, 104, 103, 102]);
  bars.forEach(Object.freeze);
  Object.freeze(bars);
  const initial = analyzeStructureSwings(bars.slice(0, 3));
  expect(initial.pivots).toHaveLength(1);
  expect(initial.pivots[0]).toMatchObject({
    kind: 'high',
    pivotAt: bars[2].startAt,
    barEndAt: bars[2].endAt,
    price: 103.5,
    firstObservableAt: bars[2].availableAt,
    status: 'provisional',
    confirmedAt: null,
    invalidatedAt: null,
  });
  const full = analyzeStructureSwings(bars);
  expect(full.pivots[0]).toMatchObject({
    id: initial.pivots[0].id,
    status: 'invalidated',
    invalidatedAt: bars[3].availableAt,
    confirmedAt: null,
  });
  expect(full.pivots[1]).toMatchObject({
    firstObservableAt: bars[3].availableAt,
    confirmedAt: bars[5].availableAt,
    confirmedBarIndex: 5,
    invalidatedAt: null,
    status: 'confirmed',
  });
  expect(full.sequences).toEqual([]);
});

it('preserves equal separated swings, invalidates a tied plateau and keeps simultaneous extrema unordered', () => {
  const bars = buildBars([100, 101, 103, 101, 100, 101, 103, 101, 100]);
  const samePrice = analyzeStructureSwings(bars);
  expect(samePrice.sequences.map((step) => step.label)).toEqual(['EH']);
  expect(samePrice.breaks).toEqual([]);

  const plateau = analyzeStructureSwings(buildBars([100, 101, 103, 103, 101, 100]));
  expect(plateau.pivots.filter((pivot) => pivot.kind === 'high')).toMatchObject([
    { status: 'invalidated', confirmedAt: null },
  ]);

  const outside = buildBars([100, 100, 100, 100, 100]);
  outside[2] = { ...outside[2], high: 110, low: 90 };
  const swings = analyzeStructureSwings(outside);
  expect(swings.pivots).toHaveLength(2);
  for (const kind of ['high', 'low']) {
    expect(swings.pivots).toContainEqual(
      expect.objectContaining({
        kind,
        withinBarOrder: 'unknown',
        pivotAt: outside[2].startAt,
        confirmedAt: outside[4].availableAt,
      }),
    );
  }
  expect(swings.breaks).toEqual([]);
});

it.each([
  { sign: 1, labels: ['HH', 'HL', 'HH'], direction: 'bullish', reversalDirection: 'bearish' },
  { sign: -1, labels: ['LL', 'LH', 'LL'], direction: 'bearish', reversalDirection: 'bullish' },
])('emits mirrored $direction structure breaks then a change of character', (example) => {
  const bars = buildBars(reversal.map((price) => 100 + example.sign * (price - 100)));
  const swings = analyzeStructureSwings(bars);
  expect(swings.sequences.map((step) => step.label)).toEqual(example.labels);
  expect(swings.breaks.map((event) => [event.barIndex, event.kind, event.direction])).toEqual([
    [6, 'break-of-structure', example.direction],
    [11, 'break-of-structure', example.direction],
    [15, 'change-of-character', example.reversalDirection],
  ]);
  for (const event of swings.breaks) {
    const frozen = swings.pivots.find((pivot) => pivot.id === event.pivotId);
    expect(frozen.price).toBe(event.level);
    expect(frozen.confirmedAt).toBeLessThan(event.observedAt);
    expect(frozen.confirmedAt).toBeLessThanOrEqual(event.barEndAt);
  }
  expect(swings.breaks.at(-1).previousDirection).toBe(example.direction);
});

it('requires a closing cross and emits only the first qualifying break of a frozen pivot', () => {
  const bars = buildBars([100, 101, 105, 101, 100, 103, 105.5, 106, 104, 106, 105]);
  bars[5].high = 107;
  const swings = analyzeStructureSwings(bars);
  expect(swings.breaks.map((event) => [event.barIndex, event.direction, event.level])).toEqual([
    [7, 'bullish', 105.5],
  ]);
});

it('does not backdate a level learned after the breaking close or in the same receipt batch', () => {
  const base = buildBars(reversal.slice(0, 7));
  const late = base.map((bar, index) => ({
    ...bar,
    availableAt: index < 4 ? bar.availableAt : base[6].endAt + (index + 1) * 100,
  }));
  const batch = base.map((bar, index) => ({
    ...bar,
    availableAt: index < 4 ? bar.availableAt : base[6].endAt,
  }));
  for (const bars of [late, batch]) {
    expect(analyzeStructureSwings(bars).breaks).toEqual([]);
    expect(analyzeStructureSwings(bars).pivots).toContainEqual(
      expect.objectContaining({ kind: 'high', barIndex: 2, confirmedAt: bars[4].availableAt }),
    );
  }
});

it('uses local receipt windows for pivots and all contributing anchors for sequences and fits', () => {
  const sourceBars = buildBars(channelWaves);
  const delayed = sourceBars.at(-1).endAt + 5000;
  const bars = sourceBars.map((bar, index) => ({
    ...bar,
    barAvailableAt: index === 0 ? delayed : bar.availableAt,
    availableAt: delayed,
  }));
  const swings = analyzeStructureSwings(bars);
  const highs = swings.pivots.filter(
    (pivot) => pivot.kind === 'high' && pivot.status === 'confirmed',
  );
  expect(highs[0]).toMatchObject({ barIndex: 2, firstObservableAt: delayed, confirmedAt: delayed });
  expect(highs[1]).toMatchObject({
    barIndex: 10,
    firstObservableAt: sourceBars[10].availableAt,
    confirmedAt: sourceBars[12].availableAt,
  });
  expect(
    swings.sequences.filter((step) => step.kind === 'high').map((step) => step.observedAt),
  ).toEqual([delayed, sourceBars[20].availableAt]);
  expect(swings.trendlines.resistance.observedAt).toBe(delayed);
  expect(swings.trendlines.support.observedAt).toBe(sourceBars[24].availableAt);
  expect(swings.channel.observedAt).toBe(delayed);
  expect(swings.channel.support.observedAt).toBe(delayed);
  expect(swings.channel.resistance.observedAt).toBe(delayed);
  expect(swings.breaks).toEqual([]);
});

it('invalidates on the earliest available right-wing contradiction even when receipts arrive out of order', () => {
  const sourceBars = buildBars([100, 101, 103, 104, 105, 103]);
  const delayed = sourceBars.at(-1).endAt + 1000;
  const bars = sourceBars.map((bar, index) => ({
    ...bar,
    barAvailableAt: index === 3 ? delayed : bar.availableAt,
    availableAt: index >= 3 ? delayed : bar.availableAt,
  }));
  const swings = analyzeStructureSwings(bars);
  expect(swings.pivots[0]).toMatchObject({
    kind: 'high',
    barIndex: 2,
    status: 'invalidated',
    firstObservableAt: sourceBars[2].availableAt,
    invalidatedAt: sourceBars[4].availableAt,
  });
});

it('retains the previous eligible level when a more recent pivot was confirmed after the crossing', () => {
  const bars = buildBars([100, 102, 104, 102, 100, 102, 103, 102, 101, 105]);
  bars[6].high = 106;
  bars[8].availableAt = bars[9].endAt + 100;
  bars[9].availableAt = bars[9].endAt + 200;
  const swings = analyzeStructureSwings(bars);
  expect(swings.breaks).toHaveLength(1);
  expect(swings.breaks[0]).toMatchObject({
    barIndex: 9,
    direction: 'bullish',
    level: 104.5,
    levelConfirmedAt: bars[4].availableAt,
  });
});

it('fits representable slopes and boundaries when the unnormalized covariance exceeds numeric range', () => {
  const scale = 4e306;
  const bars = buildBars(channelWaves.map((price) => (price - 90) * scale));
  const { trendlines, channel } = analyzeStructureSwings(bars);
  expect(trendlines.support.slopePerBar / scale).toBeCloseTo(1);
  expect(trendlines.resistance.slopePerBar / scale).toBeCloseTo(1);
  expect(channel.slopePerBar / scale).toBeCloseTo(1);
  expect(channel.width / scale).toBeCloseTo(8);
});

it('reproduces each observed event and pivot state at every historical prefix', () => {
  const bars = buildBars(reversal);
  const full = analyzeStructureSwings(bars);
  for (let index = 0; index < bars.length; index += 1) {
    const cutoff = bars[index].availableAt;
    const prefix = analyzeStructureSwings(bars.slice(0, index + 1));
    expect(prefix.sequences).toEqual(full.sequences.filter((step) => step.observedAt <= cutoff));
    expect(prefix.breaks).toEqual(full.breaks.filter((event) => event.observedAt <= cutoff));
    expect(prefix.pivots).toEqual(
      full.pivots
        .filter((pivot) => pivot.firstObservableAt <= cutoff)
        .map((pivot) =>
          pivot.confirmedAt > cutoff || pivot.invalidatedAt > cutoff
            ? {
                ...pivot,
                confirmedAt: null,
                confirmedBarIndex: null,
                invalidatedAt: null,
                status: 'provisional',
              }
            : pivot,
        ),
    );
  }
});

it.each([1, -1])(
  'fits trendlines and parallel channels from confirmed anchors at slope %i',
  (sign) => {
    const bars = buildBars(channelWaves.map((price) => 100 + sign * (price - 100)));
    const early = analyzeStructureSwings(bars.slice(0, 14));
    expect(early.channel).toBeNull();
    expect(Object.values(early.trendlines).filter(Boolean)).toHaveLength(1);
    const swings = analyzeStructureSwings(bars);
    const { support, resistance } = swings.trendlines;
    expect(support.slopePerBar).toBeCloseTo(sign);
    expect(resistance.slopePerBar).toBeCloseTo(sign);
    expect(swings.channel.slopePerBar).toBeCloseTo(sign);
    expect(swings.channel.width).toBeCloseTo(9);
    expect(resistance.projectedPrice - support.projectedPrice).toBeCloseTo(9);
    expect(swings.channel.support.rootMeanSquareError).toBeCloseTo(0);
    expect(swings.channel.resistance.rootMeanSquareError).toBeCloseTo(0);
    for (const line of [support, resistance]) {
      for (const id of line.pivotIds) {
        const pivot = swings.pivots.find((entry) => entry.id === id);
        expect(pivot.status).toBe('confirmed');
        expect(pivot.confirmedAt).toBeLessThanOrEqual(line.observedAt);
      }
    }
    const noisy = bars.map((bar, index) => (index === 10 ? { ...bar, high: bar.high + 100 } : bar));
    expect(analyzeStructureSwings(noisy).channel).toBeNull();
  },
);
