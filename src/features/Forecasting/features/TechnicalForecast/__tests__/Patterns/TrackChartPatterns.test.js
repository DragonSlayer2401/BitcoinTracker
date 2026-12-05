import {
  buildMarketSnapshot,
  createMarketReplay,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { createChartPatternTracker } from '../../utils/chartPatterns.utils';

const start = Date.UTC(2026, 8, 15);
const minute = 60_000;
const provenance = 'synthetic-fixture';
const series = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };

const candles = (shapes) =>
  shapes.map(([open, high, low, close], index) => {
    const startAt = start + index * minute;
    const endAt = startAt + minute;
    return {
      kind: 'candle',
      id: String(index),
      sourceId: series.sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: 'fixture',
      provenance,
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt,
      open,
      high,
      low,
      close,
      volume: 5,
    };
  });
const point = (price) => [price, price + 0.1, price - 0.1, price];
const rectangle = Array.from({ length: 22 }, (_, i) =>
  point(i < 4 ? 80 + i * 10 : 110 + (10 * Math.abs(((i - 4) % 6) - 3)) / 3),
);
const mirror = ([open, high, low, close]) => [260 - open, 260 - low, 260 - high, 260 - close];
const seedOf = (output, type, anchorAt) =>
  output.formations.find(
    (pattern) =>
      pattern.intervalSeconds === 60 && pattern.type === type && pattern.anchorAt === anchorAt,
  );
const snapshot = (observations, decisionAt) =>
  buildMarketSnapshot({ observations, provenance, decisionAt });

it.each([false, true])(
  'tracks a rectangle, its closing break, failed continuation and reversal (mirror %s)',
  (reflected) => {
    const path = [...rectangle, [118, 125, 108, 123], point(118), point(108)];
    const observations = candles(reflected ? path.map(mirror) : path);
    const replay = createMarketReplay({ observations, provenance });
    const tracker = createChartPatternTracker(series);
    const outputs = observations.map(({ endAt }) => tracker.observe(replay.asOf(endAt)));
    const get = (index, type = 'rectangle-continuation') =>
      seedOf(outputs[index], type, observations[4].startAt);
    expect(get(14)).toBeUndefined();
    expect([get(15).state, get(18).state, get(21).state]).toEqual([
      'emerging',
      'developing',
      'formed',
    ]);
    const formed = get(21);
    expect(get(15).id).toBe(formed.id);
    expect(formed.firstDetectedAt).toBe(observations[15].endAt);
    const confirmed = get(22);
    expect(confirmed.breakDirection).toBe(reflected ? 'bearish' : 'bullish');
    expect(confirmed.state).toBe('confirmed');
    const atBreak = confirmed.transitions.filter(
      (event) => event.decisionAt === observations[22].endAt,
    );
    expect(atBreak.map(({ reason }) => reason)).toEqual([
      'both_edges_touched_order_unknown',
      'close_crossed_issued_boundary',
    ]);
    expect(atBreak[1].levels).toEqual(formed.levels);
    expect(atBreak[1].objectives[confirmed.breakDirection]).toBeCloseTo(reflected ? 129.7 : 130.3);
    expect(get(23).state).toBe('failed');
    const reversal = get(23, 'failed-continuation');
    expect(reversal).toMatchObject({
      state: 'formed',
      category: 'reversal',
      parentId: formed.id,
      firstDetectedAt: observations[23].endAt,
      bias: reflected ? 'bullish' : 'bearish',
    });
    expect(
      outputs[23].overlapGroups.some(
        (group) =>
          group.opposingBiases &&
          group.formationIds.includes(reversal.id) &&
          group.formationIds.includes(formed.id),
      ),
    ).toBe(true);
    expect(get(24, 'failed-continuation').state).toBe('confirmed');
    expect(get(24)).toBeUndefined();
    expect(tracker.records().find(({ id }) => id === formed.id).state).toBe('failed');
    expect(formed.state).toBe('formed');
  },
);

it('uses the geometry known before a breakout, records equality, and expires an untouched scenario', () => {
  const observations = candles([
    ...Array(5).fill(point(100)),
    [100, 104, 96, 100],
    [100, 105, 95, 104],
    [104, 106, 100, 103],
    point(101),
    point(101),
  ]);
  const replay = createMarketReplay({ observations, provenance });
  const tracker = createChartPatternTracker(series);
  const outputs = observations.map(({ endAt }) => tracker.observe(replay.asOf(endAt)));
  const doji = (i) => seedOf(outputs[i], 'doji', observations[5].startAt);
  expect(doji(5)).toMatchObject({
    state: 'formed',
    bias: 'neutral',
    objectives: { bullish: 112, bearish: 88 },
  });
  expect(doji(6).state).toBe('formed'); // The close equals the upper edge.
  expect(doji(7).state).toBe('formed'); // A wick through resistance is observable.
  expect(doji(9)).toMatchObject({ state: 'expired', expiresAt: observations[8].endAt });
  expect(doji(9).transitions.at(-1).reason).toBe('exposure_elapsed');
});

it('preserves issued evidence through amendments and reproduces every vintage from isolated receipt prefixes', () => {
  const source = candles([...rectangle, point(123), point(118)]);
  const original = source[21];
  const amended = {
    ...original,
    id: 'revised-bar',
    revision: 2,
    high: 122,
    amendedAt: original.endAt + 500,
    receivedAt: original.endAt + 500,
  };
  const observations = [...source, amended];
  const replay = createMarketReplay({ observations, provenance });
  const trackers = [createChartPatternTracker(series), createChartPatternTracker(series)];
  const cutoffs = observations.map(({ receivedAt }) => receivedAt).sort((a, b) => a - b);
  let before;
  for (const cutoff of cutoffs) {
    const current = trackers[0].observe(replay.asOf(cutoff));
    const prefix = observations.filter((row) => row.receivedAt <= cutoff);
    expect(trackers[1].observe(snapshot(prefix, cutoff))).toEqual(current);
    if (cutoff === original.endAt)
      before = seedOf(current, 'rectangle-continuation', source[4].startAt);
    if (cutoff === amended.receivedAt) {
      const prior = current.formations.find(({ id }) => id === before.id);
      expect(prior.transitions.at(-1)).toMatchObject({
        state: 'invalidated',
        reason: 'history_revised',
        decisionAt: cutoff,
      });
      expect(current.timeframes.find(({ intervalSeconds }) => intervalSeconds === 60).revised).toBe(
        true,
      );
    }
  }
  expect(before.state).toBe('formed');
  expect(Object.isFrozen(before.geometry)).toBe(true);
});

it('requires independently available closes when one decision spans several bars', () => {
  const source = candles([
    ...Array(5).fill(point(100)),
    [100, 104, 96, 100],
    point(98),
    point(106),
    point(100),
  ]);
  const cutoff = source[8].endAt + 200;
  const observe = (observations) => {
    const tracker = createChartPatternTracker(series);
    tracker.observe(snapshot(observations, source[5].endAt));
    return seedOf(tracker.observe(snapshot(observations, cutoff)), 'doji', source[5].startAt);
  };
  const timely = observe(source);
  expect(timely.state).toBe('failed');
  expect(
    timely.transitions.slice(-2).map(({ decisionAt, barEndAt }) => [decisionAt, barEndAt]),
  ).toEqual([
    [cutoff, source[7].endAt],
    [cutoff, source[8].endAt],
  ]);
  const late = source.map((row, i) => (i === 6 ? { ...row, receivedAt: cutoff } : row));
  const delayed = observe(late);
  expect(delayed.state).toBe('formed');
  expect(delayed.breakDirection).toBeNull();
});

it('archives a failed continuation discovered after the reversal has already played out', () => {
  const source = candles([...rectangle, ...[124, 118, 102, 98, 93].map(point)]);
  const tracker = createChartPatternTracker(series);
  tracker.observe(snapshot(source, source[21].endAt));
  const late = tracker.observe(snapshot(source, source[26].endAt));
  const missed = seedOf(late, 'failed-continuation', source[4].startAt);
  expect(missed).toMatchObject({
    state: 'expired',
    geometryEndAt: source[23].endAt,
    firstDetectedAt: source[26].endAt,
  });
  expect(missed.transitions.map(({ reason }) => reason)).toEqual(['reversal_window_observed_late']);
});

it('keeps formation identity independent of empty warmup decisions', () => {
  const source = candles(rectangle);
  const trackers = [createChartPatternTracker(series), createChartPatternTracker(series)];
  trackers[0].observe(snapshot([], start));
  const replay = createMarketReplay({ observations: source, provenance });
  for (const { endAt } of source) {
    const market = replay.asOf(endAt);
    expect(trackers[0].observe(market)).toEqual(trackers[1].observe(market));
  }
});

it('retains the parent failure when the reversal has no representable objective', () => {
  const ramp = [1, 30.75, 60.5, 90.25];
  const path = Array.from({ length: 22 }, (_, i) =>
    point(i < 4 ? ramp[i] : 50 + (70 * Math.abs(((i - 4) % 6) - 3)) / 3),
  );
  const source = candles([...path, point(125), point(110)]);
  const tracker = createChartPatternTracker(series);
  const outputs = source.map(({ endAt }) => tracker.observe(snapshot(source, endAt)));
  const last = outputs.at(-1);
  expect(seedOf(last, 'rectangle-continuation', source[4].startAt).state).toBe('failed');
  expect(seedOf(last, 'failed-continuation', source[4].startAt).transitions.at(-1)).toMatchObject({
    state: 'expired',
    reason: 'unrepresentable_objective',
  });
});

it('groups nested minute and three-minute formations without pooling their identities', () => {
  const source = candles(Array(21).fill([100, 104, 96, 100]));
  const output = createChartPatternTracker(series).observe(snapshot(source, source.at(-1).endAt));
  const members = output.formations.filter(
    ({ type, intervalSeconds }) => type === 'doji' && [60, 180].includes(intervalSeconds),
  );
  expect(members.map(({ intervalSeconds }) => intervalSeconds)).toEqual([60, 180]);
  expect(members[0].id).not.toBe(members[1].id);
  expect(
    output.overlapGroups.some(({ formationIds }) =>
      members.every(({ id }) => formationIds.includes(id)),
    ),
  ).toBe(true);
});

it('isolates contract fields, missing bars and stream identities and rejects out-of-order cutoffs atomically', () => {
  const source = candles(rectangle);
  const cutoff = source.at(-1).endAt;
  const market = snapshot(source, cutoff);
  const contract = { ticker: 'unrelated', target: 1, side: 'NO', probability: 0.01 };
  const dirty = {
    ...market,
    ...contract,
    bars: Object.fromEntries(
      Object.entries(market.bars).map(([interval, rows]) => [
        interval,
        rows.map((row) => ({ ...row, ...contract })),
      ]),
    ),
  };
  const tracker = createChartPatternTracker(series);
  const seen = tracker.observe(market);
  expect(createChartPatternTracker({ ...series, ...contract }).observe(dirty)).toEqual(seen);
  expect(createChartPatternTracker().observe(dirty)).toEqual(seen);
  expect(
    createChartPatternTracker({ ...series, construction: 'trade-history' }).observe(dirty)
      .formations,
  ).toEqual([]);
  expect(() => tracker.observe(dirty)).toThrow(/strictly increasing/);
  expect(() =>
    tracker.observe({ ...market, decisionAt: cutoff + 1, provenance: 'original-recording' }),
  ).toThrow(/provenance/);
  const missing = tracker.observe(snapshot(source, cutoff + minute + 5000));
  const closed = seedOf(missing, 'rectangle-continuation', source[4].startAt);
  expect(closed.transitions.at(-1)).toMatchObject({
    state: 'expired',
    reason: 'history_interrupted',
    barEndAt: null,
  });
  expect(seen.formations.find(({ id }) => id === closed.id).state).toBe('formed');
  expect(JSON.stringify(missing)).not.toContain('unrelated');
});

it.each([false, true])(
  'distinguishes an issued breakout from objective completion (mirror %s)',
  (reflected) => {
    const path = [...rectangle, [118, 135, 115, 123], point(125), [125, 132, 123, 127], point(118)];
    const source = candles(reflected ? path.map(mirror) : path);
    const replay = createMarketReplay({ observations: source, provenance });
    const tracker = createChartPatternTracker(series, { persistent: true });
    const outputs = source.map(({ endAt }) => tracker.observe(replay.asOf(endAt)));
    const get = (index) => seedOf(outputs[index], 'rectangle-continuation', source[4].startAt);
    expect(get(21).state).toBe('formed');
    // The first wick could have reached the objective before the breakout close.
    expect(get(22).state).toBe('confirmed');
    expect(get(23).state).toBe('confirmed');
    expect(get(24)).toMatchObject({
      state: 'completed',
      id: get(21).id,
      original: get(15).original,
      updatedAt: source[24].endAt,
    });
    expect(get(24).transitions.at(-1)).toMatchObject({
      reason: 'confirmed_objective_reached',
      objectives: get(22).objectives,
    });
    expect(get(25)).toBeUndefined();
    expect(tracker.records().find((item) => item.id === get(21).id).state).toBe('completed');
  },
);

it('retains overlapping rectangle pivots and causal versions across a moving window and restart', () => {
  const path = Array.from({ length: 29 }, (_, i) =>
    i < rectangle.length ? rectangle[i] : point(110 + (10 * Math.abs(((i - 4) % 6) - 3)) / 3),
  );
  const source = candles(path);
  const replay = createMarketReplay({ observations: source, provenance, lookbackMs: 22 * minute });
  const tracker = createChartPatternTracker(series, { persistent: true });
  let restored;
  let formed;
  for (const [index, { endAt }] of source.entries()) {
    const market = replay.asOf(endAt);
    const current = tracker.observe(market);
    if (restored) expect(restored.observe(market)).toEqual(current);
    if (index === 21) {
      formed = seedOf(current, 'rectangle', source[4].startAt);
      expect(formed.original.anchors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ time: source[4].startAt, kind: 'high', price: source[4].high }),
        ]),
      );
      restored = createChartPatternTracker(series, {
        persistent: true,
        checkpoint: JSON.parse(JSON.stringify(tracker.checkpoint())),
      });
      expect(restored.records()).toEqual(tracker.records());
    }
    if (index === 26) {
      const rectangles = current.formations.filter(
        (item) => item.type === 'rectangle' && item.intervalSeconds === 60,
      );
      expect(rectangles).toHaveLength(1);
      expect(rectangles[0]).toMatchObject({
        id: formed.id,
        anchorAt: formed.anchorAt,
        state: 'formed',
        original: formed.original,
      });
      expect(rectangles[0].version).toBeGreaterThan(formed.version);
      expect(rectangles[0].anchors.some((anchor) => anchor.time > source[21].startAt)).toBe(true);
    }
  }
  expect(restored.checkpoint()).toEqual(tracker.checkpoint());
});

it('rejects incompatible or corrupted checkpoints and prunes resolved candle occurrences', () => {
  const source = candles(Array(58).fill([100, 104, 96, 100]));
  const replay = createMarketReplay({ observations: source, provenance, lookbackMs: 20 * minute });
  const tracker = createChartPatternTracker(series, { persistent: true });
  let firstId;
  for (const [index, { endAt }] of source.entries()) {
    const output = tracker.observe(replay.asOf(endAt));
    if (index === 5) firstId = seedOf(output, 'doji', source[5].startAt).id;
  }
  const checkpoint = tracker.checkpoint();
  expect(checkpoint.records.some((record) => record.id === firstId)).toBe(false);
  const minuteRecords = checkpoint.records.filter((record) => record.intervalSeconds === 60);
  expect(minuteRecords.filter((record) => record.state === 'expired')).toHaveLength(32);
  const restore = (saved) =>
    createChartPatternTracker(series, { persistent: true, checkpoint: saved });
  const broken = JSON.parse(JSON.stringify(checkpoint));
  broken.records[0].original.anchors = [];
  expect(() => restore(broken)).toThrow(/checkpoint/);
  expect(() => restore({ ...checkpoint, cutoff: source[5].endAt })).toThrow(/checkpoint/);
  const otherSource = createChartPatternTracker(
    { ...series, construction: 'trade-history' },
    { persistent: true, checkpoint },
  );
  expect(() => otherSource.observe(replay.asOf(source.at(-1).endAt + 1))).toThrow(
    /same provenance, series and lookback/,
  );
});

it('admits earlier warmup at its receipt and versions a surviving shape on a later correction', () => {
  const source = candles(rectangle);
  const cutoff = source.at(-1).endAt;
  const rows = source.map((row, index) => (index < 2 ? { ...row, receivedAt: cutoff + 500 } : row));
  const amended = {
    ...source.at(-1),
    id: 'revision',
    revision: 2,
    high: source.at(-1).high + 0.02,
    receivedAt: cutoff + 800,
    amendedAt: cutoff + 800,
  };
  const replay = createMarketReplay({ observations: [...rows, amended], provenance });
  const tracker = createChartPatternTracker(series, { persistent: true });
  const first = tracker.observe(replay.asOf(cutoff));
  const doji = seedOf(first, 'doji', source.at(-1).startAt);
  expect(doji).toBeDefined();
  expect(seedOf(first, 'rectangle-continuation', source[4].startAt)).toBeUndefined();
  const extended = tracker.observe(replay.asOf(cutoff + 500));
  expect(extended.timeframes.find((frame) => frame.intervalSeconds === 60).revised).toBe(false);
  expect(extended.formations.filter((pattern) => pattern.id === doji.id)).toHaveLength(1);
  expect(seedOf(extended, 'rectangle-continuation', source[4].startAt).firstDetectedAt).toBe(
    cutoff + 500,
  );
  const corrected = tracker.observe(replay.asOf(cutoff + 800));
  const updated = corrected.formations.filter(
    (pattern) =>
      pattern.type === 'doji' &&
      pattern.intervalSeconds === 60 &&
      pattern.anchorAt === doji.anchorAt,
  );
  expect(updated).toHaveLength(1);
  expect(updated[0]).toMatchObject({ id: doji.id, original: doji.original, state: 'formed' });
  expect(updated[0].levels.upper).toBe(amended.high);
  expect(updated[0].transitions.at(-1)).toMatchObject({
    decisionAt: cutoff + 800,
    reason: 'geometry_reobserved_after_revision',
  });
  expect(doji.levels.upper).toBe(source.at(-1).high);
  const restored = createChartPatternTracker(series, {
    persistent: true,
    checkpoint: JSON.parse(JSON.stringify(tracker.checkpoint())),
  });
  expect(restored.observe(replay.asOf(cutoff + 1000))).toEqual(
    tracker.observe(replay.asOf(cutoff + 1000)),
  );
});
