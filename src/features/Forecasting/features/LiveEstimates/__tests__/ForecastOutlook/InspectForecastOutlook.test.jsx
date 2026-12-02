import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ForecastSnapshotHistory from '../../../../components/ForecastSnapshotHistory';
import { outlookHistory } from './helpers/outlookHistory';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const openHistory = async () => {
  globalThis.fetch = jest.fn((url, options) => {
    if (!url.startsWith('/api/research/forecast-v2?') || options.method !== 'GET')
      throw new Error('Unexpected history request');
    return Promise.resolve({ ok: true, json: () => Promise.resolve(outlookHistory) });
  });
  const user = userEvent.setup();
  render(<ForecastSnapshotHistory />);
  await user.click(screen.getByRole('button', { name: 'Saved V2 comparisons' }));
  await screen.findByText('Historical snapshot');
  return user;
};

test('can retry a history read when the archive returns an incomplete page', async () => {
  globalThis.fetch = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) })
    .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(outlookHistory) });
  const user = userEvent.setup();
  render(<ForecastSnapshotHistory />);
  await user.click(screen.getByRole('button', { name: 'Saved V2 comparisons' }));
  await screen.findByText('The monitor returned an incomplete history page.');
  await user.click(screen.getByRole('button', { name: 'Retry history' }));
  await screen.findByText('Historical snapshot');
});

test('reads price position, an independently bearish movement and opposing settlement estimates from one saved observation', async () => {
  const user = await openHistory();
  const position = within(screen.getByRole('region', { name: 'Reference and contract position' }));
  expect(position.getByText('UP · at or above')).toBeVisible();
  expect(position.getByText('+$25.00')).toBeVisible();
  expect(position.getByText('01:00')).toBeVisible();
  const outlook = within(screen.getByRole('region', { name: 'Independent BTC movement' }));
  expect(outlook.getByText('Down', { exact: true })).toBeVisible();
  expect(outlook.getByText('75.0%')).toBeVisible();
  expect(outlook.getByText('-$9.00 to +$4.00')).toBeVisible();
  expect(
    within(screen.getByRole('region', { name: 'Incumbent · selected estimate' })).getByText(
      '80.0%',
    ),
  ).toBeVisible();
  expect(
    within(screen.getByRole('region', { name: 'V2 · comparison only' })).getByText('55.0%'),
  ).toBeVisible();
  expect(
    screen.getByText('The 1 min BTC outlook points down.', { exact: false }),
  ).toHaveTextContent('The incumbent favors settlement UP.');
  expect(screen.getByText('V2 favors DOWN while the reference is on the UP side.')).toBeVisible();
  await user.click(screen.getByText('Pressure adjustments'));
  expect(screen.getByText('+2.45 percentage points')).toBeVisible();
  expect(screen.getByText('-0.27 percentage points')).toBeVisible();

  await user.click(outlook.getByText('Technical evidence and limitations'));
  expect(outlook.getByText('Pattern lifecycle and objectives')).toBeVisible();
  expect(outlook.getByText('Bearish objective · $60,005.00')).toBeVisible();
  expect(outlook.getByText(/Conflicting · Spot trades/i)).toBeVisible();
  expect(outlook.getByText(/Return across break/)).toHaveTextContent('>= $60,039.00');
  await user.selectOptions(outlook.getByRole('combobox', { name: 'Horizon' }), '120');
  expect(outlook.getByText('Down', { exact: true })).toBeVisible();
  expect(outlook.getByText('-$3.10')).toBeVisible();
  expect(
    outlook.getByText(/Movement probabilities unavailable · Insufficient calibration support/),
  ).toBeVisible();
  expect(outlook.queryByText('Move down')).toBeNull();
  await user.selectOptions(outlook.getByRole('combobox', { name: 'Horizon' }), '300');
  expect(outlook.getByText('Opposing active patterns')).toBeVisible();
  expect(outlook.getByText('Unsupported')).toBeVisible();
  expect(outlook.queryByText('75.0%')).toBeNull();
  expect(screen.queryByText(/The 1 min BTC outlook points down/)).toBeNull();
  expect(screen.getByText('The settlement models favor different sides.')).toBeVisible();
});

test('inspects a recorded feed recovery, quality and coverage, then visits a stale observation and an observation error', async () => {
  const user = await openHistory();
  await user.click(screen.getByText('Changes since the previous snapshot'));
  expect(screen.getByText('Feed status')).toBeVisible();
  expect(screen.getByText('Unavailable / Stale reference price → Available')).toBeVisible();
  await user.click(screen.getByText('Versions, coverage and latency'));
  expect(screen.getByText('directional-forecast-v1')).toBeVisible();
  expect(screen.getAllByText('2 / 3 · 66.7%')).toHaveLength(2);
  expect(screen.getByText('42 ms')).toBeVisible();
  await user.click(screen.getByText('Feed health and observation quality'));
  expect(screen.getByText(/Kalshi REST · Request failed/)).toBeVisible();
  expect(screen.getByText(/Source age 1 sec/)).toBeVisible();
  const selection = screen.getByRole('combobox', { name: 'Saved observation (UTC)' });
  await user.selectOptions(selection, '1');
  expect(screen.getByText('Incumbent fallback')).toBeVisible();
  expect(screen.getByText('No directional horizons were recorded.')).toBeVisible();
  expect(screen.getByText('First observation')).toBeVisible();
  expect(screen.getByText(/Kalshi REST · Provider unavailable/)).toBeVisible();
  expect(screen.getByText(/Source age 7 sec/)).toBeVisible();
  expect(screen.queryByText('+$25.00')).toBeNull();
  await user.selectOptions(selection, '2');
  const metrics = screen.getByText('Versions, coverage and latency');
  if (!metrics.parentElement.open) await user.click(metrics);
  expect(screen.getByText('Projection failed')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Kalshi settlement comparison' })).toBeNull();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});
