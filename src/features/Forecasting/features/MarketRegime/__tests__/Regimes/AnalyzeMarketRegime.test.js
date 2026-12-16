import { pressureDefinition } from '@/features/MarketData/utils/marketPressure.utils';
import { analyzeMarketRegime } from '../../utils/marketRegime.utils';

const start = Date.UTC(2026, 10, 27);
const minute = 60_000;
const barAt = (index, close = 80_000, wick = 3) => ({
  startAt: start + index * minute,
  endAt: start + (index + 1) * minute,
  availableAt: start + (index + 1) * minute,
  open: close,
  close,
  high: close + wick,
  low: close - wick,
});
const buildBars = (count, build) => Array.from({ length: count }, (_, i) => build(i));
const rangeBar = (i) => barAt(i, 80_000 + [0, 12, 0, -12][i % 4]);
const risingBar = (i) => barAt(i, 80_000 + i * 8);
const analyze = (bars, options = {}) =>
  analyzeMarketRegime({ bars, cutoff: bars.at(-1).endAt, ...options });

it('requires fresh tests at both range edges and separates repeated rejection from noisy reversals', () => {
  const flat = analyze(buildBars(80, barAt));
  expect(flat.current).toMatchObject({ regime: 'transitional', range: null });
  const oldTests = buildBars(80, (i) => (i < 65 ? rangeBar(i) : barAt(i)));
  expect(analyze(oldTests).current.range).toBeNull();
  const bars = buildBars(95, (i) =>
    i < 80 ? rangeBar(i) : barAt(i, 80_000 + (i % 2 ? 6 : -6), 18 + (i % 5)),
  );
  const stable = analyze(bars, { cutoff: bars[79].endAt }).current;
  expect(stable).toMatchObject({
    regime: 'ranging',
    range: { support: 79_985, resistance: 80_015 },
    efficiency: 'low',
    choppiness: 'high',
  });
  expect(stable.range.lowTests).toBeGreaterThanOrEqual(2);
  expect(stable.range.highTests).toBeGreaterThanOrEqual(2);
  expect(stable.weights.rejection).toBeGreaterThan(1);
  expect(stable.weights.reversal).toBeGreaterThan(1);
  expect(stable.weights.breakout).toBeLessThan(1);
  const { current, transitions } = analyze(bars);
  expect(current).toMatchObject({ regime: 'choppy', range: null, patternReliability: 'low' });
  expect(current.weights.momentum).toBeLessThan(stable.weights.momentum);
  expect(transitions.at(-1)).toMatchObject({ from: 'Range', to: 'Choppy market' });
});

it('waits for trend entry and exit, then releases a fading trend despite lagging ADX', () => {
  const bars = buildBars(120, (i) => (i < 80 ? risingBar(i) : barAt(i, 80_000 + (159 - i) * 8)));
  const through = (index, config) => analyze(bars, { cutoff: bars[index].endAt, config }).current;
  const established = through(79);
  expect(established).toMatchObject({
    regime: 'bullish',
    trendStrength: 'strong',
    efficiency: 'high',
  });
  expect(established.weights.continuation).toBeGreaterThan(1);
  expect(established.weights.momentum).toBeGreaterThan(1);
  expect(established.weights.reversal).toBeLessThan(1);
  const fading = through(82);
  expect(fading).toMatchObject({ regime: 'bullish', exhaustion: true, pending: 'transitional' });
  expect(fading.confidence).toBeLessThan(established.confidence);
  expect(through(83).regime).toBe('transitional');
  expect(through(83, { exitBars: 3 }).regime).toBe('bullish');
  expect(through(90)).toMatchObject({ regime: 'transitional', pending: 'bearish', pendingBars: 2 });
  expect(through(90, { entryBars: 2 }).regime).toBe('bearish');
  expect(through(91).regime).toBe('bearish');
  const { current, transitions } = analyze(bars);
  expect(current.readings.minusDi).toBeGreaterThan(current.readings.plusDi);
  expect(transitions.map((entry) => entry.to)).toEqual([
    'Bullish trend',
    'Transition',
    'Bearish trend',
  ]);
});

it('uses only completed, available, unambiguous consecutive minutes at the requested cutoff', () => {
  const bars = buildBars(100, risingBar);
  const cutoff = bars[90].endAt;
  const lateConflict = { ...bars[80], high: 99_999, availableAt: cutoff + 1 };
  const earlier = analyze(bars.slice(0, 91));
  expect(analyze([...bars, lateConflict], { cutoff })).toEqual(earlier);
  expect(analyze([...bars, { ...lateConflict, availableAt: cutoff }], { cutoff })).toMatchObject({
    barCount: 10,
    current: null,
    transitions: [],
    levels: [],
    reason: 'insufficient_history',
  });
  const last = bars.at(-1);
  for (const change of [
    { availableAt: last.endAt + 1 },
    { receivedAt: last.endAt + 1 },
    { isComplete: false },
    { sourceId: 'bybit-btcusdt' },
    { low: last.close + 1 },
    { close: NaN },
  ]) {
    const stale = analyze([...bars.slice(0, -1), { ...last, ...change }]);
    expect(stale).toMatchObject({
      current: null,
      reason: 'stale_close',
      levels: [],
      transitions: [],
    });
  }
});

it('joins recorded Coinbase history to the current batch and withholds Supertrend after a gap', () => {
  const bars = buildBars(606, risingBar);
  const cutoff = bars.at(-1).endAt;
  const candles = bars.map(({ startAt, open, high, low, close }) => ({
    time: startAt,
    open,
    high,
    low,
    close,
    volume: 1,
  }));
  const history = {
    sourceId: 'coinbase-btc-usd',
    receivedAt: bars[549].endAt,
    availableAt: bars[549].endAt,
    minutes: candles.slice(0, 550),
  };
  const inspect = (batch) =>
    analyzeMarketRegime({
      marketData: {
        candles: candles.slice(550),
        candlesAvailableAt: cutoff,
        structureHistory: { [history.sourceId]: batch },
      },
      cutoff,
    });
  const full = inspect(history);
  expect(full.current).toMatchObject({ regime: 'bullish', volatility: 'low', barCount: 606 });
  expect(full.levels).toHaveLength(6);
  expect(full.levels[0]).toMatchObject({
    endAt: bars[600].endAt,
    availableAt: cutoff,
    side: 'bullish',
  });
  expect(full.levels.at(-1).price).toBe(full.current.readings.supertrend);
  for (const unavailable of [{ conflicts: [candles[549].time] }, { availableAt: cutoff + 1 }]) {
    expect(inspect({ ...history, ...unavailable })).toMatchObject({
      barCount: 56,
      current: { volatility: null, readings: { supertrend: null } },
      levels: [],
    });
  }
});

const breakdown = [...buildBars(222, rangeBar), barAt(222, 79_760, 10)];
const cutoff = breakdown.at(-1).endAt;
const bucket = (endAt) => ({
  startAt: endAt - 15_000,
  endAt,
  availableAt: endAt,
  buyBtc: 1,
  sellBtc: 9,
  baselineRmsBps: 2,
  moveBps: -12,
});
const spot = {
  definition: pressureDefinition,
  source: 'coinbase-btc-usd',
  capturedAt: cutoff,
  windows: [bucket(cutoff)],
};
const depth = { receivedAt: cutoff, eventAt: cutoff - 50, basisPoints: 10, bidBtc: 1, askBtc: 8 };
const derivatives = {
  source: 'bybit-linear',
  symbol: 'BTCUSDT',
  status: 'live',
  asOf: cutoff,
  quality: { available: true, lastTradeAt: cutoff - 100, lastLiquidationAt: cutoff - 500 },
  windows: { 60: { available: true, buyBtc: 1, sellBtc: 7, logReturn: -0.002 } },
};
const liquidations = {
  available: true,
  windows: { 60: { available: true, count: 3, longBtc: 7, shortBtc: 1 } },
};
const observeShock = (pressure) => analyze(breakdown, { pressure }).current;

it('accelerates a directional breakout and flags extreme volatility separately from a crisis', () => {
  const calm = analyze(buildBars(223, rangeBar), {
    pressure: { ...spot, depth, derivatives },
  }).current;
  expect(calm).toMatchObject({ regime: 'ranging', volatility: 'normal', crisis: false });
  const { current, transitions } = analyze(breakdown, { config: { entryBars: 8 } });
  expect(current).toMatchObject({
    regime: 'bearish',
    volatility: 'extreme',
    expansion: 'abnormal',
    breakout: true,
    sudden: true,
    crisis: false,
    pressureDirection: null,
  });
  expect(current.invalidationBuffer).toBeGreaterThan(calm.invalidationBuffer);
  expect(transitions.slice(-2)).toMatchObject([
    { endAt: cutoff, from: 'Range', to: 'Bearish trend' },
    { endAt: cutoff, from: 'normal volatility', to: 'extreme volatility' },
  ]);
  expect(observeShock(spot).crisis).toBe(false);
  const crisis = observeShock({ ...spot, depth, derivatives: { ...derivatives, liquidations } });
  expect(crisis).toMatchObject({
    regime: 'bearish',
    volatility: 'extreme',
    crisis: true,
    pressureDirection: 'bearish',
    patternReliability: 'low',
  });
  expect(crisis.crisisSources).toEqual(
    expect.arrayContaining([
      'Coinbase aggressive trades',
      'Coinbase order book',
      'Bybit futures trades',
      'Bybit liquidations',
    ]),
  );
  expect(crisis.weights.pressure).toBeGreaterThan(current.weights.pressure);
  expect(crisis.weights.continuation).toBeLessThan(current.weights.continuation);
  expect(crisis.invalidationBuffer).toBeGreaterThan(current.invalidationBuffer);
});

it('uses the latest eligible trade bucket and rejects stale, unavailable or contradictory corroboration', () => {
  const older = bucket(cutoff - 15_000);
  const quiet = { ...bucket(cutoff), moveBps: -2 };
  expect(observeShock({ ...spot, derivatives }).crisis).toBe(true);
  expect(observeShock({ ...spot, depth }).crisis).toBe(true);
  for (const changes of [
    { windows: [quiet, older] },
    { windows: [{ ...bucket(cutoff), availableAt: cutoff + 1 }] },
    { windows: [older], capturedAt: cutoff - 6_000, reason: 'Coinbase feed snapshot is stale.' },
    { capturedAt: cutoff + 1 },
    { derivatives: { ...derivatives, status: 'warming' } },
    { derivatives: { ...derivatives, asOf: cutoff + 1 } },
    { derivatives: { ...derivatives, quality: { available: true, lastTradeAt: cutoff - 30_000 } } },
    { derivatives: null, depth: { ...depth, receivedAt: cutoff - 20_000, eventAt: null } },
    { derivatives: null, depth: { ...depth, bidBtc: 10, askBtc: 1 } },
  ]) {
    expect(observeShock({ ...spot, derivatives, ...changes })).toMatchObject({
      crisis: false,
      crisisSources: [],
      pressureDirection: null,
      weights: { pressure: 0 },
    });
  }
});

it('requires a fresh liquidation report before giving it weight alongside futures pressure', () => {
  const bybit = { ...derivatives, liquidations };
  const pressure = { derivatives: bybit };
  expect(observeShock(pressure).crisis).toBe(true);
  for (const changes of [
    { quality: { ...bybit.quality, lastLiquidationAt: cutoff - 61_000 } },
    { quality: { ...bybit.quality, lastLiquidationAt: cutoff + 1 } },
    { windows: { 60: { ...bybit.windows[60], endAt: cutoff + 1 } } },
    {
      liquidations: {
        available: true,
        windows: { 60: { ...liquidations.windows[60], endAt: cutoff + 1 } },
      },
    },
    { liquidations: { ...liquidations, available: false } },
    { symbol: 'ETHUSDT' },
  ]) {
    expect(observeShock({ derivatives: { ...bybit, ...changes } }).crisis).toBe(false);
  }
});

it('dates a crisis to the corroborating receipt even if the last close was available earlier', () => {
  const capturedAt = cutoff + 12_000;
  const pressure = {
    ...spot,
    capturedAt,
    depth: { ...depth, receivedAt: capturedAt, eventAt: capturedAt },
  };
  const earlier = analyze(breakdown, { cutoff, pressure });
  expect(earlier.current.crisis).toBe(false);
  expect(analyze(breakdown, { cutoff: capturedAt, pressure }).current).toMatchObject({
    crisis: true,
    availableAt: capturedAt,
    endAt: cutoff,
  });
});
