import { createChartPriceInput, prepareChartPriceInput } from '../../utils/chartPriceInput.utils';
import { createChartPatternTracker } from '../../utils/chartPatterns.utils';

const start = Date.UTC(2026, 0, 6);
const minute = 60_000;
const spot = 'coinbase-btc-usd';
const candle = (i, open, high = open + 0.1, low = open - 0.1, close = open) => ({
  time: start + i * minute,
  open,
  high,
  low,
  close,
  volume: 5,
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
  const input = {
    asOf: at,
    candles: [candle(0, 180)],
    candlesAvailableAt: at,
  };
  const original = prepareChartPriceInput(input);
  expect(original.series.sourceId).toBe(spot);
  expect(original.snapshot.bars[60][0]).toMatchObject({ close: 180, volume: 5 });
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
  expect(prepareChartPriceInput({ ...input, sourceId: 'unsupported' }).reason).toBe(
    'unsupported_chart_source',
  );
});

it('isolates a mixed recording and rejects explicitly mismatched live and recorded prices', () => {
  const asOf = start + minute;
  const current = candle(0, 153);
  const foreign = { ...candle(0, 940), source: 'foreign-venue' };
  const valid = { asOf, candlesAvailableAt: asOf, candles: [current] };
  const original = prepareChartPriceInput(valid);
  expect(prepareChartPriceInput({ ...valid, candles: [foreign, current] })).toEqual(original);
  expect(prepareChartPriceInput({ ...valid, source: 'foreign-venue' }).anchor).toBeNull();
  expect(
    prepareChartPriceInput({ ...valid, candles: [{ ...current, product: 'ETH-USD' }] }).anchor,
  ).toBeNull();

  const snapshot = original.snapshot;
  const foreignBar = { ...snapshot.bars[60][0], sourceId: 'foreign-venue', close: 940 };
  const withForeign = {
    ...snapshot,
    anchor: { sourceId: 'foreign-venue', price: 940 },
    observations: [{ ...foreign, price: 940 }],
    bars: { ...snapshot.bars, 60: [foreignBar, ...snapshot.bars[60]] },
  };
  expect(prepareChartPriceInput(withForeign)).toEqual(original);
  expect(prepareChartPriceInput({ ...withForeign, sourceId: 'foreign-venue' }).anchor).toBeNull();
  expect(
    prepareChartPriceInput({ ...withForeign, bars: { ...snapshot.bars, 60: [foreignBar] } }).anchor,
  ).toBeNull();
  expect(
    prepareChartPriceInput({
      ...withForeign,
      bars: { ...snapshot.bars, 60: [{ ...snapshot.bars[60][0], source: 'foreign-venue' }] },
    }).anchor,
  ).toBeNull();

  const history = {
    [spot]: { sourceId: spot, receivedAt: asOf, availableAt: asOf, minutes: [foreign] },
  };
  expect(createChartPriceInput()({ ...valid, candles: [] }, history).anchor).toBeNull();
  expect(
    createChartPriceInput()(
      { ...valid, candles: [] },
      { [spot]: { ...history[spot], minutes: [current] } },
    ).anchor.price,
  ).toBe(153);
});
