import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { createChartForecastTracker } from '../../../utils/chartForecast.utils.js';

export const start = Date.UTC(2026, 0, 1, 12);
export const minute = 60_000;
const provenance = 'synthetic-fixture';

export const candleAt = (close, wick = 0.5) => [close, close + wick, close - wick, close];
export const mirrorCandle = ([open, high, low, close]) => [
  200 - open,
  200 - low,
  200 - high,
  200 - close,
];

export const minuteCandles = (shapes) =>
  shapes.map(([open, high, low, close], index) => {
    const startAt = start + index * minute;
    const endAt = startAt + minute;
    return {
      kind: 'candle',
      sourceId: 'coinbase-btc-usd',
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: 'spot-chart-fixture',
      provenance,
      id: 'minute-' + index,
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt + 100,
      open,
      high,
      low,
      close,
      volume: 5,
    };
  });

export const indexReadings = (prices) =>
  prices.map((price, index) => {
    const eventAt = start + (index + 1) * 1000;
    return {
      kind: 'reference',
      sourceId: 'cf-brti',
      instrument: 'BRTI',
      currency: 'USD',
      recordingId: 'index-chart-fixture',
      provenance,
      id: 'second-' + index,
      eventAt,
      receivedAt: eventAt,
      price,
    };
  });

export const priceReplay = (observations) => createMarketReplay({ observations, provenance });

export const observeAt = (observations, cutoffs, transform = (input) => input) => {
  const replay = priceReplay(observations);
  const tracker = createChartForecastTracker();
  const sourceId = observations[0]?.sourceId ?? 'cf-brti';
  return cutoffs.map((asOf) =>
    tracker.observe(transform({ sourceId, snapshot: replay.asOf(asOf) })),
  );
};

export const atHorizon = (issue, seconds) =>
  issue.forecasts.find((forecast) => forecast.horizonSeconds === seconds);
