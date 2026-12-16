import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import { coinbaseFeeds, marketStart, patternFeeds } from '../helpers/openingFixtures';
import {
  createNextRoundDecision,
  createNextRoundTechnical,
} from '../../utils/nextRoundTrend.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';

const round = getOpeningRound(marketStart);
const cutoff = marketStart - 60_000;
const observe = (feeds, time = cutoff) => {
  const chart = createLiveChartSession({ captureTrendPrices: true });
  const sample = chart({ now: time, marketData: feeds });
  const prices = chart.getObservedPrices();
  const structure = createTechnicalStructureTracker().observe(prices);
  return { sample, prices, structure };
};
const predict = (feeds, time = cutoff) => {
  const { sample, prices, structure } = observe(feeds, time);
  return createNextRoundTechnical(round, sample, structure, prices);
};
const sparse = (prices, at = cutoff) => {
  const last = Math.floor(at / 60_000) * 60_000;
  return {
    candlesAvailableAt: at,
    candles: prices.map((price, i) => ({
      time: last - (prices.length - i) * 60_000,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 1,
    })),
  };
};

it.each([
  [1, 'UP', 'rising-channel'],
  [-1, 'DOWN', 'falling-channel'],
])('requires a chart pattern even when all 60 closes move by %s', (step, side, type) => {
  const plain = coinbaseFeeds(cutoff, 50_000, step);
  const channel = patternFeeds(cutoff, 50_000, step);
  expect(channel.candles.map((bar) => bar.close)).toEqual(plain.candles.map((bar) => bar.close));
  expect(predict(plain)).toBeNull();
  const technical = predict(channel);
  expect(technical.trend.pattern).toMatchObject({ type, intervalSeconds: 60 });
  const decision = createNextRoundDecision(round, technical, cutoff + 700);
  expect(technical).toMatchObject({
    schemaVersion: 'round-opening-technical-v2',
    decisionAt: cutoff,
    series: { sourceId: 'coinbase-btc-usd' },
    anchor: { price: 50_000, eventAt: cutoff, availableAt: cutoff },
    trend: { side, targetStartsAt: marketStart, targetExpiresAt: round.expiresAt },
  });
  expect(decision).toMatchObject({
    schemaVersion: 'round-opening-decision-v2',
    side,
    issuedAt: cutoff + 700,
    reference: null,
    expectedSettlement: null,
    probability: null,
  });
  expect(Object.isFrozen(technical.trend.pattern)).toBe(true);
  for (const change of [
    { pattern: null },
    { pattern: { ...technical.trend.pattern, type: 'fake' } },
    { side: side === 'UP' ? 'DOWN' : 'UP' },
    { method: 'observed_price_trend' },
    { method: 'observed_candle_body' },
    { method: 'flat_price_tie_up' },
  ])
    expect(
      createNextRoundDecision(
        round,
        { ...technical, trend: { ...technical.trend, ...change } },
        cutoff,
      ),
    ).toBeNull();
  expect(createNextRoundDecision(round, technical, cutoff - 1)).toBeNull();
  expect(createNextRoundDecision(round, technical, marketStart)).toBeNull();
  expect(createNextRoundDecision(getOpeningRound(round.expiresAt), technical, cutoff)).toBeNull();
});

it('compares a trained chart forecast inside the upcoming round after a projected reversal before its opening', () => {
  const { sample, prices, structure } = observe(patternFeeds(cutoff, 50_000, -1));
  const forecasts = sample.issue.forecasts.map((row) => ({
    ...row,
    mode: 'trained',
    status: 'issued',
    expectedPrice: row.horizonSeconds === 60 ? 52_000 : 51_000,
  }));
  const technical = createNextRoundTechnical(
    round,
    { ...sample, issue: { ...sample.issue, forecasts } },
    structure,
    prices,
  );
  // Both projections exceed the current $50,000. The projected next round still falls.
  expect(technical.trend).toMatchObject({
    side: 'DOWN',
    method: 'trained_chart_trend',
    projectedOpen: 52_000,
    projectedEndpoint: 51_000,
    projectedThrough: round.expiresAt - 60_000,
  });
});

it.each([
  [1, 'UP', 'double-bottom'],
  [-1, 'DOWN', 'double-top'],
])('follows a reversal pattern against the net move (%s)', (step, side, type) => {
  const levels = [90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100, 97, 94];
  const feeds = sparse(levels.map((n) => 50_000 - step * (n - 94)));
  for (const candle of feeds.candles) {
    candle.high += 0.5;
    candle.low -= 0.5;
  }
  expect(Math.sign(feeds.candles.at(-1).close - feeds.candles[0].close)).toBe(-step);
  expect(predict(feeds)?.trend).toMatchObject({ side, pattern: { type } });
});

it.each([1, -1])(
  'rejects a trained directional projection without structural support (%s)',
  (step) => {
    const { sample, prices, structure } = observe(coinbaseFeeds(cutoff, 50000, step));
    const forecasts = sample.issue.forecasts.map((row) => ({
      ...row,
      mode: 'trained',
      status: 'issued',
      expectedPrice: 50000 + step * row.horizonSeconds,
    }));
    expect(
      createNextRoundTechnical(
        round,
        { ...sample, issue: { ...sample.issue, forecasts } },
        structure,
        prices,
      ),
    ).toBeNull();
  },
);

it('does not replace a flat candle with the movement between two trades', () => {
  const { sample, prices, structure } = observe(sparse([50_000]));
  const spotTrades = [50_010, 50_000].map((price, i) => ({
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price,
    time: cutoff - (2 - i) * 100,
    receivedAt: cutoff,
    availableAt: cutoff,
  }));
  expect(createNextRoundTechnical(round, { ...sample, spotTrades }, structure, prices)).toBeNull();
});

it('waits for the latest completed minute even when an older candle has a direction', () => {
  const spot = coinbaseFeeds(cutoff - 180_000);
  const candle = { ...spot.candles.at(-1), open: 50010, high: 50011, low: 50000, close: 50001 };
  const technical = predict({ ...sparse([50000], cutoff - 120_000), ...spot, candles: [candle] });
  expect(technical).toBeNull();
  expect(predict(coinbaseFeeds(cutoff - 1), cutoff)).toBeNull();
  expect(predict(coinbaseFeeds(cutoff - 1), cutoff + 4999)).toBeNull();
});

it('withholds sparse, single candle, flat and recent-price-only calls in either direction', () => {
  const flat = coinbaseFeeds(cutoff, 50000, 0);
  flat.candles.at(-4).high += 30;
  expect(predict(flat)).toBeNull();
  for (const prices of [
    [50000],
    [50000, 50000],
    [50000, 50001],
    [50001, 50000],
    [50000, 50001, 50000],
  ]) {
    expect(predict(sparse(prices))).toBeNull();
  }
  for (const step of [-1, 1]) {
    const feeds = coinbaseFeeds(cutoff, 50000, step);
    expect(predict({ ...feeds, candles: feeds.candles.slice(-1) })).toBeNull();
  }
});

it('withholds an original outside the final minute or until a usable observation has actually arrived', () => {
  expect(predict({})).toBeNull();
  expect(predict(coinbaseFeeds(cutoff + 1000))).toBeNull();
  expect(predict(coinbaseFeeds(cutoff - 1), cutoff - 1)).toBeNull();
  expect(predict(coinbaseFeeds(marketStart), marketStart)).toBeNull();
  expect(predict(patternFeeds(marketStart - 1000), marketStart - 1)).toMatchObject({
    decisionAt: marketStart - 1,
    anchor: { eventAt: marketStart - 60_000 },
  });
});
