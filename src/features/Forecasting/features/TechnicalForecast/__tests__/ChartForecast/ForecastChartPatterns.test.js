import { atHorizon, candleAt, minuteCandles, mirrorCandle, observeAt } from './helpers/chartPrices';

const doubleTop = [90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100, 97, 94];
const rectangle = Array.from({ length: 22 }, (_, index) =>
  candleAt(index < 4 ? 80 + index * 10 : 110 + (10 * Math.abs(((index - 4) % 6) - 3)) / 3, 0.1),
);
const issueEachBar = (rows) =>
  observeAt(
    rows,
    rows.map(({ receivedAt }) => receivedAt),
  );

it.each([
  ['double-top', 'bearish', -1],
  ['double-bottom', 'bullish', 1],
])(
  'issues the developing %s before the neckline and follows its confirmation and failure',
  (type, outlook, sign) => {
    const shapes = [...doubleTop, 89, 96].map((price) => candleAt(price));
    const rows = minuteCandles(sign === -1 ? shapes : shapes.map(mirrorCandle));
    const issues = issueEachBar(rows);
    const forecasts = issues.map((issue) => atHorizon(issue, 180));
    // At the second test of the outer level the close has returned to the prior extreme.
    // The neckline and every post-formation move are still in the future.
    const developing = forecasts[11];
    expect(rows[11].close).toBe(rows[5].close);
    expect(developing).toMatchObject({
      status: 'issued',
      outlook,
      primaryPattern: { type, state: 'developing', bias: outlook },
      directionalProbability: null,
    });
    expect(sign * developing.expectedDisplacement).toBeGreaterThan(0);
    expect(developing.expectedPrice).toBeCloseTo(rows[11].close + developing.expectedDisplacement);
    expect(developing.range.lower).toBeLessThanOrEqual(developing.expectedPrice);
    expect(developing.range.upper).toBeGreaterThanOrEqual(developing.expectedPrice);

    const confirmed = forecasts[14];
    expect(confirmed).toMatchObject({
      status: 'issued',
      outlook,
      primaryPattern: { type, state: 'confirmed', id: developing.primaryPattern.id },
    });
    expect(forecasts[15].primaryPattern?.id).not.toBe(developing.primaryPattern.id);
    const afterFailure = issues[15].timeframes.find((frame) => frame.intervalSeconds === 60);
    expect(afterFailure.formations).toContainEqual(
      expect.objectContaining({ id: developing.primaryPattern.id, type, state: 'failed' }),
    );
    expect(developing.primaryPattern.state).toBe('developing');
  },
);

it('withdraws a developing double top if the retest breaks above the first peak', () => {
  const rows = minuteCandles([...doubleTop.slice(0, 12), 104, 107].map((price) => candleAt(price)));
  const issues = issueEachBar(rows);
  const proposed = atHorizon(issues[11], 180);
  expect(proposed).toMatchObject({ outlook: 'bearish', primaryPattern: { type: 'double-top' } });
  const firstAdverseClose = issues[12].timeframes.find((frame) => frame.intervalSeconds === 60);
  expect(firstAdverseClose.formations).toContainEqual(
    expect.objectContaining({ id: proposed.primaryPattern.id, state: 'invalidated' }),
  );
  const afterBreak = atHorizon(issues.at(-1), 180);
  expect(afterBreak.primaryPattern?.id).not.toBe(proposed.primaryPattern.id);
});

it('withholds a developing reversal against strengthening momentum, then issues after the neckline breaks', () => {
  const advance = Array.from({ length: 34 }, (_, index) => 80 + index / 3);
  const prices = [...advance, ...doubleTop, 89];
  const rows = minuteCandles(prices.map((price) => candleAt(price)));
  const issues = issueEachBar(rows);
  const retest = atHorizon(issues[advance.length + 11], 180);
  expect(retest).toMatchObject({
    status: 'uncertain',
    outlook: 'uncertain',
    primaryPattern: { type: 'double-top', state: 'developing', bias: 'bearish' },
    expectedDisplacement: null,
    directionalProbability: null,
  });
  expect(retest.contradictoryEvidence).toEqual(
    expect.arrayContaining([expect.stringMatching(/MACD/), expect.stringMatching(/RSI/)]),
  );
  const broken = atHorizon(issues.at(-1), 180);
  expect(broken).toMatchObject({
    status: 'issued',
    outlook: 'bearish',
    primaryPattern: { id: retest.primaryPattern.id, state: 'confirmed' },
  });
  expect(broken.supportingEvidence).toContainEqual(expect.stringMatching(/breakdown|support/i));
  expect(broken.expectedDisplacement).toBeLessThan(0);
});

it('limits a developing reversal to the distance reachable in the requested time and the nearest price objective', () => {
  const rows = minuteCandles(doubleTop.slice(0, 12).map((price) => candleAt(price)));
  const issue = issueEachBar(rows).at(-1);
  const anchor = rows.at(-1).close;
  const near = atHorizon(issue, 60);
  const longer = atHorizon(issue, 180);
  for (const forecast of [near, longer]) {
    expect(forecast).toMatchObject({
      status: 'issued',
      outlook: 'bearish',
      primaryPattern: { type: 'double-top', state: 'developing' },
    });
    const {
      horizonLogScale,
      limitingPriceLevel,
      objectiveWithinHorizonScale,
      objectiveScaleSeconds,
    } = forecast.uncertainty;
    expect(limitingPriceLevel).toBeGreaterThan(0);
    expect(limitingPriceLevel).toBeLessThan(anchor);
    expect(forecast.expectedPrice).toBeGreaterThanOrEqual(limitingPriceLevel);
    expect(-Math.log(forecast.expectedPrice / anchor)).toBeLessThanOrEqual(horizonLogScale + 1e-12);
    expect(objectiveWithinHorizonScale).toBe(
      -Math.log(limitingPriceLevel / anchor) <= horizonLogScale,
    );
    expect(objectiveScaleSeconds).toBeGreaterThan(0);
  }
  expect(near.uncertainty.objectiveWithinHorizonScale).toBe(false);
  expect(near.uncertainty.objectiveScaleSeconds).toBeGreaterThan(near.horizonSeconds);
  expect(near.uncertainty.horizonLogScale).toBeLessThan(longer.uncertainty.horizonLogScale);
});

it('detects the failed breakout after price has returned inside the issued rectangle', () => {
  const rows = minuteCandles([...rectangle, [118, 125, 108, 123], candleAt(118), candleAt(108)]);
  const issues = issueEachBar(rows);
  const breakout = atHorizon(issues[22], 180);
  expect(breakout).toMatchObject({
    status: 'issued',
    outlook: 'bullish',
    primaryPattern: { state: 'confirmed' },
  });
  const returnInside = atHorizon(issues[23], 180);
  expect(returnInside).toMatchObject({
    status: 'issued',
    outlook: 'bearish',
    primaryPattern: { type: 'failed-continuation', state: 'formed' },
  });
  expect(returnInside.expectedPrice).toBeLessThan(rows[23].close);
  expect(breakout.primaryPattern.id).not.toBe(returnInside.primaryPattern.id);
});

it('issues a bullish scenario from rising triangle support before the first close above resistance', () => {
  const closes = [
    80, 90, 100, 110, 120, 116.7833, 113.8, 111.05, 114.2667, 117.25, 120, 117.4833, 115.2, 113.15,
    115.6667, 117.95,
  ];
  const rows = minuteCandles(closes.map((price) => candleAt(price, 0.1)));
  const forecast = atHorizon(issueEachBar(rows).at(-1), 60);
  expect(Math.max(...closes)).toBe(120);
  expect(closes[13]).toBeGreaterThan(closes[7]);
  expect(forecast).toMatchObject({
    status: 'issued',
    outlook: 'bullish',
    primaryPattern: { type: 'ascending-triangle', state: 'emerging', category: 'continuation' },
    directionalProbability: null,
  });
  expect(forecast.expectedPrice).toBeGreaterThan(closes.at(-1));
  expect(forecast.objectives.some((price) => price > 120)).toBe(true);
});

it('changes the magnitude of the same reversal when ordinary candle volume confirms the decline', () => {
  const candles = minuteCandles(
    Array.from({ length: 33 }, (_, index) => candleAt(100 + 5 * Math.sin(index * 0.67))),
  );
  const reviewVolume = (volume) => {
    const rows = candles.map((row, index) => (index < 28 ? row : { ...row, volume }));
    return atHorizon(observeAt(rows, [rows.at(-1).receivedAt])[0], 60);
  };
  const quiet = reviewVolume(0.1);
  const active = reviewVolume(10);
  expect(quiet).toMatchObject({
    status: 'issued',
    outlook: 'bearish',
    primaryPattern: { type: 'triple-top', state: 'formed' },
    projectionStrength: 'provisional',
  });
  expect(active).toMatchObject({
    status: 'issued',
    outlook: quiet.outlook,
    primaryPattern: { id: quiet.primaryPattern.id },
    projectionStrength: 'supported',
    directionalProbability: null,
  });
  expect(active.supportingEvidence).toContainEqual(expect.stringMatching(/OBV/));
  expect(active.expectedDisplacement).toBeLessThan(quiet.expectedDisplacement);
});

it('keeps a repeatedly bounded market neutral until there is directional evidence', () => {
  const shapes = [
    ...Array.from({ length: 6 }, () => [100, 105, 95, 100]),
    ...Array.from({ length: 8 }, () => [100, 101, 99, 100]),
  ];
  const rows = minuteCandles(shapes);
  const [first, later] = observeAt(rows, [rows[10].receivedAt, rows[13].receivedAt]);
  for (const issue of [first, later]) {
    const reading = atHorizon(issue, 180);
    expect(reading).toMatchObject({
      status: 'issued',
      outlook: 'neutral',
      expectedDisplacement: 0,
      expectedPrice: 100,
      directionalProbability: null,
    });
    expect(reading.primaryPattern).toMatchObject({ category: 'consolidation', bias: 'neutral' });
    expect(reading.range.lower).toBeLessThan(100);
    expect(reading.range.upper).toBeGreaterThan(100);
  }
});

it.each([
  [1, 'bullish'],
  [-1, 'bearish'],
])('retains a directional price trend through a neutral-body candle (%s)', (sign, outlook) => {
  const rows = minuteCandles(
    Array.from({ length: 28 }, (_, index) => candleAt(100 + sign * index)),
  );
  const [issue] = observeAt(rows, [rows.at(-1).receivedAt]);
  const forecast = atHorizon(issue, 180);
  expect(forecast).toMatchObject({ status: 'issued', outlook, directionalProbability: null });
  expect(sign * forecast.expectedDisplacement).toBeGreaterThan(0);
});
