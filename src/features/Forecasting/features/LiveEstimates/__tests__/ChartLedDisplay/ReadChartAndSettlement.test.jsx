import { render, screen, within } from '@testing-library/react';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { renderLiveEstimates } from '../helpers/liveEstimateTestHarness';
import { eventStart, eventEnd, createSpotCandles } from '../helpers/liveEstimateFixtures';
import { createFuturesSnapshot, createSpotStream } from './helpers/pressureSnapshots';
import ChartSettlement from '../../components/ChartSettlement';

const region = (name) => within(screen.getByRole('region', { name }));
const chart = () => region('Independent BTC price forecast');
const settlement = () => region('Kalshi settlement forecast');
const position = () => region('Current market position');
const rawMarket = createMarketMetadata({ startsAt: eventStart });
const market = createSpecifiedMarket({
  raw: rawMarket,
  now: eventStart,
  roundingRuleEvidence: null,
});

const fallingSpot = (now, price) => ({
  marketAvailableAt: now,
  candlesAvailableAt: now,
  candles: createSpotCandles(now, price).map((row, i, candles) => {
    const close = price + (candles.length - 1 - i) * 0.5;
    return { ...row, open: close + 0.3, close, high: close + 0.5, low: close - 0.2 };
  }),
});

test('reads a falling chart while the current Coinbase price is above target and compares the final-minute outcome separately', async () => {
  const now = eventEnd - 65_000;
  const feed = fallingSpot(now, 50_050);
  const view = await renderLiveEstimates({ now, markets: [market], feedOverrides: feed });
  expect(position().getByText('Above target')).toBeVisible();
  expect(position().getByText('+$50.00')).toBeVisible();
  expect(chart().getByText('Bearish')).toBeVisible();
  expect(chart().getByText(/Chart heuristic · unvalidated/)).toBeVisible();
  expect(
    chart().getByText(/regime|trend|support|structure/i, { selector: 'p.chart-note' }),
  ).toBeVisible();
  expect(chart().getByText('Movement probabilities unavailable.')).toBeVisible();
  expect(settlement().getByText('Coinbase estimate · UP')).toBeVisible();
  expect(settlement().getByText(/Spot estimates are uncalibrated/)).toHaveTextContent(
    '2 min Coinbase forecast',
  );
  expect(chart().getByText('2 min')).toBeVisible();
  await view.user.click(chart().getByText('More chart evidence'));
  expect(chart().getByText('Market structure').nextElementSibling).toHaveTextContent(/bearish/i);
  expect(chart().getByText('Chart confirmation')).toBeVisible();
  expect(chart().getByText('RSI').nextElementSibling).toHaveTextContent(/^0$/);
  expect(chart().getByText('Range method').nextElementSibling).toHaveTextContent(
    'Unvalidated horizon range',
  );
  expect(chart().getByText('Horizon price scale').nextElementSibling).toHaveTextContent(
    /\d+(\.\d+)?%/,
  );
  expect(chart().getByText('Historical moves sampled').nextElementSibling).toHaveTextContent(
    /^\d+$/,
  );
  expect(settlement().getByText('Modeled Coinbase range (80%)')).toBeVisible();
  await view.update(now + 5000, fallingSpot(now + 5000, 50_049.5));
  expect(chart().getByText('1 min')).toBeVisible();
  expect(settlement().getByText(/1 min Coinbase forecast/)).toBeVisible();
  const before = screen.getByRole('region', { name: 'Kalshi settlement forecast' }).textContent;
  await view.user.type(chart().getByRole('combobox', { name: 'Price horizon' }), '15 sec{Enter}');
  expect(chart().getByText('15 sec')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Kalshi settlement forecast' })).toHaveTextContent(
    before,
  );
  expect(screen.queryByText(/legacy|fixed checkpoint|compare forecasts/i)).not.toBeInTheDocument();
  await view.update(now + 10_000, fallingSpot(now + 10_000, 50_049));
  expect(chart().getByText('15 sec')).toBeVisible();
  const later = eventEnd + 10 * 60_000;
  const followingMarket = createSpecifiedMarket({
    raw: createMarketMetadata({
      startsAt: eventEnd,
      ticker: 'KXBTC15M-26NOV061230-30',
      event_ticker: 'KXBTC15M-26NOV061230',
    }),
    now: eventEnd,
    roundingRuleEvidence: null,
  });
  await view.update(later, {
    ...fallingSpot(later, 50_010),
    markets: [followingMarket],
    marketAvailableAt: eventEnd,
  });
  expect(settlement().getByText(/5 min Coinbase forecast/)).toBeVisible();
  expect(chart().getByText('15 sec')).toBeVisible();
});

test('projects the closing price from Coinbase candles alone and explains unsupported horizons', async () => {
  const now = eventEnd - 60_000;
  const view = await renderLiveEstimates({
    now,
    markets: [market],
    chartModel: { status: 'unavailable' },
    feedOverrides: {
      marketAvailableAt: eventStart,
      candlesAvailableAt: now,
      candles: createSpotCandles(now),
    },
  });
  expect(position().getByText(/Coinbase BTC-USD/)).toBeVisible();
  expect(chart().getByText('1 min')).toBeVisible();
  expect(chart().getByText('Configured chart model unavailable.')).toBeVisible();
  expect(chart().getByText(/Chart heuristic · unvalidated/)).toBeVisible();
  expect(settlement().getByText('Expected Coinbase price at close')).toBeVisible();
  expect(settlement().getByText(/Kalshi publishes the official result/)).toBeVisible();
  await view.user.type(chart().getByRole('combobox', { name: 'Price horizon' }), '15 sec{Enter}');
  expect(chart().getByText('Insufficient chart evidence')).toBeVisible();
  expect(chart().queryByText('Expected price')).not.toBeInTheDocument();
});

test('shows the developing reversal, its observed levels and its limited reach before the neckline breaks', async () => {
  const prices = [90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100];
  const candles = prices.map((close, index) => ({
    time: eventStart + index * 60_000,
    open: close,
    close,
    high: close + 0.5,
    low: close - 0.5,
    volume: 5,
  }));
  const now = eventStart + prices.length * 60_000;
  const view = renderLiveEstimates({
    now,
    markets: [market],
    feedOverrides: { candles, candlesAvailableAt: now },
  });
  await view.user.type(chart().getByRole('combobox', { name: 'Price horizon' }), '3 min{Enter}');
  expect(chart().getByText('Double top', { selector: 'strong' }).parentElement).toHaveTextContent(
    'Developing',
  );
  await view.user.click(chart().getByText('More chart evidence'));
  for (const [label, value] of [
    ['Market structure', 'Possible reversal'],
    ['Chart confirmation', 'Mixed'],
    // The nearest edges of the fitted bands around the $90.50 and $100.50 pivots.
    ['Nearest support', '$90.73'],
    ['Nearest resistance', '$100.28'],
    ['Chart objective', '$90.73'],
    ['Invalidation level', '$103.63'],
    ['Objective within horizon price scale', 'No'],
    ['Historical moves sampled', '3'],
  ]) {
    expect(chart().getByText(label).nextElementSibling).toHaveTextContent(value);
  }
});

test('a different official target can reverse the settlement call while unrelated trading activity leaves the displayed forecast intact', async () => {
  const now = eventEnd - 65_000;
  const feed = fallingSpot(now, 50_050);
  const read = async (contract, extra) => {
    const view = await renderLiveEstimates({
      now,
      markets: [contract],
      feedOverrides: { ...feed, ...extra },
    });
    const result = {
      chart: screen.getByRole('region', { name: 'Independent BTC price forecast' }).textContent,
      settlement: screen.getByRole('region', { name: 'Kalshi settlement forecast' }).textContent,
      position: screen.getByRole('region', { name: 'Current market position' }).textContent,
    };
    view.unmount();
    return result;
  };
  const original = await read(market);
  const withActivity = await read(market, {
    derivatives: createFuturesSnapshot(now, 'sell'),
    stream: createSpotStream(now, 'buy'),
  });
  expect(withActivity).toEqual(original);
  const higherTarget = createSpecifiedMarket({
    raw: { ...rawMarket, floor_strike: 50100 },
    now: eventStart,
    roundingRuleEvidence: null,
  });
  const changed = await read(higherTarget);
  expect(changed.chart).toBe(original.chart);
  expect(original.position).toContain('Above target');
  expect(changed.position).toContain('Below target');
  expect(original.settlement).toContain('Coinbase estimate · UP');
  expect(changed.settlement).toContain('Coinbase estimate · DOWN');
});

test('labels spot probabilities and switches to the exchange result on finalization', () => {
  const { rerender } = render(
    <ChartSettlement
      projection={{
        status: 'available',
        spotSide: 'UP',
        chartMode: 'trained',
        horizonSeconds: 60,
        probabilityYes: 1 - Number.EPSILON,
        probabilityNo: Number.EPSILON,
        expectedSpotClose: 50030,
        target: 50000,
      }}
    />,
  );
  expect(settlement().getByText('>99.9%')).toBeVisible();
  expect(settlement().getByText('<0.1%')).toBeVisible();
  expect(settlement().getByText(/Trained chart model/)).toBeVisible();
  rerender(
    <ChartSettlement
      projection={{ status: 'resolved', officialResult: { result: 'NO', settlementPrice: 49980 } }}
    />,
  );
  expect(settlement().getByText('Official DOWN')).toBeVisible();
  expect(settlement().getByText(/Kalshi finalized the contract at \$49,980.00/)).toBeVisible();
  expect(settlement().queryByText(/%/)).not.toBeInTheDocument();
});
