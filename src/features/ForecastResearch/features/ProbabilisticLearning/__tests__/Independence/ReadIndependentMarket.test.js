/** @jest-environment node */
import { buildMarketBars } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import { readHourlyMarket, readIndependentMarket } from '../../utils/independentMarket.utils';

const minute = 60_000;
const hour = 60 * minute;
const endsAt = Date.UTC(2026, 0, 2, 10);
const decisionAt = endsAt + 14 * minute + 500;
const anchor = { eventAt: decisionAt - 500, availableAt: decisionAt, price: 111 };
const candles = (end) =>
  Array.from({ length: 15 }, (_, index) => ({
    time: end - (15 - index) * minute,
    open: 99 + index,
    low: 98 + index,
    high: 101 + index,
    close: 100 + index,
    volume: 2,
  }));
const page = {
  startsAt: endsAt - hour,
  endsAt,
  receivedAt: endsAt + 1000,
  availableAt: endsAt + 2000,
  conflicts: [],
  minutes: candles(endsAt),
};

const openingBars = () => {
  const observations = candles(anchor.eventAt).map((candle) => ({
    ...candle,
    kind: 'candle',
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    currency: 'USD',
    startAt: candle.time,
    endAt: candle.time + minute,
    eventAt: candle.time + minute,
    availableAt: decisionAt,
  }));
  return buildMarketBars(observations, observations[0].startAt, decisionAt)[60];
};

it('calculates raw features from the last available hour and the later frozen close', () => {
  const market = readHourlyMarket(page, anchor, decisionAt);
  // Price above the prior mean but below the hour close. Both rules can point down.
  expect(market).toMatchObject({ momentum: 'DOWN', reversion: 'DOWN' });
  const { features } = market;
  expect(features).toMatchObject({
    return1: Math.log(114 / 113),
    return5: Math.log(114 / 109),
    body: Math.log(114 / 113),
    upperWick: Math.log(115 / 114),
    lowerWick: Math.log(113 / 112),
    logVolume: Math.log1p(30),
    volumeShare5: 1 / 3,
    range: Math.log(115 / 98),
    positionInRange: (111 - 98) / (115 - 98),
    returnSinceHour: Math.log(111 / 114),
    distanceFromMean: Math.log(111 / 107),
    elapsedMinutes: 14,
  });
  expect(features.trendEfficiency).toBeCloseTo(1);
  expect(features.realizedVolatility).toBeGreaterThan(0);
  expect(features.varianceShare5).toBeGreaterThan(0);
  expect(features.varianceShare5).toBeLessThan(1);
  expect(readHourlyMarket(page, { ...anchor, price: 120 }, decisionAt)).toMatchObject({
    momentum: 'UP',
    reversion: 'DOWN',
    features: { positionInRange: (120 - 98) / (115 - 98) },
  });
});

it('excludes late or inconsistent hours and stale or unobserved anchor prices', () => {
  for (const change of [
    { availableAt: decisionAt + 1 },
    { receivedAt: endsAt - 1 },
    { receivedAt: page.availableAt + 1 },
    { startsAt: page.startsAt - hour, endsAt: endsAt - hour },
    { conflicts: [endsAt - minute] },
    { minutes: page.minutes.slice(1) },
    { minutes: [...page.minutes, page.minutes[0]] },
  ])
    expect(readHourlyMarket({ ...page, ...change }, anchor, decisionAt)).toBeNull();
  for (const change of [
    { price: null },
    { availableAt: decisionAt + 1 },
    { availableAt: anchor.eventAt - 1 },
    { eventAt: anchor.eventAt - 2 * minute },
    { eventAt: anchor.eventAt + 1 },
  ])
    expect(readHourlyMarket(page, { ...anchor, ...change }, decisionAt)).toBeNull();
});

it('uses five-minute momentum and deviation from the previous five closes for fresh packets', () => {
  const bars = openingBars();
  const market = readIndependentMarket(bars, decisionAt);
  expect(market).toMatchObject({ momentum: 'UP', reversion: 'DOWN' });
  const extra = bars.map((bar) => ({ ...bar, direction: 'DOWN', outcome: 'UP', prediction: 'UP' }));
  extra.push({ startAt: anchor.eventAt, close: 1 });
  expect(readIndependentMarket(extra, decisionAt)).toEqual(market);
  Object.assign(bars.at(-1), { low: 109, close: 110 });
  expect(readIndependentMarket(bars, decisionAt)).toMatchObject({
    momentum: 'UP',
    reversion: 'UP',
  });
});

it('never fills a cutoff gap from older candles or a later revision', () => {
  const bars = openingBars();
  expect(readIndependentMarket(bars.slice(1), decisionAt)).toBeNull();
  expect(readIndependentMarket([...bars, bars[0]], decisionAt)).toBeNull();
  for (const change of [
    { state: 'forming' },
    { revisionCutoff: decisionAt + 1 },
    { availableAt: decisionAt + 1 },
    { volume: null },
    { high: 1 },
    { sourceId: 'bybit-btcusdt' },
    { lastEventAt: decisionAt + 1 },
  ]) {
    const revised = [...bars];
    revised[4] = { ...bars[4], ...change };
    expect(readIndependentMarket(revised, decisionAt)).toBeNull();
  }
});

it('leaves exact ties uncalled and undefined ratios missing', () => {
  const flat = { high: 115.07, low: 115.07, close: 115.07, open: 115.07 };
  const tied = {
    momentum: null,
    reversion: null,
    features: { trendEfficiency: null, positionInRange: null, varianceShare5: null },
  };
  const flatPage = { ...page, minutes: page.minutes.map((bar) => ({ ...bar, ...flat })) };
  expect(readHourlyMarket(flatPage, { ...anchor, price: flat.close }, decisionAt)).toMatchObject(
    tied,
  );
  const bars = openingBars().map((bar) => ({ ...bar, ...flat }));
  expect(readIndependentMarket(bars, decisionAt)).toMatchObject(tied);
});
