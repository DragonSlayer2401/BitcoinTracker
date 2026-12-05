import { marketStart } from '../helpers/openingFixtures';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { createNextRoundComparison } from '../../utils/nextRoundCandidate.utils';

const minute = 60_000;
const round = getOpeningRound(marketStart);
const cutoff = round.startsAt - minute;
const spot = 'coinbase-btc-usd';
const foreign = 'other-feed';
const compare = (marketData, at = cutoff) => createNextRoundComparison(round, at, { marketData });
const candleSeries = (slope, period) => {
  const price = (i) => 50_000 + i * slope + 15 * Math.sin(i / period);
  return Array.from({ length: 120 }, (_, i) => {
    const open = price(i - 1);
    const close = price(i);
    return {
      time: cutoff - (120 - i) * minute,
      open,
      high: Math.max(open, close) + 2,
      low: Math.min(open, close) - 2,
      close,
      volume: 2,
    };
  });
};
const spotFeed = (candles) => ({ candles, candlesAvailableAt: cutoff });
const history = (sourceId, minutes, at = cutoff) => ({
  [sourceId]: { sourceId, minutes, receivedAt: at, availableAt: at },
});

it.each([
  [7, 'bullish', 'UP', 'DOWN'],
  [15, 'bearish', 'DOWN', 'UP'],
])(
  'uses the %s-period price series to compare opposite path and %s outlook on one cutoff',
  (period, outlook, side, path) => {
    const pair = compare(spotFeed(candleSeries(0, period)));
    expect(pair).toMatchObject({
      schemaVersion: 'next-round-comparison-v1',
      decisionAt: cutoff,
      roundKey: round.key,
      zoneDominancePoints: 18,
      incumbent: { sourceId: spot, rule: 'primary_path_trend', side: path },
      candidate: {
        sourceId: spot,
        outlook,
        side,
        shortTermDirection: path,
        longerTrend: 'neutral',
        usableCandleCount: 7,
        lastCandleEndAt: marketStart - 15 * minute,
        candlesAvailableAt: cutoff,
        lookbackMs: 119 * minute,
        rule: 'directional_round_outlook',
      },
    });
    expect(Object.isFrozen(pair.candidate)).toBe(true);
  },
);

it('uses a path with longer trend support and falls back to observed prices when that support is missing', () => {
  expect(compare(spotFeed(candleSeries(1, 6))).candidate).toMatchObject({
    outlook: 'uncertain',
    longerTrend: 'bullish',
    shortTermDirection: 'UP',
    rule: 'trend_supported_path',
    side: 'UP',
  });
  const candles = candleSeries(1, 13);
  for (const [rows, usableCandleCount, longerTrend] of [
    [candles, 7, 'bullish'],
    [candles.slice(-60), 3, 'uncertain'],
  ]) {
    expect(compare(spotFeed(rows)).candidate).toMatchObject({
      outlook: 'neutral',
      longerTrend,
      usableCandleCount,
      shortTermDirection: 'DOWN',
      rule: 'observed_price_trend',
      side: 'UP',
    });
  }
});

it('admits only a contiguous tail of native minutes received by this cutoff, including a late pre-open retry', () => {
  const candles = candleSeries(1, 6);
  const feed = spotFeed(candles.slice(-14));
  const withHistory = (minutes, at = cutoff) => ({
    ...feed,
    structureHistory: history(spot, minutes, at),
  });
  const beforeHistory = compare(feed);
  expect(beforeHistory.candidate.usableCandleCount).toBe(0);
  expect(compare(withHistory(candles, cutoff + 1))).toEqual(beforeHistory);
  expect(compare({ ...feed, structureHistory: history(foreign, candles) })).toEqual(beforeHistory);
  expect(compare(withHistory(candles)).candidate.usableCandleCount).toBe(7);
  expect(compare(withHistory(candles), marketStart - 1).candidate).toMatchObject({
    usableCandleCount: 7,
    lookbackMs: 120 * minute,
  });
  const gapAt = marketStart - 46 * minute;
  for (const invalidMinute of [
    { receivedAt: cutoff + 1 },
    { availableAt: cutoff + 1 },
    { sourceId: foreign },
  ]) {
    const incomplete = candles.map((row) =>
      row.time === gapAt ? { ...row, ...invalidMinute } : row,
    );
    expect(compare(withHistory(incomplete)).candidate).toMatchObject({
      longerTrend: 'uncertain',
      usableCandleCount: 2,
    });
  }
  const withoutLatest = candles.filter((row) => row.time !== marketStart - 16 * minute);
  expect(compare(withHistory(withoutLatest)).candidate.usableCandleCount).toBe(0);
  expect(compare(withHistory(candles), marketStart)).toBeNull();
});

it('preserves the native candle body, a flat single observation and startup without prices', () => {
  const candle = candleSeries(-1, 2).at(-1);
  expect(
    compare(spotFeed([{ ...candle, open: candle.high, close: candle.low }])).candidate,
  ).toMatchObject({
    side: 'DOWN',
    rule: 'observed_candle_body',
    usableCandleCount: 0,
  });
  expect(compare(spotFeed([{ ...candle, open: candle.close }])).candidate).toMatchObject({
    side: 'UP',
    rule: 'single_observation_tie_up',
    usableCandleCount: 0,
  });
  expect(compare({})).toBeNull();
});

it('excludes native candles from another venue', () => {
  const candles = candleSeries(1, 13);
  const target = marketStart - 46 * minute;
  const without = candles.filter((row) => row.time !== target);
  const wrongFeed = candles.map((row) =>
    row.time === target ? { ...row, sourceId: foreign } : row,
  );
  expect(compare(spotFeed(wrongFeed))).toEqual(compare(spotFeed(without)));
  expect(compare(spotFeed(wrongFeed)).candidate.usableCandleCount).toBe(2);
});
