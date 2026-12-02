import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import { coinbaseFeeds, indexFeeds, marketStart } from '../helpers/openingFixtures';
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
  const feeds = indexFeeds(at);
  const rows = prices.map((value, index) => ({
    time: at - (prices.length - index - 1) * 1000,
    value: String(value),
  }));
  return {
    ...feeds,
    presentationBenchmark: {
      ...feeds.presentationBenchmark,
      samples: rows.map(({ time, value }) => ({ time, price: Number(value) })),
    },
    chartReferenceBatch: { receivedAt: at, rows },
  };
};

it.each([
  [0.02, 'UP'],
  [-0.02, 'DOWN'],
])('issues a round direction from a receipt-dated index trend with step %s', (step, side) => {
  const technical = predict(indexFeeds(cutoff, 50_000, step));
  const decision = createNextRoundDecision(round, technical, cutoff + 700);
  expect(technical).toMatchObject({
    schemaVersion: 'round-opening-technical-v2',
    decisionAt: cutoff,
    series: { sourceId: 'cf-brti' },
    anchor: { price: 50_000, eventAt: cutoff, availableAt: cutoff },
    anchorReceipt: { value: '50000', receivedAt: cutoff, availableAt: cutoff },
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
  const { sample, prices, structure } = observe(indexFeeds(cutoff));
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

it('uses the direction of sparse observed prices and preserves an exact revision when the structure is cold', () => {
  const feeds = sparse([50_100, 50_050]);
  const technical = predict(feeds);
  expect(technical).toMatchObject({
    anchorReceipt: { value: '50050', revisionId: expect.any(String) },
    pricePaths: { status: 'unavailable' },
    trend: { side: 'DOWN', method: 'observed_price_trend', comparison: { price: 50100 } },
  });
  const numericOnly = predict({ ...feeds, chartReferenceBatch: null });
  expect(numericOnly).toMatchObject({
    anchorReceipt: null,
    anchor: { price: 50050, receivedAt: cutoff },
    trend: { side: 'DOWN', observationCount: 2 },
  });
});

it('uses newer individual index readings when the selected native candle series is stale', () => {
  const { sample, prices, structure } = observe({
    ...coinbaseFeeds(cutoff - 300_000),
    ...sparse([50001, 50000]),
    chartReferenceBatch: null,
  });
  expect(sample.issue.series.sourceId).toBe('coinbase-btc-usd');
  expect(createNextRoundTechnical(round, sample, structure, prices)).toMatchObject({
    series: { sourceId: 'cf-brti' },
    anchor: { price: 50000 },
    trend: { side: 'DOWN' },
    chart: { roundHorizon: null },
  });
});

it('drops a disputed index second, retaining the direction from the other original receipts', () => {
  const { sample, prices, structure } = observe(sparse([50003, 50002, 50001]));
  const latest = sample.observations.at(-1);
  const dispute = {
    ...latest,
    revision: 2,
    supersedesRevisionId: latest.revisionId,
    revisionId: 'cf-brti:' + cutoff + ':2',
    value: '60000',
    rawValue: '60000',
  };
  const technical = createNextRoundTechnical(
    round,
    { ...sample, observations: [...sample.observations, dispute] },
    structure,
    prices,
  );
  expect(technical).toMatchObject({
    anchor: { eventAt: cutoff - 1000, price: 50002 },
    anchorReceipt: { revisionId: sample.observations[1].revisionId },
    trend: { side: 'DOWN', observationCount: 2 },
  });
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
    anchorReceipt: null,
    trend: { side: 'DOWN', method: 'observed_price_trend' },
  });
  const oneCandle = { ...candles, candles: [falling.at(-1)] };
  expect(predict(oneCandle).trend).toMatchObject({
    side: 'DOWN',
    method: 'observed_candle_body',
    comparison: { open: 50009, close: 50008, availableAt: cutoff },
  });
  expect(predict({ ...indexFeeds(cutoff, 50000, 0), ...oneCandle })).toMatchObject({
    series: { sourceId: 'coinbase-btc-usd' },
    trend: { side: 'DOWN', method: 'observed_candle_body' },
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
  expect(predict(indexFeeds(cutoff + 1000))).toBeNull();
  expect(predict(indexFeeds(cutoff - 1), cutoff - 1)).toBeNull();
  expect(predict(indexFeeds(marketStart), marketStart)).toBeNull();
  expect(predict(sparse([50000], marketStart - 1000), marketStart - 1)).toMatchObject({
    decisionAt: marketStart - 1,
    anchor: { eventAt: marketStart - 1000 },
  });
});
