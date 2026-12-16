import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressureDefinition } from '@/features/MarketData/utils/marketPressure.utils';
import { formatDateTime } from '@/utils/format.utils';
import { analyzeMarketRegime } from '../../utils/marketRegime.utils';
import Forecasting from '../../../../Forecasting';
import useMarketRegime from '../../hooks/useMarketRegime';

const now = Date.UTC(2026, 11, 14, 10);
const current = {
  endAt: now,
  regime: 'bearish',
  confidence: 0.81,
  volatility: 'extreme',
  crisis: true,
  crisisSources: ['Coinbase aggressive trades', 'Coinbase order book'],
  trendStrength: 'strong',
  efficiency: 'high',
  choppiness: 'low',
  expansion: 'abnormal',
  patternReliability: 'low',
  adxChange: -2.8,
  bandwidthChange: 0.003,
  explanation: 'Trade pressure and liquidity matter more than chart patterns.',
  readings: {
    adx: 33,
    plusDi: 15,
    minusDi: 33,
    erFast: 0.72,
    erSlow: 0.59,
    chop: 23.5,
    atr: 50,
    normalizedAtr: 0.0006,
    atrPercentile: 0.98,
    bandwidth: 0.01,
    bandwidthPercentile: 0.99,
    supertrend: 82_003,
    supertrendSide: 'bearish',
    supertrendBars: 13,
    persistence: 'indeterminate',
    autocorrelation: [
      { window: 60, lag: 1, value: -0.123, pairs: 59, significant: false },
      { window: 180, lag: 2, value: 0.001, pairs: 178, significant: false },
    ],
  },
};
const dashboard = (marketRegime) => (
  <Forecasting marketRegime={marketRegime} now={now} marketData={{}} estimates={{}} />
);

it('explains a trend and a concurrent crisis, including all indicators and inconclusive returns', async () => {
  const user = userEvent.setup();
  render(
    dashboard({
      barCount: 630,
      current,
      transitions: [
        { endAt: now, from: 'Ranging', to: 'Bearish trend', reason: 'Selling persisted.' },
      ],
    }),
  );
  const summary = within(screen.getByRole('region', { name: 'Market regime' }));
  expect(summary.getByText('Bearish trend')).toBeVisible();
  expect(summary.getByText('Crisis')).toBeVisible();
  expect(summary.getByText('81% regime confidence')).toBeVisible();
  expect(summary.getByText('extreme volatility')).toBeVisible();
  expect(summary.getByText(current.explanation)).toBeVisible();
  const button = summary.getByRole('button', { name: 'Indicators & changes' });
  await user.click(button);
  const details = within(screen.getByRole('dialog', { name: 'Market regime analysis' }));
  expect(details.getByText(/closely prices fit this regime/)).toBeVisible();
  expect(details.getByText(/Coinbase aggressive trades and Coinbase order book/)).toBeVisible();
  expect(details.getByText('Chart-pattern reliability').nextElementSibling).toHaveTextContent(
    'low',
  );
  expect(details.getByText('Selling persisted.')).toBeVisible();
  for (const [name, reading] of [
    [/Kaufman efficiency/, '72.0% over 8m · 59.0% over 30m'],
    [/Choppiness index/, '23.5 / 100'],
    [/Average true range/, '98.0%'],
    [/Average directional index/, 'fell by 2.8 points'],
    [/Bollinger bandwidth/, '1.000%'],
    [/Supertrend \(300, 2\)/, '$82,003.00 · bearish for 13m'],
    [/Return autocorrelation/, 'Directional persistence · Inconclusive'],
  ]) {
    expect(details.getByText(name).nextElementSibling).toHaveTextContent(reading);
  }
  await user.click(details.getByText('Compare return windows and delays'));
  expect(details.getByText('-0.123 · 59 pairs · Uncertain')).toBeVisible();
  expect(details.getByText('0.001 · 178 pairs · Uncertain')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button).toHaveFocus();
});

it('distinguishes missing history from low readings and clears stale context while open', async () => {
  const user = userEvent.setup();
  const view = render(
    dashboard({
      barCount: 200,
      current: {
        ...current,
        crisis: false,
        crisisSources: [],
        readings: { ...current.readings, supertrend: null },
      },
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Indicators & changes' }));
  expect(screen.getByText(/200 of 601 consecutive closes/)).toBeVisible();
  expect(screen.queryByText('Crisis')).toBeNull();
  view.rerender(dashboard({ current: null, barCount: 0, reason: 'stale_chart_price' }));
  const details = within(screen.getByRole('dialog', { name: 'Market regime analysis' }));
  expect(details.getByText(/Waiting for a fresh Coinbase close/)).toBeVisible();
  expect(screen.queryByText('Bearish trend')).toBeNull();
  expect(screen.queryByText(/Supertrend \(300, 2\)/)).toBeNull();
});

it('expires crisis evidence between completed minutes and waits if the next close is late', () => {
  const candles = Array.from({ length: 210 }, (_, index) => {
    const open = 80_000 + index;
    const close = open + (index === 209 ? 300 : 1);
    return {
      time: now - (210 - index) * 60_000,
      open,
      close,
      high: close + 1,
      low: open - 1,
      volume: 1,
    };
  });
  const pressure = {
    source: 'coinbase-btc-usd',
    definition: pressureDefinition,
    capturedAt: now,
    depth: { basisPoints: 10, receivedAt: now, bidBtc: 100, askBtc: 1 },
    windows: [
      {
        startAt: now - 15_000,
        endAt: now,
        availableAt: now,
        buyBtc: 100,
        sellBtc: 1,
        baselineRmsBps: 2,
        moveBps: 15,
        tradeCount: 4,
      },
    ],
  };
  const LiveForecast = ({ evaluatedAt }) =>
    dashboard(
      useMarketRegime(
        {
          candles,
          candlesAvailableAt: now,
          evaluatedAt,
        },
        pressure,
      ),
    );
  const view = render(<LiveForecast evaluatedAt={now} />);
  expect(screen.getByText('Crisis')).toBeVisible();
  expect(screen.getByText('extreme volatility')).toBeVisible();
  view.rerender(<LiveForecast evaluatedAt={now + 16_000} />);
  expect(screen.queryByText('Crisis')).toBeNull();
  expect(screen.getByText('extreme volatility')).toBeVisible();
  view.rerender(<LiveForecast evaluatedAt={now + 60_000} />);
  expect(screen.getByText('Delayed')).toBeVisible();
  expect(screen.getByText(formatDateTime(now))).toBeVisible();
  expect(screen.getByText('extreme volatility')).toBeVisible();
  expect(screen.queryByText('Crisis')).toBeNull();
  const strict = analyzeMarketRegime({
    marketData: { candles, candlesAvailableAt: now },
    cutoff: now + 60_000,
  });
  expect(strict.current).toBeNull();
  view.rerender(<LiveForecast evaluatedAt={now + 120_000} />);
  expect(screen.queryByText('extreme volatility')).toBeNull();
  expect(screen.getByText(/Waiting for a fresh Coinbase close/)).toBeVisible();
});
