import { createChartPriceInput } from '../../utils/chartPriceInput.utils';
import {
  createStructureHistory,
  structureHistoryLookbackMs,
} from '../../utils/structureHistory.utils';
import { prepareStructureFrames } from '../../utils/marketStructure.utils';

const hour = 3_600_000;
const minute = 60_000;
const start = Date.UTC(2026, 0, 6);
const spot = 'coinbase-btc-usd';
const index = 'cf-brti';
const candle = (i) => ({
  time: start + i * minute,
  open: 100 + i,
  high: 102 + i,
  low: 99 + i,
  close: 101 + i,
  volume: 1,
});
const candles = Array.from({ length: 12 * 60 }, (_, i) => candle(i));
const at = start + 12 * hour + 1000;
const spotInput = (asOf, bars = candles.slice(-60)) =>
  createChartPriceInput(hour)({ sourceId: spot, candles: bars, candlesAvailableAt: asOf, asOf });
const backfill = (availableAt, minutes = candles) => ({
  [spot]: { sourceId: spot, minutes, receivedAt: at, availableAt },
});

it('warms twelve closed hourly and forty-eight quarter-hour structures only when the historical page arrives', () => {
  const observe = createStructureHistory();
  let recent = spotInput(at);
  const cold = observe(recent.snapshot, recent.series, backfill(at + 1));
  expect(cold.bars[3600]).toHaveLength(0);
  recent = spotInput(at + 1);
  const structure = observe(recent.snapshot, recent.series, backfill(at + 1));
  expect(recent.snapshot.bars[3600]).toEqual([]);
  expect(structure.lookbackMs).toBe(cold.lookbackMs);
  expect(structure.lookbackMs).toBe(structureHistoryLookbackMs);
  expect(structure.bars[900]).toHaveLength(48);
  expect(structure.bars[3600]).toHaveLength(12);
  expect(structure.bars[5]).toEqual([]);
  const hourly = prepareStructureFrames(structure, recent.series).frames.at(-1).frame;
  expect(hourly.consecutiveBars).toBe(12);
  expect(hourly.regime.measurements).toBeTruthy();
  expect(structure.bars[3600][0]).toMatchObject({
    startAt: start,
    endAt: start + hour,
    open: 100,
    high: 161,
    low: 99,
    close: 160,
    volume: 60,
    availableAt: at + 1,
    construction: 'native-minutes',
  });
});

it('retains actual receipt vintages across a cold restore and assigns later corrections to later observations', () => {
  const first = createStructureHistory();
  const initial = spotInput(at);
  const observed = first(initial.snapshot, initial.series, backfill(at));
  const restored = createStructureHistory(JSON.parse(JSON.stringify(first.checkpoint())));
  const now = at + 2000;
  const refetched = spotInput(now);
  const again = restored(refetched.snapshot, refetched.series, backfill(now));
  expect(again.bars[60].at(-1).availableAt).toBe(at);
  expect(again.bars[3600][0].availableAt).toBe(at);
  const corrected = spotInput(now + 300, [
    ...candles.slice(-60, -1),
    { ...candles.at(-1), high: 1200 },
  ]);
  const revised = restored(corrected.snapshot, corrected.series);
  expect(revised.bars[3600].at(-1)).toMatchObject({ high: 1200, availableAt: now + 300 });
  expect(observed.bars[3600].at(-1)).toMatchObject({ high: 821, availableAt: at });
});

it('keeps missing minutes as gaps, excludes forming bars and isolates source and recording provenance', () => {
  const observe = createStructureHistory();
  const recent = spotInput(at);
  const missing = [...candles.filter((_, i) => i !== 30), candle(720)];
  const cold = observe(recent.snapshot, recent.series, backfill(at, missing));
  expect(cold.bars[3600][0].startAt).toBe(start + hour);
  expect(cold.bars[3600]).toHaveLength(11);
  expect(cold.bars[60].at(-1).endAt).toBeLessThanOrEqual(at);
  const synthetic = observe(
    { ...recent.snapshot, provenance: 'synthetic-fixture' },
    recent.series,
    backfill(at),
  );
  expect(synthetic.bars[3600]).toEqual([]);
  const seconds = Array.from({ length: 60 }, (_, i) => ({
    time: start + 12 * hour - (59 - i) * 1000,
    price: 200 + i,
  }));
  const benchmark = createChartPriceInput(hour)({
    sourceId: index,
    asOf: at,
    benchmarkAvailableAt: at,
    benchmark: { source: 'CF Benchmarks BRTI', status: 'live', receivedAt: at, samples: seconds },
  });
  const view = observe(benchmark.snapshot, benchmark.series, backfill(at));
  expect(view.bars[3600]).toEqual([]);
  expect(view.bars[5].at(-1)).toMatchObject({ sourceId: index, close: 259, volume: null });
});

it('withdraws a previously closed minute and its dependent structures when the live feed disputes its value', () => {
  const input = createChartPriceInput(hour);
  const observe = createStructureHistory();
  const latest = candles.slice(-60);
  const feeds = { sourceId: spot, candles: latest, candlesAvailableAt: at, asOf: at };
  const original = input(feeds);
  const first = observe(original.snapshot, original.series, backfill(at));
  expect(first.bars[3600]).toHaveLength(12);
  const disputedAt = latest.at(-2).time;
  const revision = at + 500;
  const conflict = input({
    ...feeds,
    candles: [...latest, { ...latest.at(-2), high: 2000 }],
    asOf: revision,
    candlesAvailableAt: revision,
  });
  const changed = observe(conflict.snapshot, conflict.series, backfill(at));
  expect(changed.bars[60].find((bar) => bar.startAt === disputedAt)).toBeUndefined();
  expect(changed.bars[900].at(-1).endAt).toBe(start + 12 * hour - 15 * minute);
  expect(changed.bars[3600]).toHaveLength(11);
  expect(changed.bars[3600][0]).toMatchObject({ startAt: start, availableAt: at });
  const restore = createStructureHistory(JSON.parse(JSON.stringify(observe.checkpoint())));
  const stillDisputed = restore(conflict.snapshot, conflict.series, backfill(at));
  expect(stillDisputed.bars[3600]).toEqual(changed.bars[3600]);
  const resolvedAt = revision + 500;
  const repaired = input({ ...feeds, asOf: resolvedAt, candlesAvailableAt: resolvedAt });
  expect(restore(repaired.snapshot, repaired.series).bars[3600].at(-1)).toMatchObject({
    availableAt: resolvedAt,
    endAt: start + 12 * hour,
  });
});

it('withholds different history and live values from the very same receipt', () => {
  const recent = spotInput(at);
  const mixed = [...candles.slice(0, -1), { ...candles.at(-1), high: 1700 }];
  const first = createStructureHistory()(recent.snapshot, recent.series, backfill(at, mixed));
  expect(first.bars[60].at(-1).startAt).toBe(candles.at(-2).time);
  expect(first.bars[3600].at(-1).endAt).toBe(start + 11 * hour);
});

it('orders BRTI corrections and observed gaps by the upstream receipt across cache hits and restart', () => {
  let observe = createStructureHistory();
  const priceInput = createChartPriceInput(hour);
  const older = { ...candles.at(-100), volume: null },
    sibling = { ...candles.at(-99), volume: null };
  const revised = { ...older, high: 5000 };
  const gap = (time, receivedAt) => ({ startAt: time, endAt: time + minute, receivedAt });
  const rows = (clock, minutes, coverage = []) => {
    const recent = priceInput({ sourceId: index, asOf: clock });
    return observe(recent.snapshot, recent.series, {
      [index]: { sourceId: index, minutes, coverage, availableAt: clock, receivedAt: clock },
    }).bars[60];
  };
  rows(at + 100, [older, sibling]);
  rows(at + 200, [
    { ...revised, receivedAt: at + 150 },
    { ...sibling, receivedAt: at + 150 },
  ]);
  const reassembled = rows(at + 300, [{ ...older, receivedAt: at }], [gap(sibling.time, at)]);
  expect(reassembled.find((bar) => bar.startAt === older.time)).toMatchObject({
    high: 5000,
    availableAt: at + 200,
  });
  expect(reassembled.find((bar) => bar.startAt === sibling.time).availableAt).toBe(at + 100);
  // A confirmed gap can arrive before the first price for its bucket.
  const absent = { ...candles.at(-97), volume: null };
  rows(at + 400, [], [gap(absent.time, at + 350)]);
  observe = createStructureHistory(observe.checkpoint());
  expect(
    rows(at + 500, [{ ...absent, receivedAt: at }]).find((bar) => bar.startAt === absent.time),
  ).toBeUndefined();
  expect(
    rows(at + 600, [{ ...absent, receivedAt: at + 700 }]).find(
      (bar) => bar.startAt === absent.time,
    ),
  ).toBeUndefined();
  expect(
    rows(at + 800, [{ ...absent, receivedAt: at + 650 }]).find(
      (bar) => bar.startAt === absent.time,
    ),
  ).toMatchObject({ close: absent.close, availableAt: at + 800 });
});

it('rejects truncated or inconsistent saved evidence as a unit before restoring any timeframe', () => {
  const first = createStructureHistory();
  expect(() => createStructureHistory(first.checkpoint())).not.toThrow();
  const recent = spotInput(at);
  first(recent.snapshot, recent.series, backfill(at));
  const save = () => JSON.parse(JSON.stringify(first.checkpoint()));
  const edits = [
    (data) => data.series.pop(),
    (data) => data.series[0].frames.pop(),
    (data) => data.series[0].frames[3].pop(),
    (data) => {
      data.series[0].frames[3][1][0] = data.series[0].frames[3][0][0];
    },
    (data) => {
      data.series[0].frames[3][0][1] = at + 1;
    },
    (data) => {
      data.series[0].frames[3][0][2] = at + 1;
    },
    (data) => {
      data.series[0].frames[3][0][4] = -1;
    },
    (data) => {
      data.series[0].sourceId = 'cf-brti';
    },
    (data) => {
      data.series.push(data.series[0]);
      data.seriesCount = 2;
    },
  ];
  for (const edit of edits) {
    const saved = save();
    edit(saved);
    expect(() => createStructureHistory(saved)).toThrow(
      'Invalid structure price history checkpoint',
    );
  }
});

it('retains a same-source historical page outside a cold live tail, including after restart', () => {
  const short = spotInput(at, candles.slice(-7));
  const first = createStructureHistory();
  const warmed = first(short.snapshot, short.series, backfill(at));
  expect(warmed.bars[3600]).toHaveLength(12);
  expect(warmed.bars[900]).toHaveLength(48);
  const old = createStructureHistory();
  const long = spotInput(at);
  old(long.snapshot, long.series, backfill(at));
  const resumed = createStructureHistory(old.checkpoint());
  const cutoff = at + 500;
  const fresh = spotInput(cutoff, candles.slice(-2));
  const restored = resumed(fresh.snapshot, fresh.series);
  expect(restored.bars[3600]).toHaveLength(12);
  expect(restored.bars[60].find((bar) => bar.startAt === candles.at(-30).time).availableAt).toBe(
    at,
  );
  expect(resumed.currentSnapshot(spot, 'original-recording')).toEqual(restored);
  const checkpoint = resumed.checkpoint();
  const reader = createStructureHistory(checkpoint);
  const detached = reader.currentSnapshot(spot, 'original-recording');
  detached.bars[60][0].high++;
  expect(reader.currentSnapshot(spot, 'original-recording')).toEqual(restored);
  expect(reader.currentSnapshot(index, 'original-recording')).toBeNull();
  expect(reader.checkpoint()).toEqual(checkpoint);
});

it('withholds a positively disputed minute on a first short live poll until a later receipt resolves it', () => {
  const input = createChartPriceInput(hour);
  const observe = createStructureHistory();
  const bad = candles.at(-3);
  const conflict = input({
    sourceId: spot,
    asOf: at,
    candlesAvailableAt: at,
    candles: [...candles.slice(-6), { ...bad, high: bad.high + 80 }],
  });
  const snapshot = observe(conflict.snapshot, conflict.series, backfill(at));
  expect(snapshot.bars[60].find((bar) => bar.startAt === bad.time)).toBeUndefined();
  expect(snapshot.bars[60].find((bar) => bar.startAt === candles.at(-30).time)).toBeDefined();
  expect(snapshot.bars[3600]).toHaveLength(11);
  const repairedAt = at + 2000;
  const repaired = input({
    sourceId: spot,
    asOf: repairedAt,
    candlesAvailableAt: repairedAt,
    candles: candles.slice(-6),
  });
  const recovered = observe(repaired.snapshot, repaired.series);
  expect(recovered.bars[3600]).toHaveLength(12);
  expect(recovered.bars[60].find((bar) => bar.startAt === bad.time).availableAt).toBe(repairedAt);
});

it('preserves cached coverage during an empty live poll but withdraws a formerly seen hole bracketed by live prices', () => {
  const history = createStructureHistory();
  const live = spotInput(at, candles.slice(-7));
  history(live.snapshot, live.series, backfill(at));
  const unavailable = spotInput(at + 300, []);
  expect(history(unavailable.snapshot, unavailable.series).bars[3600]).toHaveLength(12);
  const absent = candles.at(-3);
  const partial = spotInput(
    at + 500,
    candles.slice(-7).filter((row) => row !== absent),
  );
  const withheld = history(partial.snapshot, partial.series);
  expect(withheld.bars[60].find((bar) => bar.startAt === absent.time)).toBeUndefined();
  expect(withheld.bars[3600]).toHaveLength(11);
  const later = spotInput(at + 600, candles.slice(-7));
  expect(history(later.snapshot, later.series).bars[3600]).toHaveLength(12);
});

it('withdraws the correct BRTI minute for a disputed second exactly at its closing boundary', () => {
  const history = createStructureHistory(),
    priceInput = createChartPriceInput(hour);
  const minutes = candles.map(({ time }) => {
    const open = 100 + (time - start + 1000) / minute,
      close = 100 + (time - start + minute) / minute;
    return { time, open, low: open, high: close, close, volume: null };
  });
  const samples = Array.from({ length: 75 }, (_, i) => {
    const time = at - 1000 - (74 - i) * 1000;
    return { time, price: 100 + (time - start) / minute };
  });
  const run = (rows, cutoff) =>
    priceInput({
      sourceId: index,
      asOf: cutoff,
      benchmark: {
        source: 'CF Benchmarks BRTI',
        status: 'live',
        receivedAt: cutoff,
        samples: rows,
      },
      benchmarkAvailableAt: cutoff,
    });
  const conflict = run([...samples, { ...samples.at(-1), price: 9000 }], at);
  const changed = history(conflict.snapshot, conflict.series, {
    [index]: { sourceId: index, minutes, receivedAt: at, availableAt: at },
  });
  expect(changed.bars[3600]).toHaveLength(11);
  expect(changed.bars[60].at(-1).startAt).toBe(minutes.at(-2).time);
  const resolved = run(samples, at + 500);
  const fresh = history(resolved.snapshot, resolved.series);
  expect(fresh.bars[3600]).toHaveLength(12);
  expect(fresh.bars[60].at(-1)).toMatchObject({
    startAt: minutes.at(-1).time,
    availableAt: at + 500,
  });
});

it('honors the latest explicitly withdrawn minute when a separate direct parent bar has an intervening vintage', () => {
  const history = createStructureHistory();
  const initial = spotInput(at);
  history(initial.snapshot, initial.series, backfill(at));
  // A source can deliver one parent observation separately from its native minutes.
  const parentOnly = (cutoff) => {
    const input = spotInput(cutoff);
    return {
      ...input.snapshot,
      bars: Object.fromEntries(
        Object.entries(input.snapshot.bars).map(([interval, bars]) => [
          interval,
          Number(interval) === 900 ? bars : [],
        ]),
      ),
    };
  };
  const withdrawn = (time, receipt) => ({
    [spot]: {
      sourceId: spot,
      minutes: [],
      receivedAt: receipt,
      availableAt: receipt,
      coverage: [{ startAt: time, endAt: time + minute }],
    },
  });
  const lastParent = start + 12 * hour - 15 * minute;
  const first = at + 1000,
    second = at + 2000,
    third = at + 3000;
  history(parentOnly(first), initial.series, withdrawn(lastParent, first));
  const reread = history(parentOnly(second), initial.series);
  expect(reread.bars[900].at(-1).startAt).toBe(lastParent);
  const input = spotInput(third, []);
  const revised = history(input.snapshot, initial.series, withdrawn(lastParent + minute, third));
  expect(revised.bars[900].at(-1).startAt).toBe(lastParent - 15 * minute);
});
