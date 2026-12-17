import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import Forecasting from '../../../../Forecasting';
import useOpeningRound from '../../hooks/useOpeningRound';
import { getOpeningRound } from '../../utils/roundSchedule.utils';

const start = Date.UTC(2026, 10, 6, 12);
const round = getOpeningRound(start);
const next = getOpeningRound(round.expiresAt);
const markets = [round, next].map((entry) => ({
  ...entry,
  ticker: 'KXBTC15M-' + entry.startsAt,
  target: 50_000,
}));
const originalFetch = global.fetch;
const response = (value) => ({ ok: true, json: () => Promise.resolve(value) });
const viewOf = (entry, status, side = null) => ({
  round: entry,
  status,
  technical: ['issued', 'awaiting-reference', 'missing-reference'].includes(status)
    ? { thesis: { outlook: 'bullish' }, series: { sourceId: 'coinbase-btc-usd' } }
    : null,
  decision: side && {
    side,
    issuedAt: entry === next ? entry.startsAt : entry.startsAt + 12_000,
    reference: {
      target: 50_000,
      availableAt: entry === next ? entry.startsAt : entry.startsAt + 10_000,
    },
    expectedSettlement: side === 'PASS' ? null : 50_016,
    reason: side === 'PASS' ? 'unavailable_movement_scale' : 'primary_path_closing_average',
  },
});
const deferred = () => {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return {
    promise,
    send: (record) => {
      resolve(response(record));
      return promise;
    },
  };
};

const DashboardForecast = ({ now }) => {
  const [ticker, setTicker] = useState(null);
  const open = markets.filter((market) => market.expiresAt > now);
  const selectedMarket = open.find((market) => market.ticker === ticker) ?? open[0];
  const opening = useOpeningRound(now, selectedMarket?.startsAt);
  return (
    <Forecasting
      now={now}
      opening={opening}
      monitoring={{ assessment: null, checked: true }}
      marketData={{ kalshiMarkets: open, selectedMarket }}
      onSelectMarket={setTicker}
      estimates={{}}
    />
  );
};

const showDetails = () => fireEvent.click(screen.getByRole('button', { name: 'Forecast details' }));
const forecast = () => {
  const dialog = screen.queryByRole('dialog', { name: 'Forecast details' });
  return dialog ? within(dialog) : screen;
};
const openingRegion = () =>
  within(forecast().getByRole('region', { name: 'Original round prediction' }));
afterEach(() => {
  global.fetch = originalFetch;
});

it('keeps the issued side through a delayed read, observes independently of selection, and resets on rollover', async () => {
  const user = userEvent.setup();
  const firstRead = deferred();
  const slowWarmup = deferred();
  let prewarming = false;
  let current = round;
  global.fetch = jest.fn((url, options) => {
    if (options.method === 'POST') {
      if (prewarming && current === round) return slowWarmup.promise;
      const status = current === round ? 'UP' : 'PASS';
      return Promise.resolve(response(viewOf(current, 'issued', status)));
    }
    if (url.endsWith(String(start))) return firstRead.promise;
    return Promise.resolve(response(viewOf(next, 'awaiting-opening')));
  });
  const view = render(<DashboardForecast now={start + 300_000} />);
  expect(await openingRegion().findByText('UP')).toBeVisible();
  expect(openingRegion().queryByText('Official reference available')).toBeNull();
  showDetails();
  expect(openingRegion().getByText('$50,016.00')).toBeVisible();
  expect(openingRegion().getByText('Bullish · Coinbase BTC–USD')).toBeVisible();
  expect(openingRegion().getByText('Official reference available')).toBeVisible();
  await act(() => firstRead.send(viewOf(round, 'awaiting-reference')));
  expect(openingRegion().getByText('UP')).toBeVisible();
  await user.click(forecast().getByRole('button', { name: 'Close' }));
  await user.type(
    screen.getByRole('combobox', { name: 'Kalshi contract' }),
    markets[1].ticker + '{Enter}',
  );
  expect(await openingRegion().findByText(/Prediction scheduled for/)).toBeVisible();
  expect(openingRegion().queryByText('UP')).toBeNull();
  const posts = () => global.fetch.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts()).toHaveLength(1);
  prewarming = true;
  view.rerender(<DashboardForecast now={round.expiresAt - 1000} />);
  await waitFor(() => expect(posts()).toHaveLength(2));
  current = next;
  view.rerender(<DashboardForecast now={next.startsAt} />);
  expect(await openingRegion().findByText('PASS')).toBeVisible();
  showDetails();
  await act(() => slowWarmup.send(viewOf(round, 'issued', 'UP')));
  expect(openingRegion().queryByText('UP')).toBeNull();
  expect(openingRegion().getByText(/too little evidence to project a move/)).toBeVisible();
  for (const [url, options] of posts()) {
    expect(url).toBe('/api/research/opening-round');
    expect(options.body).toBeUndefined();
  }
});

it('restores a recorded decision before observation finishes and retains it after a failed refresh', async () => {
  const pending = deferred();
  let online = true;
  global.fetch = jest.fn((_url, options) => {
    if (options.method === 'POST') return pending.promise;
    return online
      ? Promise.resolve(response(viewOf(round, 'issued', 'DOWN')))
      : Promise.reject(new Error('offline'));
  });
  const first = render(<DashboardForecast now={start + 120_000} />);
  expect(await openingRegion().findByText('DOWN')).toBeVisible();
  first.unmount();
  const restored = render(<DashboardForecast now={start + 125_000} />);
  expect(await openingRegion().findByText('DOWN')).toBeVisible();
  online = false;
  await act(() => restored.rerender(<DashboardForecast now={start + 160_000} />));
  expect(openingRegion().getByText('DOWN')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Independent BTC price forecast' })).toBeVisible();
});

it('distinguishes a missed opening, a missing reference and unavailable storage from an issued PASS', async () => {
  let outcome = 'missed-opening';
  global.fetch = jest.fn(() =>
    outcome === 'error'
      ? Promise.reject(new Error('unavailable'))
      : Promise.resolve(response(viewOf(round, outcome))),
  );
  for (const [status, label] of [
    ['missed-opening', /Missed opening/],
    ['unrecorded-opening', /No opening record was found for this round/],
    ['missing-reference', /No official reference was available before close/],
    ['awaiting-reference', /Waiting for the official reference/],
    ['error', /Opening record unavailable/],
  ]) {
    outcome = status;
    const view = render(<DashboardForecast now={start + 120_000} />);
    expect(await openingRegion().findByText(label)).toBeVisible();
    expect(openingRegion().queryByText('PASS')).toBeNull();
    if (status === 'unrecorded-opening' || status === 'missed-opening') {
      showDetails();
      const monitoring = within(forecast().getByRole('region', { name: 'Round monitoring' }));
      expect(monitoring.getByText('No recorded opening to monitor.')).toBeVisible();
    }
    view.unmount();
  }
});

it('shows a failed capture through a successful empty read and recovers when the write succeeds', async () => {
  let writable = false;
  global.fetch = jest.fn((_url, options) => {
    if (options.method === 'POST') {
      return Promise.resolve(writable ? response(viewOf(round, 'issued', 'UP')) : { ok: false });
    }
    return Promise.resolve(response(viewOf(round, 'unrecorded-opening')));
  });
  const view = render(<DashboardForecast now={start + 120_000} />);
  expect(await openingRegion().findByText('Opening capture unavailable. Retrying.')).toBeVisible();
  expect(openingRegion().queryByText(/Missed opening/)).toBeNull();
  writable = true;
  view.rerender(<DashboardForecast now={start + 130_000} />);
  expect(await openingRegion().findByText('UP')).toBeVisible();
  expect(openingRegion().queryByText(/Retrying/)).toBeNull();
});

it('shows the next round before the bell, carries the side through rollover, and attaches a later reference', async () => {
  const upcoming = {
    ...viewOf(next, 'issued', 'DOWN'),
    decision: {
      schemaVersion: 'round-opening-decision-v2',
      side: 'DOWN',
      reason: 'observed_price_trend',
      issuedAt: next.startsAt - 60_000,
      reference: null,
    },
  };
  let current = viewOf(round, 'issued', 'UP');
  let opened = false;
  global.fetch = jest.fn(async (url, { method }) => {
    if (method === 'POST') return response(current);
    if (url.endsWith(String(next.startsAt)))
      return response(opened ? viewOf(next, 'awaiting-opening') : upcoming);
    return response(viewOf(round, 'issued', 'UP'));
  });
  const view = render(<DashboardForecast now={next.startsAt - 61_000} />);
  expect(await openingRegion().findByText('UP')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Next round prediction' })).toBeNull();
  view.rerender(<DashboardForecast now={next.startsAt - 60_000} />);
  const nextCall = within(await screen.findByRole('region', { name: 'Next round prediction' }));
  expect(await nextCall.findByText('DOWN')).toBeVisible();
  expect(openingRegion().getByText('UP')).toBeVisible();
  showDetails();
  const preview = within(await forecast().findByRole('region', { name: 'Next round prediction' }));
  expect(await preview.findByText('DOWN')).toBeVisible();
  expect(preview.getByText('The direction follows the change in observed prices.')).toBeVisible();
  expect(openingRegion().getByText('UP')).toBeVisible();

  opened = true;
  current = viewOf(next, 'awaiting-opening');
  await act(() => view.rerender(<DashboardForecast now={next.startsAt} />));
  expect(screen.queryByRole('region', { name: 'Next round prediction' })).toBeNull();
  expect(openingRegion().getByText('DOWN')).toBeVisible();
  current = {
    ...upcoming,
    decision: {
      ...upcoming.decision,
      reference: { target: 50_002, availableAt: next.startsAt + 8000 },
    },
  };
  await act(() => view.rerender(<DashboardForecast now={next.startsAt + 10_000} />));
  expect(await openingRegion().findByText('$50,002.00')).toBeVisible();
  expect(openingRegion().getByText('DOWN')).toBeVisible();
});

const experimental = (startsAt, overrides = {}) => ({
  issuedAt: startsAt - 54000,
  direction: 'DOWN',
  role: 'shadow',
  probabilityUp: 0.3,
  probabilityDown: 0.7,
  modelVersion: 'bitcoin-probabilistic-v3',
  calibrationStatus: 'platt_fitted',
  training: { count: 192, origin: 'reconstructed' },
  contributions: [
    { feature: 'momentum_return5', effect: -0.4 },
    { feature: 'trend_strength', effect: 0.05 },
  ],
  ...overrides,
});

it('shows an experimental round before opening and keeps it across a missed V2 issue', async () => {
  const earlier = viewOf(round, 'issued', 'UP');
  const shadow = {
    ...viewOf(next, 'awaiting-opening'),
    probabilistic: experimental(next.startsAt, { v2Reason: 'no_supporting_chart_pattern' }),
  };
  let opened = false;
  global.fetch = jest.fn(async (url, { method }) => {
    if (opened) return response(viewOf(next, 'missed-opening'));
    return response(method === 'GET' && url.endsWith(String(next.startsAt)) ? shadow : earlier);
  });
  const view = render(<DashboardForecast now={next.startsAt - 50000} />);
  const preview = within(await screen.findByRole('region', { name: 'Next round prediction' }));
  expect(await preview.findByText('V3 experimental')).toBeVisible();
  expect(preview.queryByText('V2 only')).toBeNull();
  expect(preview.getByText('V3 only')).toBeVisible();
  expect(preview.getByText('Skipped')).toBeVisible();
  expect(preview.getByText('No qualifying chart pattern.')).toBeVisible();
  expect(preview.getByText(/UP 30% · DOWN 70%/)).toBeVisible();
  expect(preview.getByText(/192 training examples/)).toBeVisible();
  expect(preview.getByText(/Reduced model trained on reconstructed history/)).toBeVisible();
  opened = true;
  await act(() => view.rerender(<DashboardForecast now={next.startsAt} />));
  expect(await openingRegion().findByText('DOWN')).toBeVisible();
  expect(openingRegion().getByText('V3 only')).toBeVisible();
  expect(openingRegion().queryByText(/Missed opening/)).toBeNull();
});

it('labels the official prediction and shows signed model evidence before promotion', async () => {
  const user = userEvent.setup();
  const entry = {
    ...viewOf(round, 'issued', 'UP'),
    probabilistic: experimental(start, {
      v2Direction: 'UP',
      v2Version: 'coinbase-opening-path-v2',
    }),
  };
  global.fetch = jest.fn(async () => response(entry));
  const view = render(<DashboardForecast now={start + 100000} />);
  expect(await openingRegion().findByText('V2 official')).toBeVisible();
  expect(openingRegion().getByText('UP')).toBeVisible();
  expect(openingRegion().getByText('DOWN')).toBeVisible();
  expect(openingRegion().getByText('Models disagree')).toBeVisible();
  expect(openingRegion().getByText('coinbase-opening-path-v2')).toBeVisible();
  expect(openingRegion().getByText('bitcoin-probabilistic-v3')).toBeVisible();
  expect(openingRegion().getByText(/Platt calibration fitted/)).toBeVisible();
  await user.click(openingRegion().getByText('Supporting and opposing evidence'));
  expect(openingRegion().getByText('Supporting DOWN').parentElement).toHaveTextContent(
    'momentum return 5',
  );
  expect(openingRegion().getByText('Opposing DOWN').parentElement).toHaveTextContent(
    'trend strength',
  );
  view.unmount();
  const promoted = {
    ...viewOf(round, 'issued', 'DOWN'),
    probabilistic: experimental(start, {
      role: 'active',
      training: { count: 384 },
      v2Direction: 'DOWN',
      v2Version: 'coinbase-opening-path-v2',
    }),
  };
  global.fetch = jest.fn(async () => response(promoted));
  render(<DashboardForecast now={start + 100000} />);
  expect(await openingRegion().findByText('V3 official')).toBeVisible();
  expect(openingRegion().getByText('Models agree')).toBeVisible();
  expect(openingRegion().getByText('V2 comparison')).toBeVisible();
  expect(openingRegion().queryByText('V2 official')).toBeNull();
});
