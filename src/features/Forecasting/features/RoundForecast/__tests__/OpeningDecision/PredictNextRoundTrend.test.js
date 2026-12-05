import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import { coinbaseFeeds, marketStart } from '../helpers/openingFixtures';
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
  [0.02, 'UP'],
  [-0.02, 'DOWN'],
])('issues a round direction from a receipt-dated Coinbase trend with step %s', (step, side) => {
  const technical = predict(sparse([50_000 - step, 50_000]));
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
  expect(Object.isFrozen(technical.trend)).toBe(true);
  expect(createNextRoundDecision(round, technical, cutoff - 1)).toBeNull();
  expect(createNextRoundDecision(round, technical, marketStart)).toBeNull();
  expect(createNextRoundDecision(getOpeningRound(round.expiresAt), technical, cutoff)).toBeNull();
});

it('compares a trained chart forecast inside the upcoming round after a projected reversal before its opening', () => {
  const { sample, prices, structure } = observe(coinbaseFeeds(cutoff, 50_000));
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

it('uses sparse Coinbase closing prices when the structure is cold', () => {
  expect(predict(sparse([50_100, 50_050]))).toMatchObject({
    anchor: { price: 50_050, eventAt: cutoff, availableAt: cutoff },
    pricePaths: { status: 'unavailable' },
    trend: { side: 'DOWN', method: 'observed_price_trend', comparison: { price: 50_100 } },
  });
});

it('uses a validated Coinbase tape when the latest Coinbase candle is flat', () => {
  const { sample, prices, structure } = observe(sparse([50_000]));
  const spotTrades = [50_010, 50_000].map((price, i) => ({
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price,
    time: cutoff - (2 - i) * 100,
    receivedAt: cutoff,
    availableAt: cutoff,
  }));
  const forecast = (trades) =>
    createNextRoundTechnical(round, { ...sample, spotTrades: trades }, structure, prices);
  expect(forecast(spotTrades)).toMatchObject({
    series: { construction: 'trade-history' },
    trend: { side: 'DOWN', preferredTie: { sourceId: 'coinbase-btc-usd' } },
  });
  for (const invalid of [
    { instrument: 'ETH-USD' },
    { receivedAt: cutoff + 1 },
    { time: cutoff - 25_000 },
  ])
    expect(forecast(spotTrades.map((trade) => ({ ...trade, ...invalid }))).trend.method).toBe(
      'single_observation_tie_up',
    );
});

it('prefers an older directional candle over a newer flat price when both feeds are stale', () => {
  const spot = coinbaseFeeds(cutoff - 180_000);
  const candle = { ...spot.candles.at(-1), open: 50010, high: 50011, low: 50000, close: 50001 };
  const technical = predict({ ...sparse([50000], cutoff - 120_000), ...spot, candles: [candle] });
  expect(technical).toMatchObject({
    series: { sourceId: 'coinbase-btc-usd' },
    anchor: { price: 50001, eventAt: cutoff - 180_000, availableAt: cutoff - 180_000 },
    dataQuality: { anchorAgeMs: 180_000 },
    trend: { method: 'observed_candle_body', side: 'DOWN' },
  });
});

it('uses Coinbase closes on their own price basis and discloses the tie when prices carry no direction', () => {
  const candles = coinbaseFeeds(cutoff);
  const falling = candles.candles.slice(-2).map((row, i) => ({
    ...row,
    open: 50010 - i,
    high: 50011 - i,
    low: 50008 - i,
    close: 50009 - i,
  }));
  const technical = predict({ ...candles, candles: falling });
  expect(technical).toMatchObject({
    series: { sourceId: 'coinbase-btc-usd' },
    trend: { side: 'DOWN', method: 'observed_price_trend' },
  });
  const oneCandle = { ...candles, candles: [falling.at(-1)] };
  expect(predict(oneCandle).trend).toMatchObject({
    side: 'DOWN',
    method: 'observed_candle_body',
    comparison: { open: 50009, close: 50008, availableAt: cutoff },
  });
  for (const [prices, method] of [
    [[50000], 'single_observation_tie_up'],
    [[50000, 50000], 'flat_price_tie_up'],
  ]) {
    expect(predict(sparse(prices)).trend).toMatchObject({
      side: 'UP',
      method,
      observationCount: prices.length,
    });
  }
  expect(predict(sparse([50000, 50001, 50000])).trend).toMatchObject({
    side: 'DOWN',
    method: 'recent_price_change',
  });
});

it('withholds an original outside the final minute or until a usable observation has actually arrived', () => {
  expect(predict({})).toBeNull();
  expect(predict(coinbaseFeeds(cutoff + 1000))).toBeNull();
  expect(predict(coinbaseFeeds(cutoff - 1), cutoff - 1)).toBeNull();
  expect(predict(coinbaseFeeds(marketStart), marketStart)).toBeNull();
  expect(predict(sparse([50000], marketStart - 1000), marketStart - 1)).toMatchObject({
    decisionAt: marketStart - 1,
    anchor: { eventAt: marketStart - 60_000 },
  });
});
