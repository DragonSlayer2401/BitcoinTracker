import { act, fireEvent, render, screen, within } from '@testing-library/react';
import MarketData from '@/features/MarketData/MarketData';
import useMarketData from '@/features/MarketData/hooks/useMarketData';
import TrackerHeader from '@/app/_dashboard/TrackerHeader';
import { formatPrice } from '@/utils/format.utils';

const minute = 60_000;
const at = Date.UTC(2026, 11, 5, 12);
const originalSocket = global.WebSocket;
let mockTicker;
let mockCandles;
let mockStructure;
let mockOption;
let mockChartEvents;
let mockTrades;
let mockNeedsTradePrice;
let socket;
jest.mock('@/services/kalshi/kalshi.api', () => ({
  useGetKalshiMarketsQuery: () => ({}),
}));
jest.mock('@/services/coinbase/coinbase.api', () => ({
  useGetTickerQuery: () => mockTicker,
  useGetCandlesQuery: () => mockCandles,
  useCoinbaseTradePriceQuery: (needed) => {
    mockNeedsTradePrice = needed;
    return mockTrades;
  },
}));
jest.mock('@/services/marketStructureHistory/marketStructureHistory.api', () => ({
  useStructureHistory: (source) => {
    if (source !== 'coinbase-btc-usd') throw Error('Unexpected price source');
    return mockStructure;
  },
}));
jest.mock('echarts-for-react/lib/core', () => ({
  __esModule: true,
  default: ({ option, onEvents }) => {
    mockOption = option;
    mockChartEvents = onEvents;
    return null;
  },
}));

const Dashboard = ({ now = at, reviewEnd = null }) => {
  const data = useMarketData({ now });
  return (
    <>
      <TrackerHeader now={now} price={data.dashboardPrice} />
      <MarketData marketData={data} now={now} reviewEnd={reviewEnd} />
    </>
  );
};
const candle = (time) => ({ time, low: 62000, high: 62012, open: 62001, close: 62010, volume: 2 });
const headline = (title) => within(screen.getByRole('region', { name: title }));
beforeEach(() => {
  jest.useFakeTimers({ now: at });
  mockTicker = {
    currentData: { time: at - 2000, receivedAt: at - 2000, price: 62011.75 },
    fulfilledTimeStamp: at - 1000,
  };
  mockCandles = {
    data: Array.from({ length: 60 }, (_, i) => candle(at - (60 - i) * minute)),
    fulfilledTimeStamp: at,
  };
  mockStructure = {};
  mockTrades = {};
  global.WebSocket = class {
    constructor() {
      socket = this;
    }
    send = jest.fn();
    close = jest.fn();
  };
});
afterEach(() => {
  global.WebSocket = originalSocket;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('shows the Coinbase spot price and keeps drawings scoped to the Coinbase chart', () => {
  render(<Dashboard />);
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62011.75))).toBeVisible();
  expect(screen.getByText('Coinbase BTC/USD live')).toBeVisible();
  expect(screen.getByRole('img', { name: /Bitcoin Coinbase BTC\/USD candles/ })).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Price source' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Manage drawings' }));
  const drawings = within(screen.getByRole('dialog', { name: 'Chart drawings' }));
  expect(drawings.getByText(/Saved to this browser’s Coinbase BTC\/USD chart/)).toBeVisible();
});

it('withholds chart prices explicitly tagged as a different market, currency or construction', () => {
  const end = at - minute;
  mockTicker = {};
  mockCandles = {
    data: [
      { ...candle(end), instrument: 'ETH-USD' },
      { ...candle(end - minute), currency: 'EUR' },
    ],
    fulfilledTimeStamp: at,
  };
  mockStructure = {
    currentData: {
      sourceId: 'coinbase-btc-usd',
      construction: 'trade-history',
      receivedAt: at,
      minutes: [candle(end)],
    },
    fulfilledTimeStamp: at,
  };
  const view = render(<Dashboard />);
  expect(screen.getByText('Coinbase price unavailable')).toBeVisible();
  mockStructure.currentData = { ...mockStructure.currentData, construction: 'native-minutes' };
  view.rerender(<Dashboard />);
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62010))).toBeVisible();
  expect(screen.getByText('Completed candle')).toBeVisible();
});

it('shows verified Coinbase matches and streaming tickers, returning to the public REST quote on disconnect', () => {
  render(<Dashboard />);
  const frame = (message) => socket.onmessage({ data: JSON.stringify(message) });
  act(() => {
    socket.onopen();
    frame({
      type: 'subscriptions',
      channels: ['ticker', 'matches', 'heartbeat'].map((name) => ({
        name,
        product_ids: ['BTC-USD'],
      })),
    });
    frame({
      type: 'ticker',
      product_id: 'BTC-USD',
      time: new Date(at - 800).toISOString(),
      price: '62014',
      best_bid: '62013',
      best_ask: '62015',
      volume_24h: '1000',
    });
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByText('Streaming ticker')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62014))).toBeVisible();
  act(() => {
    frame({
      type: 'match',
      product_id: 'BTC-USD',
      trade_id: 10,
      side: 'buy',
      size: '0.01',
      price: '62018',
      time: new Date(at + 900).toISOString(),
    });
    frame({
      type: 'match',
      product_id: 'ETH-USD',
      trade_id: 11,
      side: 'buy',
      size: '0.01',
      price: '2000',
      time: new Date(at + 950).toISOString(),
    });
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByText('Streaming trades')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62018))).toBeVisible();
  act(() => socket.onclose());
  expect(screen.getByText('REST ticker')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62011.75))).toBeVisible();
});

it('preserves the selected candle size across viewport changes', () => {
  render(<Dashboard />);
  fireEvent.click(screen.getByRole('button', { name: 'Chart tools' }));
  const tools = within(screen.getByRole('dialog'));
  fireEvent.click(tools.getByRole('button', { name: '5 minute candles' }));
  expect(tools.getByRole('button', { name: '5 minute candles' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(tools.getByRole('button', { name: 'Done' }));
  act(() =>
    mockChartEvents.datazoom(
      {},
      {
        getOption: () => ({
          dataZoom: [
            { id: 'time-zoom', start: 75, end: 100, startValue: at - 15 * minute, endValue: at },
          ],
        }),
      },
    ),
  );
  expect(screen.getByText('5m candles · Live quote')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
  expect(screen.getByText('5m candles · Live quote')).toBeVisible();
});

it('uses the latest verified public execution for the headline independently of a forecast', () => {
  mockTicker = {};
  mockCandles = {};
  const tick = {
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price: 62089,
    time: at - 1000,
    receivedAt: at - 500,
    availableAt: at - 400,
  };
  mockTrades = { price: { currentData: { trade: tick }, fulfilledTimeStamp: at } };
  const view = render(<Dashboard />);
  expect(mockNeedsTradePrice).toBe(true);
  expect(screen.getByText('Recent trades')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62089))).toBeVisible();
  mockTrades = {
    price: { ...mockTrades.price, currentData: { trade: { ...tick, availableAt: at + 10 } } },
    forecast: {
      currentData: {
        issue: {
          provenance: 'original-recording',
          decisionAt: at - 100,
          series: {
            sourceId: 'coinbase-btc-usd',
            instrument: 'BTC-USD',
            currency: 'USD',
            construction: 'trade-history',
          },
          anchor: { price: 62090, eventAt: at - 500, availableAt: at - 200 },
        },
      },
      fulfilledTimeStamp: at,
    },
  };
  view.rerender(<Dashboard />);
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62090))).toBeVisible();
  mockTrades.forecast = { ...mockTrades.forecast, fulfilledTimeStamp: at - 600 };
  view.rerender(<Dashboard />);
  expect(screen.getByText('Coinbase price unavailable')).toBeVisible();
});

it('keeps a ticker live until its original trade expires following a failed REST refresh', () => {
  mockCandles = {};
  mockTicker = { ...mockTicker, isError: true };
  const view = render(<Dashboard now={at + 5800} />);
  expect(screen.getByText('Coinbase BTC/USD live')).toBeVisible();
  expect(mockNeedsTradePrice).toBe(false);
  view.rerender(<Dashboard now={at + 18001} />);
  expect(screen.getByText('Coinbase BTC/USD · last observed')).toBeVisible();
  expect(mockNeedsTradePrice).toBe(true);
});

it('accepts the fresh BTC-USD last_match on subscription as the last trade price', () => {
  mockTicker = {};
  mockCandles = {};
  render(<Dashboard />);
  const frame = (message) => socket.onmessage({ data: JSON.stringify(message) });
  act(() => {
    socket.onopen();
    frame({
      type: 'last_match',
      product_id: 'BTC-USD',
      side: 'buy',
      price: '62089',
      size: '1.0',
      trade_id: 10,
      time: new Date(at - 100).toISOString(),
    });
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByText('Coinbase price unavailable')).toBeVisible();
  act(() => {
    frame({
      type: 'subscriptions',
      channels: ['ticker', 'matches', 'heartbeat'].map((name) => ({
        name,
        product_ids: ['BTC-USD'],
      })),
    });
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByText('Streaming trades')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(formatPrice(62089))).toBeVisible();
});

it('uses completed Coinbase candles for an older round and leaves gaps on an extended line chart', () => {
  const end = at - 3 * 60 * minute;
  const conflict = end - 7 * minute;
  mockStructure = {
    currentData: {
      sourceId: 'coinbase-btc-usd',
      receivedAt: at,
      minutes: Array.from({ length: 720 }, (_, i) => ({
        ...candle(at - (720 - i) * minute),
        receivedAt: at,
      })),
      conflicts: [conflict],
    },
    fulfilledTimeStamp: at,
  };
  mockCandles = { data: [candle(conflict), candle(end + minute)], fulfilledTimeStamp: at };
  const view = render(<Dashboard reviewEnd={end} />);
  expect(
    screen.getByRole('img', { name: /Coinbase BTC\/USD candles over the last 30 minutes/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Chart tools' }));
  const tools = within(screen.getByRole('dialog'));
  fireEvent.click(tools.getByRole('button', { name: '4h' }));
  fireEvent.click(tools.getByRole('button', { name: 'Line' }));
  fireEvent.click(tools.getByRole('button', { name: 'Done' }));
  act(() => jest.advanceTimersByTime(400));
  expect(
    screen.getByRole('img', { name: /Coinbase BTC\/USD price over the last 240 minutes/ }),
  ).toBeVisible();
  const series = mockOption.series.find((item) => item.id === 'observed-price');
  expect(series.connectNulls).toBe(false);
  expect(
    series.data.some((point) => point.value[0] === conflict + minute && point.value[1] === null),
  ).toBe(true);
  expect(series.data.at(-1).value[0]).toBe(end);
  mockTicker = {};
  view.rerender(<Dashboard />);
  expect(screen.getByText('Coinbase BTC/USD · last observed')).toBeVisible();
  expect(headline('Coinbase BTC/USD spot').getByText(/Minute close/)).toBeVisible();
  mockStructure = {};
  mockCandles = {};
  view.rerender(<Dashboard />);
  expect(screen.getByText('Coinbase price unavailable')).toBeVisible();
  expect(
    headline('Coinbase BTC/USD spot').getByText('Waiting for Coinbase price history.'),
  ).toBeVisible();
});
