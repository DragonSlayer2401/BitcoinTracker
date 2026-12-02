import { createChartPriceInput, prepareChartPriceInput } from '../../utils/chartPriceInput.utils';
import { createChartPatternTracker } from '../../utils/chartPatterns.utils';

const start = Date.UTC(2026, 0, 6);
const minute = 60_000;
const spot = 'coinbase-btc-usd';
const index = 'cf-brti';
const candle = (i, open, high = open + 0.1, low = open - 0.1, close = open) => ({
  time: start + i * minute,
  open,
  high,
  low,
  close,
  volume: 5,
});
const benchmark = (samples, receivedAt) => ({
  source: 'CF Benchmarks BRTI',
  status: 'live',
  available: true,
  receivedAt,
  samples,
});

it('preserves closed bar receipts and a developing pattern across overlapping REST histories', () => {
  const prepare = createChartPriceInput();
  const tracker = createChartPatternTracker({ sourceId: spot, construction: 'native-minutes' });
  const candles = Array.from({ length: 22 }, (_, i) =>
    candle(i, i < 4 ? 80 + i * 10 : 110 + (10 * Math.abs(((i - 4) % 6) - 3)) / 3),
  );
  candles.push(candle(22, 118, 125, 108, 123));
  const patterns = candles.map((_, i) => {
    const asOf = start + (i + 1) * minute + 200;
    const { snapshot, anchor } = prepare({
      asOf,
      candles: candles.slice(0, i + 1),
      candlesAvailableAt: asOf,
    });
    expect(snapshot.bars[60][0].availableAt).toBe(start + minute + 200);
    expect(snapshot.bars[5]).toEqual([]);
    expect(anchor.eventAt).toBe(asOf - 200);
    return tracker
      .observe(snapshot)
      .formations.find(
        (pattern) =>
          pattern.intervalSeconds === 60 &&
          pattern.anchorAt === start + 4 * minute &&
          pattern.type === 'rectangle-continuation',
      );
  });
  expect([patterns[18].state, patterns[21].state, patterns[22].state]).toEqual([
    'developing',
    'formed',
    'confirmed',
  ]);
  expect(patterns[22].id).toBe(patterns[18].id);
  expect(patterns[18].firstDetectedAt).toBe(start + 16 * minute + 200);
});

it('admits a late correction at receipt and never matures a forming candle from an old poll', () => {
  const prepare = createChartPriceInput();
  const candles = [candle(0, 100), candle(1, 160)];
  const receivedAt = start + minute + 200;
  const before = prepare({
    asOf: receivedAt - 1,
    sourceId: spot,
    candles,
    candlesAvailableAt: receivedAt,
  });
  expect(before.anchor).toBeNull();
  const original = prepare({
    asOf: receivedAt,
    sourceId: spot,
    candles,
    candlesAvailableAt: receivedAt,
  });
  const later = start + 2 * minute + 5100;
  const stale = prepare({ asOf: later, sourceId: spot, candles, candlesAvailableAt: receivedAt });
  expect(stale.anchor).toBeNull();
  expect(stale.reason).toBe('stale_chart_price');
  expect(stale.snapshot.bars[60]).toHaveLength(1);
  const corrected = prepare({
    asOf: later + 10,
    sourceId: spot,
    candles: [candle(0, 101), candles[1]],
    candlesAvailableAt: later + 10,
  });
  expect(original.snapshot.bars[60][0]).toMatchObject({ close: 100, availableAt: receivedAt });
  expect(corrected.snapshot.bars[60][0]).toMatchObject({ close: 101, availableAt: later + 10 });
  expect(corrected.anchor.price).toBe(160);
  expect(prepare({ asOf: receivedAt }).reason).toBe('out_of_order_chart_cutoff');
});

it('projects one homogeneous series and ignores contract, flow, book and snapshot identity', () => {
  const at = start + minute + 100;
  const seconds = Array.from({ length: 60 }, (_, i) => ({
    time: start + (i + 1) * 1000,
    price: 100 + i,
  }));
  const input = {
    asOf: at,
    benchmark: benchmark(seconds, at),
    benchmarkAvailableAt: at,
    candles: [candle(0, 180)],
    candlesAvailableAt: at,
  };
  const original = prepareChartPriceInput(input);
  expect(original.series.sourceId).toBe(index);
  expect(original.snapshot.bars[60][0]).toMatchObject({ close: 159, volume: null });
  const projected = prepareChartPriceInput({
    snapshot: {
      ...original.snapshot,
      quality: { reason: 'missing pressure' },
      anchor: { price: 1 },
      snapshotId: 'other',
      bars: {
        ...original.snapshot.bars,
        60: original.snapshot.bars[60].map((bar) => ({ ...bar, target: 1, imbalance: -1 })),
      },
    },
  });
  expect(projected).toEqual(original);
  const native = prepareChartPriceInput({ ...input, sourceId: spot });
  expect(native.anchor).toEqual({ price: 180, eventAt: start + minute, availableAt: at });
  expect(native.snapshot.bars[60][0]).toMatchObject({
    sourceId: spot,
    volume: 5,
    volumeUnit: 'BTC',
  });
  expect(native.snapshot.bars[30]).toEqual([]);
  const missing = prepareChartPriceInput({ ...input, benchmark: benchmark(seconds.slice(-1), at) });
  expect(missing.series.sourceId).toBe(spot);
});

it('keeps index repolls, missing seconds, duplicate conflicts and genuine revisions distinct', () => {
  const prepare = createChartPriceInput();
  const at = start + 10_000;
  const samples = Array.from({ length: 10 }, (_, i) => ({
    time: start + (i + 1) * 1000,
    price: 100 + i,
  }));
  const poll = (rows, asOf) =>
    prepare({
      sourceId: index,
      asOf,
      benchmark: benchmark(rows, asOf),
      benchmarkAvailableAt: asOf,
    });
  const original = poll(samples, at);
  expect(poll(samples, at + 250).snapshot.bars[5].map((bar) => bar.availableAt)).toEqual([at, at]);
  const correction = poll([{ ...samples[0], price: 110 }, ...samples.slice(1)], at + 500);
  expect(correction.snapshot.bars[5].map((bar) => bar.availableAt)).toEqual([at + 500, at]);
  expect(original.snapshot.bars[5][0].open).toBe(100);
  const conflict = poll([...samples, { ...samples[9], price: 900 }], at + 1000);
  expect(conflict.snapshot.bars[5]).toHaveLength(1);
  expect(conflict.snapshot.bars[5][0].endAt).toBe(start + 5000);
});

it('uses warmed native spot when index has a fresh bar but insufficient contiguous history', () => {
  const at = start + 8 * minute;
  const seconds = Array.from({ length: 5 }, (_, i) => ({
    time: at - (4 - i) * 1000,
    price: 105 + i,
  }));
  const inputs = {
    asOf: at,
    benchmark: benchmark(seconds, at),
    benchmarkAvailableAt: at,
    candles: Array.from({ length: 8 }, (_, i) => candle(i, 170 + i)),
    candlesAvailableAt: at,
  };
  expect(prepareChartPriceInput(inputs).series.sourceId).toBe(spot);
  expect(prepareChartPriceInput({ ...inputs, sourceId: index }).anchor.price).toBe(109);
  const sparseSpot = { ...inputs, candles: inputs.candles.filter((_, i) => i !== 3) };
  expect(prepareChartPriceInput(sparseSpot).series.sourceId).toBe(index);
});

it('requires causal index reference observations after an index interruption and rejects unresolved latest prices', () => {
  const close = start + minute;
  const cutoff = close + 2200;
  const samples = Array.from({ length: 60 }, (_, i) => ({
    time: start + (i + 1) * 1000,
    price: 150 + i,
  }));
  const series = prepareChartPriceInput({
    asOf: cutoff,
    benchmark: benchmark(samples, close),
    benchmarkAvailableAt: close,
  });
  const ref = {
    kind: 'reference',
    sourceId: index,
    instrument: 'BRTI',
    currency: 'USD',
    eventAt: close + 1000,
    receivedAt: close + 1100,
    availableAt: close + 1200,
    price: 224,
  };
  const gap = {
    ...ref,
    kind: 'gap',
    eventAt: close + 100,
    receivedAt: close + 100,
    availableAt: close + 150,
    reason: 'feed_unavailable',
  };
  const inspect = (rows) =>
    prepareChartPriceInput({
      sourceId: index,
      snapshot: { ...series.snapshot, observations: rows },
    });
  expect(inspect([gap]).reason).toBe('chart_reference_gap');
  expect(inspect([{ ...gap, sourceId: 'bybit-btcusdt' }]).anchor.price).toBe(209);
  expect(inspect([gap, { ...ref, receivedAt: cutoff + 100 }]).reason).toBe('chart_reference_gap');
  expect(inspect([gap, ref]).anchor.price).toBe(224);
  expect(inspect([ref, { ...ref, price: 208 }]).reason).toBe('conflicting_chart_reference');
  expect(inspect([{ ...ref, price: 208 }, ref]).anchor).toBeNull();
});
