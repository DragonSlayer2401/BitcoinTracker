import { getChartIndicators } from '@/features/MarketData/features/PriceChart/utils/chartIndicators.utils';
import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import { prepareStructureFrames } from '../../utils/marketStructure.utils';
import { analyzeTechnicalIndicators } from '../../utils/technicalIndicators.utils';

const start = Date.UTC(2026, 0, 1);
const minute = 60_000;
const native = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
const buildBars = (count, values = (i) => ({ close: 100 + i })) =>
  Array.from({ length: count }, (_, index) => {
    const { close, ...rest } = values(index);
    const startAt = start + index * minute;
    const endAt = startAt + minute;
    return {
      ...native,
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: null,
      connectionId: null,
      intervalSeconds: 60,
      startAt,
      endAt,
      boundary: '[start,end)',
      state: 'complete',
      reason: null,
      sampleCount: 1,
      expectedSampleCount: 1,
      firstEventAt: endAt,
      lastEventAt: endAt,
      availableAt: endAt,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1,
      volumeUnit: 'BTC',
      ...rest,
    };
  });

const inspect = (bars, series = native, cutoff = bars.at(-1).endAt) => {
  const snapshot = {
    schemaVersion: 'market-snapshot-v1',
    decisionAt: cutoff,
    provenance: 'synthetic-fixture',
    lookbackMs: 300 * minute,
    bars: Object.fromEntries(
      marketIntervals.map((seconds) => [
        seconds,
        seconds === 60 ? bars.map((bar) => ({ ...bar, revisionCutoff: cutoff })) : [],
      ]),
    ),
  };
  const { frames } = prepareStructureFrames(snapshot, series);
  return analyzeTechnicalIndicators(frames.find(({ frame }) => frame.intervalSeconds === 60));
};

const asChart = (bar) => ({
  time: bar.startAt,
  endTime: bar.endAt,
  source: 'coinbase',
  sampleUnit: 'minute candles',
  expectedSampleCount: 1,
  sampleCount: 1,
  volume: bar.volume,
  isComplete: bar.state === 'complete',
  open: bar.open,
  high: bar.high,
  low: bar.low,
  close: bar.close,
});

it('matches all six PriceChart outputs on each warmup boundary, including a fresh start after a gap', () => {
  const bars = buildBars(70, (i) => ({ close: 100 + Math.sin(i / 4) * 8 + i / 2 }));
  bars[34].state = 'partial';
  const expected = getChartIndicators(bars.map(asChart)).points;
  // Frozen pre-extraction PriceChart results at the first complete MACD signal
  // and after the partial bar forced a second warmup.
  for (const [index, fields] of [
    [
      33,
      [
        119.56133216822984, 114.54880533597137, 4.610453796639945, 2.6452105462598814,
        1.9652432503800634, 86.06068686179816,
      ],
    ],
    [
      69,
      [
        128.59681347180413, 127.77560033474379, 2.6592011770224815, 5.014893972960488,
        -2.3556927959380065, 42.308094651556765,
      ],
    ],
  ]) {
    for (const [position, name] of [
      'ema9',
      'ema21',
      'macd',
      'signal',
      'histogram',
      'rsi',
    ].entries()) {
      expect(expected[index][name]).toBeCloseTo(fields[position], 11);
    }
  }
  for (const count of [
    1, 8, 9, 14, 15, 20, 21, 25, 26, 32, 33, 34, 36, 44, 50, 56, 61, 68, 69, 70,
  ]) {
    const { features } = inspect(bars.slice(0, count));
    for (const name of ['ema9', 'ema21', 'macd', 'signal', 'histogram', 'rsi']) {
      expect(features[name].value).toBe(expected[count - 1][name]);
    }
  }
});

it('reproduces independent indicator values and leaves warmup distinct from measured zero', () => {
  const bars = buildBars(60);
  const features = inspect(bars).features;
  expect(features.awesomeOscillator.value).toBeCloseTo(14.5, 12);
  expect(features.atr.value).toBe(2);
  expect(features.plusDi.value).toBe(50);
  expect(features.minusDi.value).toBe(0);
  expect(features.adx.value).toBe(100);
  expect(features.bollingerBandwidth.value).toBeCloseTo((4 * Math.sqrt(399 / 12)) / 149.5, 12);
  const trailingKst = (index) =>
    [
      [10, 10, 1],
      [15, 10, 2],
      [20, 10, 3],
      [30, 15, 4],
    ].reduce((sum, [lag, period, weight]) => {
      let roc = 0;
      for (let k = index - period + 1; k <= index; k++) roc += (100 * lag) / (100 + k - lag);
      return sum + (weight * roc) / period;
    }, 0);
  expect(features.kst.value).toBeCloseTo(trailingKst(59), 10);
  expect(features.kstSignal.value).toBeCloseTo(
    Array.from({ length: 9 }, (_, i) => trailingKst(51 + i)).reduce((a, b) => a + b) / 9,
    10,
  );
  const returns = bars.slice(-5).map((bar, i) => Math.log(bar.close / bars.at(i - 6).close));
  const average = returns.reduce((a, b) => a + b) / 5;
  expect(features.realizedVolatility5.value).toBeCloseTo(
    Math.sqrt(returns.reduce((a, b) => a + (b - average) ** 2, 0) / 5),
    12,
  );
  for (const [field, count] of [
    ['atr', 15],
    ['adx', 28],
    ['awesomeOscillator', 34],
    ['kst', 45],
    ['kstSignal', 53],
  ]) {
    expect(inspect(bars.slice(0, count - 1)).features[field]).toMatchObject({
      value: null,
      reason: 'insufficient_history',
    });
    expect(inspect(bars.slice(0, count)).features[field].value).toEqual(expect.any(Number));
  }
  const flat = inspect(
    buildBars(85, () => ({ close: 100, high: 100, low: 100, volume: 0 })),
  ).features;
  expect(flat.rsi).toMatchObject({
    value: 50,
    percentile: 0.5,
    referenceCount: 60,
    persistence: 0,
  });
  for (const field of [
    'atr',
    'adx',
    'plusDi',
    'minusDi',
    'awesomeOscillator',
    'kst',
    'bollingerBandwidth',
    'realizedVolatility30',
    'obv',
  ]) {
    expect(flat[field].value).toBe(0);
  }
  expect(flat.relativeVolume5To30).toMatchObject({ value: null, reason: 'zero_volume_baseline' });
});

it('measures BTC volume, restarts OBV on a gap and withholds volume on the BRTI index', () => {
  const bars = buildBars(65, (i) => ({ close: 100 + i, volume: i < 60 ? 1 : 6 }));
  const features = inspect(bars).features;
  expect(features.relativeVolume5To30.value).toBeCloseTo(6 / (55 / 30));
  expect(features.relativeVolume5To120.value).toBeCloseTo(6 / (90 / 65));
  expect(features.obv).toMatchObject({ value: 89, change: 6, persistence: 64 });
  const badVolume = bars.map((bar, i) => (i === 61 ? { ...bar, volumeUnit: 'USD' } : bar));
  expect(inspect(badVolume).features.obv).toMatchObject({ value: 12, sampleBars: 3 });
  const overflowingVolume = buildBars(5, (i) => ({ close: 100 + i, volume: i < 3 ? 1e308 : 1 }));
  expect(inspect(overflowingVolume).features.obv).toMatchObject({
    value: null,
    reason: 'non_finite_indicator',
  });
  const index = { sourceId: 'cf-brti', construction: 'index-seconds' };
  const indexBars = bars.map((bar) => ({
    ...bar,
    ...index,
    instrument: 'BRTI',
    boundary: '(start,end]',
    sampleCount: 60,
    expectedSampleCount: 60,
    firstEventAt: bar.startAt + 1000,
  }));
  const brti = inspect(indexBars, index).features;
  for (const name of ['relativeVolume5To30', 'relativeVolume5To120', 'obv']) {
    expect(brti[name]).toMatchObject({ value: null, reason: 'source_has_no_volume' });
  }
  expect(brti.rsi.value).toBe(100);
});

it.each([
  ['low', 'regular', 'bullish', 42, 36, 1],
  ['low', 'hidden', 'bullish', 36, 42, -1],
  ['high', 'regular', 'bearish', 161, 168, -1],
  ['high', 'hidden', 'bearish', 168, 161, 1],
])(
  'timestamps %s %s %s divergence at the later RSI and price evidence',
  (kind, type, bias, first, second, trend) => {
    const bars = buildBars(28, (index) => ({
      close: 100 + (index <= 18 ? 18 - index : index - 18) * trend,
      low: 50,
      high: 150,
      ...(index === 18 ? { [kind]: first } : index === 24 ? { [kind]: second } : {}),
    }));
    expect(inspect(bars.slice(0, 26)).divergences).toEqual([]);
    const late = bars.at(-1).endAt;
    const revised = bars.map((bar, i) => (i === 0 ? { ...bar, availableAt: late } : bar));
    const { divergences, divergenceComparisons } = inspect(revised);
    expect(divergenceComparisons[kind]).toMatchObject({ available: true, reason: null, type });
    expect(divergences).toHaveLength(1);
    expect(divergences[0]).toMatchObject({
      type,
      direction: bias,
      kind,
      previousPrice: first,
      price: second,
      pivotAt: bars[24].startAt,
      confirmedAt: bars[26].endAt,
      availableAt: late,
      barsSinceConfirmation: 1,
    });
  },
);

it('distinguishes absent pivot pairs, unwarmed RSI and an observed pair with no divergence', () => {
  const bars = buildBars(29, (i) => ({
    close: 100,
    low: i === 3 || i === 18 || i === 24 ? 70 - i : 80,
    high: 120,
  }));
  expect(inspect(bars.slice(0, 8)).divergenceComparisons.low).toEqual({
    available: false,
    reason: 'insufficient_confirmed_pivots',
  });
  expect(inspect(bars.slice(0, 22)).divergenceComparisons.low).toMatchObject({
    available: false,
    reason: 'missing_pivot_rsi',
    previousRsi: null,
    rsi: 50,
  });
  const eligible = inspect(bars);
  expect(eligible.divergenceComparisons.low).toMatchObject({
    available: true,
    reason: null,
    type: 'none',
    previousRsi: 50,
    rsi: 50,
  });
  expect(eligible.divergences).toEqual([]);
});

it('identifies a weakening bullish histogram before the bearish signal cross and ranks against strictly earlier observations', () => {
  const bars = buildBars(78, (i) => ({
    close: i < 56 ? 100 + (i * i) / 25 : 100 + (55 * 55) / 25 + (i - 55) * 0.1,
  }));
  const observations = bars.slice(55).map((bar) => inspect(bars, native, bar.endAt));
  const fading = observations.find(
    (observation) => observation.momentum.histogramExhaustion === 'bullish-momentum-fading',
  );
  expect(fading.features.histogram).toMatchObject({
    change: expect.any(Number),
    crossover: 'none',
  });
  expect(fading.features.histogram.change).toBeLessThan(0);
  expect(fading.features.histogram.value).toBeGreaterThan(0);
  expect(
    observations.find((observation) => observation.features.histogram.crossover === 'bearish')
      .barEndAt,
  ).toBeGreaterThan(fading.barEndAt);
  const rising = inspect(buildBars(60)).features.ema9;
  expect(rising).toMatchObject({
    value: 155,
    change: 1,
    acceleration: 0,
    persistence: 51,
    percentile: 1,
    referenceCount: 51,
  });
  const prior = inspect(bars.slice(0, 56));
  expect(observations[0]).toEqual(prior);
});
