import { act, isInaccessible, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { useTradeHorizonForecast } from '../../hooks/useTradeHorizonForecast';
import Forecasting from '../../../../Forecasting';
import { useGetCoinbaseTradeForecastQuery } from '@/services/coinbase/coinbase.api';

jest.mock('@/services/coinbase/coinbase.api', () => ({
  useGetCoinbaseTradeForecastQuery: jest.fn(),
}));

const TradeDashboard = ({ now, chartIssue }) => {
  const [selectedHorizon, onHorizonChange] = useState(null);
  const tradeForecast = useTradeHorizonForecast(chartIssue, selectedHorizon, null, now);
  return (
    <Forecasting
      now={now}
      marketData={{}}
      estimates={{ chartIssue, tradeForecast }}
      selectedHorizon={selectedHorizon}
      onHorizonChange={onHorizonChange}
    />
  );
};

const forecasts = [
  {
    horizonSeconds: 60,
    intervalSeconds: 60,
    status: 'issued',
    outlook: 'bullish',
    expectedPrice: 50_010,
    expectedDisplacement: 10,
    supportingEvidence: ['The last two closes moved higher.', 'Price held above support.'],
    contradictoryEvidence: ['Volume fell on the second close.'],
  },
  {
    horizonSeconds: 180,
    intervalSeconds: 60,
    status: 'issued',
    outlook: 'bearish',
    expectedPrice: 49_975,
    expectedDisplacement: -25,
    supportingEvidence: ['The three-minute trend is falling.', 'Price fell below the prior close.'],
    contradictoryEvidence: ['Buyers defended the latest low.'],
  },
  {
    horizonSeconds: 300,
    status: 'insufficient_evidence',
    limitations: ['insufficient_contiguous_price_history'],
  },
];

it.each([
  [15, null],
  [30, { forecasts: [forecasts[0]] }],
  [60, null],
])(
  'selects %i seconds on a first visit before its primary chart forecast exists',
  async (seconds, primary) => {
    const at = Date.UTC(2026, 11, 1, 12);
    const user = userEvent.setup();
    useGetCoinbaseTradeForecastQuery.mockReset().mockReturnValue({ isLoading: true });
    const dashboard = (now) => <TradeDashboard now={now} chartIssue={primary} />;
    const view = render(dashboard(at));
    const panel = within(screen.getByRole('region', { name: 'Independent BTC price forecast' }));
    expect(panel.getByText('1 min')).toBeVisible();
    expect(useGetCoinbaseTradeForecastQuery).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ skip: Boolean(primary) }),
    );
    if (seconds !== 60)
      await user.type(
        panel.getByRole('combobox', { name: 'Price horizon' }),
        seconds + ' sec{Enter}',
      );
    expect(panel.getByText('Waiting for recent Coinbase trades.')).toBeVisible();
    expect(panel.getByText('Insufficient chart evidence')).toBeVisible();
    expect(panel.queryByText('Bullish')).toBeNull();
    useGetCoinbaseTradeForecastQuery.mockReturnValue({
      data: { issue: null, reason: 'Coinbase trade history is rate limited.' },
    });
    view.rerender(dashboard(at + 1000));
    expect(panel.getByText('Coinbase trade history is rate limited.')).toBeVisible();
    useGetCoinbaseTradeForecastQuery.mockReturnValue({ isError: true });
    view.rerender(dashboard(at + 2000));
    expect(panel.getByText('The recent Coinbase trade request failed.')).toBeVisible();
    const issue = {
      provenance: 'original-recording',
      decisionAt: at + 2000,
      series: {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        construction: 'trade-history',
        currency: 'USD',
      },
      anchor: { eventAt: at + 1000, availableAt: at + 2000, price: 50040 },
      forecasts: [{ ...forecasts[0], horizonSeconds: seconds, intervalSeconds: 5 }],
    };
    useGetCoinbaseTradeForecastQuery.mockReturnValue({
      fulfilledTimeStamp: at + 2000,
      data: { issue, validUntil: at + 11000 },
    });
    view.rerender(dashboard(at + 3000));
    expect(panel.getByText(/Coinbase BTC-USD trades/)).toHaveTextContent('$50,040.00');
    expect(panel.getByText(/overlays use a separate series/)).toHaveTextContent(
      '5 sec trade candles',
    );
    expect(panel.getByText('Bullish')).toBeVisible();
    view.rerender(dashboard(at + 11000));
    expect(panel.getByText('A fresh, verified Coinbase trade price is unavailable.')).toBeVisible();
    expect(panel.queryByText('Bullish')).toBeNull();
  },
);

it.each([15, 30])(
  'shows a fresh %i-second Coinbase trade forecast, then independently labeled minute context at expiry',
  async (seconds) => {
    const at = Date.UTC(2026, 11, 1, 12);
    const native = {
      series: {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        construction: 'native-minutes',
      },
      anchor: { eventAt: at - 6000, price: 50000 },
      forecasts: [{ horizonSeconds: seconds, status: 'insufficient_evidence' }, forecasts[0]],
    };
    const trade = {
      provenance: 'original-recording',
      series: {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        construction: 'trade-history',
        currency: 'USD',
      },
      anchor: { eventAt: at - 1000, availableAt: at, price: 50100 },
      decisionAt: at,
      forecasts: [
        {
          horizonSeconds: seconds,
          intervalSeconds: 5,
          status: 'issued',
          outlook: 'bearish',
          expectedDisplacement: -10,
          expectedPrice: 50090,
          range: { lower: 50080, upper: 50120 },
          primaryPattern: { type: 'double_top', state: 'developing' },
        },
      ],
    };
    useGetCoinbaseTradeForecastQuery.mockReturnValue({
      fulfilledTimeStamp: at,
      data: { issue: trade, validUntil: at + 9000 },
    });
    const user = userEvent.setup();
    const dashboard = (now, chartIssue = native) => (
      <TradeDashboard now={now} chartIssue={chartIssue} />
    );
    const view = render(dashboard(at));
    const panel = within(screen.getByRole('region', { name: 'Independent BTC price forecast' }));
    await user.click(panel.getByRole('combobox', { name: 'Price horizon' }));
    await user.click(await screen.findByRole('option', { name: seconds + ' sec' }));
    expect(panel.getByText(/Coinbase BTC-USD trades/)).toHaveTextContent('$50,100.00');
    expect(panel.getByText('Bearish')).toBeVisible();
    expect(panel.getByText('Double top')).toBeVisible();
    expect(panel.getByText('Price range').nextElementSibling).toHaveTextContent('$50,080.00');
    view.rerender(dashboard(at + 9000));
    expect(panel.queryByText(/Coinbase BTC-USD trades/)).toBeNull();
    expect(panel.getByText('Insufficient chart evidence')).toBeVisible();
    expect(panel.getByText(/Coinbase 1-minute candle context/)).toHaveTextContent('Bullish');
    useGetCoinbaseTradeForecastQuery.mockClear();
    const independent = {
      ...native,
      series: { sourceId: 'unknown-source' },
      forecasts: [
        { ...trade.forecasts[0], status: 'uncertain', outlook: 'uncertain' },
        forecasts[0],
      ],
    };
    view.rerender(dashboard(at + 2000, independent));
    expect(panel.getByText('Conflicting chart evidence')).toBeVisible();
    expect(useGetCoinbaseTradeForecastQuery).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ skip: true }),
    );
  },
);

it('reads direction, expected move, price, and chart evidence for the chosen horizon', async () => {
  const user = userEvent.setup();
  render(<Forecasting now={0} marketData={{}} estimates={{ chartIssue: { forecasts } }} />);
  const horizon = screen.getByRole('combobox', { name: 'Price horizon' });
  const metric = (label) => screen.getByText(label).nextElementSibling;
  expect(screen.getByText('Bullish')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('+$10.00');
  expect(metric('Expected price')).toHaveTextContent('$50,010.00');
  expect(screen.getByRole('heading', { name: 'Chart evidence' })).toBeVisible();
  expect(screen.getByText(forecasts[0].supportingEvidence[0])).toBeVisible();
  expect(screen.getByText(forecasts[0].contradictoryEvidence[0])).toBeVisible();
  expect(screen.queryByText(forecasts[0].supportingEvidence[1])).toBeNull();
  for (const name of ['Current market position', 'Kalshi settlement forecast']) {
    expect(screen.queryByRole('region', { name })).toBeNull();
  }
  await user.type(horizon, '3 min');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.click(screen.getByRole('option', { name: '3 min' }));
  expect(screen.getByText('Bearish')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('-$25.00');
  expect(metric('Expected price')).toHaveTextContent('$49,975.00');
  expect(screen.getByText(forecasts[1].supportingEvidence[0])).toBeVisible();
  expect(screen.queryByText(forecasts[0].supportingEvidence[0])).toBeNull();
  const evidence = screen.getByRole('button', { name: 'View chart evidence' });
  await user.click(evidence);
  const evidenceDialog = within(screen.getByRole('dialog', { name: 'Chart evidence · 3 min' }));
  expect(evidenceDialog.getByText(forecasts[1].supportingEvidence[1])).toBeVisible();
  expect(evidenceDialog.getByText(forecasts[1].contradictoryEvidence[0])).toBeVisible();
  expect(evidenceDialog.queryByText(forecasts[0].contradictoryEvidence[0])).toBeNull();
  await user.click(evidenceDialog.getByRole('button', { name: 'Close chart evidence' }));
  expect(evidence).toHaveFocus();

  const details = screen.getByRole('button', { name: 'Forecast details' });
  await user.click(details);
  const dialog = within(screen.getByRole('dialog', { name: 'Forecast details' }));
  const detailHorizon = dialog.getByRole('combobox', { name: 'Price horizon' });
  expect(dialog.getByText('3 min')).toBeVisible();
  for (const name of ['Current market position', 'Kalshi settlement forecast']) {
    expect(dialog.getByRole('region', { name })).toBeVisible();
  }
  await user.type(detailHorizon, '5 min');
  expect(dialog.getByRole('option', { name: '5 min' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(dialog.queryByRole('listbox')).toBeNull();
  expect(detailHorizon).toHaveFocus();
  await user.type(detailHorizon, '5 min{Enter}');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Forecast details' })).toBeNull();
  expect(details).toHaveFocus();
  expect(screen.getByText('5 min')).toBeVisible();
  expect(screen.getByText('Insufficient chart evidence')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('Unavailable');
  expect(metric('Expected price')).toHaveTextContent('Unavailable');
  expect(screen.getByText('More consecutive closed candles are needed.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'View chart evidence' })).toBeNull();
});

it('uses spare panel height for complete evidence rows and keeps the rest available in the dialog', async () => {
  const longEvidence = 'A long explanation spanning several lines.';
  const shortEvidence = 'Price held above support.';
  const observations = [forecasts[0].supportingEvidence[0], longEvidence, shortEvidence];
  const user = userEvent.setup();
  let availableHeight = 80;
  const observers = new Set();
  const originalObserver = window.ResizeObserver;
  window.ResizeObserver = jest.fn().mockImplementation((callback) => {
    const targets = new Set();
    const notify = () =>
      callback(
        [...targets].map((target) => ({ target, contentRect: target.getBoundingClientRect() })),
      );
    observers.add(notify);
    return {
      observe: (target) => {
        targets.add(target);
        if (!target.closest('.chart-evidence-extra')) return;
        // JSDOM has no layout. The panel has a resizable slot; one wrapped row
        // is taller than the initial slot and later fits when the panel grows.
        const isSlot = target.matches('.chart-evidence-extra');
        target.getBoundingClientRect = () => ({
          width: 360,
          height: isSlot ? availableHeight : target.textContent.includes(longEvidence) ? 120 : 24,
        });
        queueMicrotask(() => {
          if (observers.has(notify)) notify();
        });
      },
      unobserve: (target) => targets.delete(target),
      disconnect: () => observers.delete(notify),
    };
  });
  const resizeTo = (height) => {
    availableHeight = height;
    act(() => {
      for (const notify of observers) notify();
    });
  };
  try {
    const issue = {
      forecasts: [
        {
          ...forecasts[0],
          supportingEvidence: observations,
          primaryPattern: { type: 'double_bottom', state: 'developing' },
          support: [49_990],
          confirmations: { rsi: 0 },
        },
        forecasts[1],
      ],
    };
    render(<Forecasting now={0} marketData={{}} estimates={{ chartIssue: issue }} />);
    const summary = within(screen.getByRole('region', { name: 'Chart evidence' }));
    const shows = (line) => summary.queryAllByText(line).some((item) => !isInaccessible(item));
    await waitFor(() => expect(shows(shortEvidence)).toBe(true));
    expect(shows('Double bottom · Developing')).toBe(true);
    expect(shows('$49,990.00')).toBe(true);
    expect(shows(longEvidence)).toBe(false);
    resizeTo(220);
    await waitFor(() => expect(shows(longEvidence)).toBe(true));
    resizeTo(0);
    await waitFor(() => expect(shows(shortEvidence)).toBe(false));
    expect(shows(observations[0])).toBe(true);
    await user.click(summary.getByRole('button', { name: 'View chart evidence' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Chart evidence · 1 min' }));
    expect(dialog.getByText(longEvidence)).toBeVisible();
    expect(dialog.getByText(shortEvidence)).toBeVisible();
    expect(dialog.getByText('RSI').nextElementSibling).toHaveTextContent('0');
    await user.click(dialog.getByRole('button', { name: 'Close chart evidence' }));
    resizeTo(220);
    await user.type(screen.getByRole('combobox', { name: 'Price horizon' }), '3 min{Enter}');
    await waitFor(() => expect(shows(forecasts[1].supportingEvidence[1])).toBe(true));
    expect(shows(shortEvidence)).toBe(false);
    expect(shows(longEvidence)).toBe(false);
    expect(shows('$49,990.00')).toBe(false);
  } finally {
    if (originalObserver) window.ResizeObserver = originalObserver;
    else delete window.ResizeObserver;
  }
});
