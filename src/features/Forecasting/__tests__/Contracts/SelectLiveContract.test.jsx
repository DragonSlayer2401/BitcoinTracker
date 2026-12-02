import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import Forecasting from '../../Forecasting';
const journalStorageKey = 'bitcoin-tracker:journal:v1';

const journalNow = Date.UTC(2026, 10, 6, 12);
const recorded = {
  id: 'archive-7',
  aboveProbability: 0.8,
  kalshiMarket: { ticker: 'KXBTC15M-PAST', target: 50000, expiresAt: journalNow },
};
const current = {
  ...recorded.kalshiMarket,
  ticker: 'KXBTC15M-CURRENT',
  startsAt: journalNow,
  expiresAt: journalNow + 900000,
  url: 'https://kalshi.com/markets/kxbtc15m',
};
const next = {
  ...current,
  ticker: 'KXBTC15M-NEXT',
  startsAt: current.expiresAt,
  expiresAt: current.expiresAt + 900000,
  target: null,
};
const contracts = [recorded.kalshiMarket, current, next];

const LiveContracts = ({ now, markets = contracts, error = false }) => {
  const [ticker, setTicker] = useState(null);
  const open = markets.filter((item) => item.expiresAt > now);
  const selectedMarket = open.find((item) => item.ticker === ticker) ?? open[0] ?? null;
  return (
    <Forecasting
      now={now}
      marketData={{ kalshiMarkets: markets, selectedMarket, hasContractError: error }}
      estimates={{}}
      onSelectMarket={setTicker}
    />
  );
};
afterEach(() => localStorage.clear());

it('changes and rolls over the selected live contract while archived calls and schedules stay private', async () => {
  const bytes = JSON.stringify({
    version: 7,
    forecasts: [recorded],
    scheduledForecast: { id: 'archive-next', startsAt: journalNow, status: 'scheduled' },
  });
  localStorage.setItem(journalStorageKey, bytes);
  const user = userEvent.setup();
  const view = render(<LiveContracts now={journalNow} />);
  const choose = screen.getByRole('combobox', { name: 'Kalshi contract' });
  const close = screen.getByRole('timer', { name: 'Time until contract close' });
  expect(choose).toHaveValue(current.ticker);
  expect(close).toHaveTextContent('15:00');
  expect(choose).toHaveLength(2);
  await user.selectOptions(choose, next.ticker);
  expect(close).toHaveTextContent('30:00');
  expect(screen.getByRole('option', { name: /target pending/ }).selected).toBe(true);
  view.rerender(<LiveContracts now={journalNow + 10000} />);
  expect(close).toHaveTextContent('29:50');
  await user.selectOptions(choose, current.ticker);
  view.rerender(<LiveContracts now={current.expiresAt} />);
  expect(choose).toHaveValue(next.ticker);
  expect(close).toHaveTextContent('15:00');
  expect(
    screen.queryByText(
      /legacy|checkpoint|scheduled forecast|auto record|forecast history|clear completed|restore forecast/i,
    ),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Kalshi settlement forecast' })).toBeVisible();
  expect(localStorage.getItem(journalStorageKey)).toBe(bytes);
});
it('shows contract unavailability without using a saved close time', () => {
  render(<LiveContracts now={journalNow} markets={[]} error />);
  expect(screen.getByRole('combobox', { name: 'Kalshi contract' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Kalshi contract refresh failed');
  expect(screen.getByRole('timer')).toHaveTextContent('—');
});
