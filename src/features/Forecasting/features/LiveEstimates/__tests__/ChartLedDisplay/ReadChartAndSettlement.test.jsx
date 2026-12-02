import { render, screen, within } from '@testing-library/react';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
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

const fallingIndex = (now, latestPrice) => {
  const samples = Array.from({ length: 1201 }, (_, i) => ({
    time: now - (1200 - i) * 1000,
    price: Number((latestPrice + (1200 - i) * 0.1).toFixed(2)),
  }));
  return {
    marketAvailableAt: eventStart,
    benchmarkAvailableAt: now,
    presentationBenchmark: {
      source: 'CF Benchmarks BRTI',
      status: 'live',
      receivedAt: now,
      samples,
    },
    chartReferenceBatch: {
      receivedAt: now,
      rows: samples.slice(-90).map(({ time, price }) => ({ time, value: price.toFixed(2) })),
    },
  };
};

test('reads a falling chart while the current BRTI price is above target and compares the final-minute outcome separately', async () => {
  const now = eventEnd - 65_000;
  const feed = fallingIndex(now, 50_050);
  const view = await renderLiveEstimates({ now, markets: [market], feedOverrides: feed });
  expect(position().getByText('Above target')).toBeVisible();
  expect(position().getByText('+$50.00')).toBeVisible();
  expect(chart().getByText('Bearish')).toBeVisible();
  expect(chart().getByText(/Chart heuristic · unvalidated/)).toBeVisible();
  expect(
    chart().getByText(/regime|trend|support|structure/i, { selector: 'p.chart-note' }),
  ).toBeVisible();
  expect(chart().getByText('Movement probabilities unavailable.')).toBeVisible();
  expect(settlement().getByText('Leans UP')).toBeVisible();
  expect(settlement().getByText(/Uncalibrated settlement probabilities/)).toHaveTextContent(
    'From the 2 min price forecast',
  );
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('120');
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
  expect(settlement().getByText('Central 80% of assumed paths')).toBeVisible();
  await view.update(now + 5000, fallingIndex(now + 5000, 50_049.5));
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('60');
  expect(settlement().getByText(/From the 1 min price forecast/)).toBeVisible();
  const before = screen.getByRole('region', { name: 'Kalshi settlement forecast' }).textContent;
  await view.user.selectOptions(chart().getByRole('combobox', { name: 'Price horizon' }), '15');
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('15');
  expect(screen.getByRole('region', { name: 'Kalshi settlement forecast' })).toHaveTextContent(
    before,
  );
  expect(screen.queryByText(/legacy|fixed checkpoint|compare forecasts/i)).not.toBeInTheDocument();
  await view.update(now + 10_000, fallingIndex(now + 10_000, 50_049));
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('15');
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
    ...fallingIndex(later, 50_010),
    markets: [followingMarket],
    marketAvailableAt: eventEnd,
  });
  expect(settlement().getByText(/From the 5 min price forecast/)).toBeVisible();
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('15');
});

test('keeps the Coinbase chart available when BRTI settlement cannot be estimated and explains unsupported horizons', async () => {
  const now = eventEnd - 60_000;
  const view = await renderLiveEstimates({
    now,
    markets: [market],
    chartModel: { status: 'unavailable' },
    feedOverrides: {
      benchmark: null,
      marketAvailableAt: eventStart,
      candlesAvailableAt: now,
      candles: createSpotCandles(now),
    },
  });
  expect(position().getByText(/Coinbase spot proxy/)).toBeVisible();
  expect(chart().getByRole('combobox', { name: 'Price horizon' })).toHaveValue('60');
  expect(chart().getByText('Configured chart model unavailable.')).toBeVisible();
  expect(chart().getByText(/Chart heuristic · unvalidated/)).toBeVisible();
  expect(settlement().getByText('Settlement estimate unavailable')).toBeVisible();
  expect(settlement().getByText(/spot.*index|Coinbase.*BRTI/i)).toBeVisible();
  expect(settlement().queryByText(/\d%/)).not.toBeInTheDocument();
  await view.user.selectOptions(chart().getByRole('combobox', { name: 'Price horizon' }), '15');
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
  await view.user.selectOptions(chart().getByRole('combobox', { name: 'Price horizon' }), '180');
  expect(chart().getByText('Double top', { selector: 'strong' }).parentElement).toHaveTextContent(
    'Developing',
  );
  await view.user.click(chart().getByText('More chart evidence'));
  for (const [label, value] of [
    ['Market structure', 'Possible reversal'],
    ['Chart confirmation', 'Mixed'],
    ['Nearest support', '$91.20'],
    ['Nearest resistance', '$101.14'],
    ['Chart objective', '$91.20'],
    ['Invalidation level', '$103.63'],
    ['Objective within horizon price scale', 'No'],
    ['Historical moves sampled', '3'],
  ]) {
    expect(chart().getByText(label).nextElementSibling).toHaveTextContent(value);
  }
});

test('a different official target can reverse the settlement call while unrelated trading activity leaves the displayed forecast intact', async () => {
  const now = eventEnd - 65_000;
  const feed = fallingIndex(now, 50_050);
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
  expect(original.settlement).toContain('Leans UP');
  expect(changed.settlement).toContain('Leans DOWN');
});

test('labels projected tails, a locked comparison, a complete local average and an official result', () => {
  const projected = {
    status: 'available',
    quality: 'chart-path-assumption',
    chartMode: 'trained',
    horizonSeconds: 60,
    probabilityYes: 1 - Number.EPSILON,
    probabilityNo: Number.EPSILON,
    observedSampleCount: 0,
  };
  const { rerender } = render(<ChartSettlement projection={projected} />);
  expect(settlement().getByText('>99.9%')).toBeVisible();
  expect(settlement().getByText('<0.1%')).toBeVisible();
  expect(settlement().getByText(/Trained chart model/)).toBeVisible();
  rerender(
    <ChartSettlement
      projection={{
        ...projected,
        quality: 'locked-local-comparison',
        probabilityYes: 1,
        probabilityNo: 0,
        localResult: 'YES',
        observedSampleCount: 58,
      }}
    />,
  );
  expect(settlement().getByText('UP locked by observed readings')).toBeVisible();
  expect(settlement().getByText('100.0%')).toBeVisible();
  expect(settlement().queryByText(/Uncalibrated/)).not.toBeInTheDocument();
  rerender(
    <ChartSettlement
      projection={{
        status: 'available',
        quality: 'complete-local-window',
        probabilityYes: 0,
        probabilityNo: 1,
        localResult: 'NO',
        expectedSettlement: 49_999,
        observedSampleCount: 60,
      }}
    />,
  );
  expect(settlement().getByText('Local DOWN')).toBeVisible();
  expect(settlement().getByText(/Awaiting Kalshi’s official result/)).toBeVisible();
  rerender(
    <ChartSettlement
      projection={{
        status: 'resolved',
        quality: 'official-finalized',
        officialResult: { result: 'YES', settlementPrice: 50_000 },
      }}
    />,
  );
  expect(settlement().getByText('Official UP')).toBeVisible();
  expect(settlement().getByText(/Kalshi finalized the contract at \$50,000.00/)).toBeVisible();
  expect(settlement().queryByText(/%/)).not.toBeInTheDocument();
});
