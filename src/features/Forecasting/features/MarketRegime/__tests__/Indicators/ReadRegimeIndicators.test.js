import { createRegimeIndicators } from '../../utils/regimeIndicators.utils';

const barAt = (index, close = 100 + index, halfRange = 1) => ({
  startAt: (index + 1) * 60_000,
  endAt: (index + 2) * 60_000,
  availableAt: (index + 2) * 60_000,
  open: close,
  high: close + halfRange,
  low: close - halfRange,
  close,
});

const scan = (count, build = (i) => barAt(i), rules) => {
  const read = createRegimeIndicators(rules);
  return Array.from({ length: count }, (_, i) => read(build(i)));
};

it('warms each measure independently and agrees with the existing Wilder and Bollinger values', () => {
  const rows = scan(200);
  expect(rows[7].erFast).toBeNull();
  expect(rows[8].erFast).toBe(1);
  expect(rows[13]).toMatchObject({ atr: null, chop: null, plusDi: null });
  expect(rows[14]).toMatchObject({ atr: 2, plusDi: 50, minusDi: 0 });
  expect(rows[14].chop).toBeCloseTo((100 * Math.log(28 / 15)) / Math.log(14), 12);
  expect(rows[18].bandwidth).toBeNull();
  expect(rows[19].bandwidth).toBeCloseTo((4 * Math.sqrt(399 / 12)) / 109.5, 12);
  expect(rows[26].adx).toBeNull();
  expect(rows[27].adx).toBe(100);
  expect(rows[29].erSlow).toBeNull();
  expect(rows[30].erSlow).toBe(1);
  expect(rows[193].atrPercentile).toBeNull();
  expect(rows[194]).toMatchObject({ normalizedAtr: 2 / 294, atrPercentile: 0 });
  expect(rows[198].bandwidthPercentile).toBeNull();
  expect(rows[199].bandwidthPercentile).toBe(0);
});

it('distinguishes an efficient recent move from the longer path and counts true ranges across gaps in price', () => {
  const closes = [100, 104, 102, 103, 104];
  const rules = { erFastPeriod: 2, erSlowPeriod: 4, chopPeriod: 4, adxPeriod: 2, atrPeriod: 3 };
  const rows = scan(5, (i) => barAt(i, closes[i]), rules);
  // True ranges are 5, 3, 2, 2. The high/low window runs from 101 to 105.
  expect(rows[2]).toMatchObject({ atr: null, plusDi: 50, minusDi: 25 });
  expect(rows[3].atr).toBeCloseTo(10 / 3, 12);
  expect(rows[4]).toMatchObject({ erFast: 1, erSlow: 0.5 });
  expect(rows[4].chop).toBeCloseTo((100 * Math.log(3)) / Math.log(4), 12);
});

it('ranks against exactly the preceding readings, including ties, and forgets expired extremes', () => {
  const widths = [1, 2, 3, 4, 5, 5, 5, 5, 1];
  const rows = scan(9, (i) => barAt(i, 100, widths[i]), {
    atrPeriod: 2,
    percentilePeriod: 3,
  });
  expect(rows[4].atrPercentile).toBeNull();
  expect(rows[5].atrPercentile).toBe(1);
  expect(rows[8].atrPercentile).toBe(0);
  const flat = scan(11, (i) => barAt(i, 100), { atrPeriod: 2, percentilePeriod: 3 });
  expect(flat[5].atrPercentile).toBe(0.5);
  const falling = scan(30, (i) => barAt(i, 100 - i), { percentilePeriod: 3 });
  expect(falling.at(-1)).toMatchObject({
    atr: 2,
    atrPercentile: 1,
    bandwidthPercentile: 1,
    plusDi: 0,
    minusDi: 50,
    adx: 100,
  });
});

it('uses the stabilized trailing Supertrend bands, flips only on a close through the band, and resets duration', () => {
  const read = createRegimeIndicators();
  const initial = Array.from({ length: 601 }, (_, i) => read(barAt(i)));
  expect(initial[599]).toMatchObject({ supertrend: null, supertrendSide: null });
  expect(initial[600]).toMatchObject({
    supertrend: 696,
    supertrendSide: 'bullish',
    supertrendBars: 296,
  });
  expect(read(barAt(601, 696))).toMatchObject({ supertrendSide: 'bullish', supertrend: 696 });
  const down = read(barAt(602, 695));
  expect(down).toMatchObject({ supertrendSide: 'bearish', supertrendBars: 1 });
  // The first bar after warm-up covers a $5 true range, followed by a $2 range.
  expect(down.supertrend).toBeCloseTo(695 + 2 * (2 + (3 / 300) * (299 / 300)), 12);
  expect(read(barAt(603, 697))).toMatchObject({ supertrend: down.supertrend, supertrendBars: 2 });
  expect(read(barAt(604, 701))).toMatchObject({ supertrendSide: 'bullish', supertrendBars: 1 });
});

it('keeps undefined ratios and constant returns out of the evidence', () => {
  const flat = scan(601, (i) => barAt(i, 100, 0)).at(-1);
  expect(flat).toMatchObject({
    erFast: 0,
    erSlow: 0,
    chop: null,
    atr: 0,
    atrPercentile: 0.5,
    bandwidth: 0,
    bandwidthPercentile: 0.5,
    adx: 0,
    supertrend: null,
    persistence: 'indeterminate',
  });
  const geometric = scan(181, (i) => barAt(i, 100 * 1.0001 ** i)).at(-1);
  for (const row of [...flat.autocorrelation, ...geometric.autocorrelation])
    expect(row).toMatchObject({ value: null, significant: false });
});

// A seeded moving-average process with a negative correlation at exactly one lag.
const getLaggedSeries = (lag, rules) => {
  let seed = 1;
  const shocks = Array.from({ length: 182 }, () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.0005;
  });
  let close = 100;
  return scan(
    181,
    (i) => {
      if (i) close *= Math.exp(shocks[i + 1] - shocks[i + 1 - lag]);
      return barAt(i, close);
    },
    rules,
  );
};

it('requires a reliable lag beyond one minute in both rolling log-return windows', () => {
  const rows = getLaggedSeries(2);
  expect(rows[59].autocorrelation).toEqual([]);
  expect(rows[60].autocorrelation).toHaveLength(4);
  expect(rows[179].persistence).toBeNull();
  const last = rows[180];
  expect(last.persistence).toBe('negative');
  const reliable = last.autocorrelation.filter((row) => row.significant);
  expect(reliable).toMatchObject([
    { lag: 2, window: 60, pairs: 58 },
    { lag: 2, window: 180, pairs: 178 },
  ]);
  expect(reliable[0].value).toBeCloseTo(-0.538, 3);
  expect(reliable[1].value).toBeCloseTo(-0.544, 3);
  expect(last.autocorrelation[2].standardError).toBeGreaterThan(1 / Math.sqrt(55 - 3));
  expect(scan(181).at(-1).persistence).toBe('positive');
});

it('rejects isolated one-minute bounce, contradictory lags and estimates below the pair or effect floor', () => {
  const bounce = getLaggedSeries(1).at(-1);
  expect(bounce.autocorrelation.filter((row) => row.significant)).toMatchObject([
    { lag: 1 },
    { lag: 1 },
  ]);
  expect(bounce.persistence).toBe('indeterminate');
  expect(scan(181, (i) => barAt(i, 100 + (i % 2))).at(-1).persistence).toBe('indeterminate');
  for (const rules of [
    { minimumPairs: 60 },
    { minimumCorrelation: 0.6 },
    { significanceAlpha: 0.00001 },
  ])
    expect(getLaggedSeries(2, rules).at(-1).persistence).toBe('indeterminate');
});

it('rejects invalid periods, duplicate windows and untestable lags before starting', () => {
  for (const rules of [
    { atrPeriod: 0 },
    { chopPeriod: 1 },
    { returnWindows: [60, 60] },
    { returnLags: [1, 60] },
    { significanceAlpha: NaN },
  ])
    expect(() => createRegimeIndicators(rules)).toThrow(RangeError);
});
