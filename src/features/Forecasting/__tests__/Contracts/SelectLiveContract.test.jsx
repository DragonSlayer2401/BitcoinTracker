import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import Forecasting from '../../Forecasting';
import useClock from '@/hooks/useClock';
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

const LiveContracts = ({ now, markets = contracts, error = false, monitoring }) => {
  const [ticker, setTicker] = useState(null);
  const open = markets.filter((item) => item.expiresAt > now);
  const selectedMarket = open.find((item) => item.ticker === ticker) ?? open[0] ?? null;
  return (
    <Forecasting
      now={now}
      marketData={{ kalshiMarkets: markets, selectedMarket, hasContractError: error }}
      estimates={{}}
      monitoring={monitoring}
      onSelectMarket={setTicker}
    />
  );
};
const openDetails = async (user) => {
  await user.click(screen.getByRole('button', { name: 'Forecast details' }));
  return within(screen.getByRole('dialog', { name: 'Forecast details' }));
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
  const liveClose = screen.getByRole('timer', { name: 'Time until contract close' });
  expect(liveClose).toHaveTextContent('15:00');
  expect(screen.queryByRole('link', { name: /contract rules/i })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Kalshi settlement forecast' })).toBeNull();
  await user.click(choose);
  expect(screen.getAllByRole('option')).toHaveLength(2);
  await user.type(choose, 'target pending');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.click(screen.getByRole('option', { name: /target pending/ }));
  expect(liveClose).toHaveTextContent('30:00');
  const details = await openDetails(user);
  const close = details.getByRole('timer', { name: 'Time until contract close' });
  expect(close).toHaveTextContent('30:00');
  expect(details.getByRole('link', { name: /contract rules/i })).toHaveAttribute('href', next.url);
  expect(details.getByRole('region', { name: 'Kalshi settlement forecast' })).toBeVisible();
  view.rerender(<LiveContracts now={journalNow + 10000} />);
  expect(close).toHaveTextContent('29:50');
  await user.click(details.getByRole('button', { name: 'Close' }));
  await user.type(choose, current.ticker + '{Enter}');
  expect(liveClose).toHaveTextContent('14:50');
  view.rerender(<LiveContracts now={current.expiresAt} />);
  expect(screen.getByText(/target pending/)).toBeVisible();
  expect(liveClose).toHaveTextContent('15:00');
  expect((await openDetails(user)).getByRole('timer')).toHaveTextContent('15:00');
  expect(
    screen.queryByText(
      /legacy|checkpoint|scheduled forecast|auto record|forecast history|clear completed|restore forecast/i,
    ),
  ).not.toBeInTheDocument();
  expect(localStorage.getItem(journalStorageKey)).toBe(bytes);
});
it('shows contract unavailability without using a saved close time', async () => {
  render(<LiveContracts now={journalNow} markets={[]} error />);
  expect(screen.getByLabelText('Kalshi contract')).toBeDisabled();
  expect(screen.getByText('Contracts unavailable')).toBeVisible();
  expect(screen.getByText(/Kalshi contract refresh failed/)).toBeVisible();
  expect(screen.getByRole('timer')).toHaveTextContent('—');
  const details = await openDetails(userEvent.setup());
  expect(details.getByRole('timer')).toHaveTextContent('—');
});

it('keeps a keyboard-highlighted contract when the countdown ticks before selection', async () => {
  const user = userEvent.setup();
  const view = render(<LiveContracts now={journalNow} />);
  const choose = screen.getByRole('combobox', { name: 'Kalshi contract' });
  await user.click(choose);
  await user.keyboard('{ArrowDown}');
  expect(choose).toHaveAttribute(
    'aria-activedescendant',
    screen.getByRole('option', { name: /target pending/ }).id,
  );
  view.rerender(<LiveContracts now={journalNow + 1000} />);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('timer')).toHaveTextContent('29:59');
});

it('updates the selected contract’s live countdown every second', () => {
  const monitoring = {
    assessment: {
      round: current,
      observedAt: journalNow,
      issuedAt: journalNow,
      positions: [],
      thesis: { recovery: { remainingMs: 257_000 } },
    },
  };
  const ClockedContracts = () => <LiveContracts now={useClock()} monitoring={monitoring} />;
  jest.useFakeTimers({ now: journalNow });
  try {
    render(<ClockedContracts />);
    const countdown = screen.getByRole('timer', { name: 'Time until contract close' });
    expect(countdown).toHaveTextContent('15:00');
    expect(screen.queryByText('Time left at assessment')).toBeNull();
    act(() => jest.advanceTimersByTime(1000));
    expect(countdown).toHaveTextContent('14:59');
    expect(screen.queryByText('04:17')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
