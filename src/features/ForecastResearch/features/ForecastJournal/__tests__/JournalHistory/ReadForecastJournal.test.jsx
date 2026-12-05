import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { researchApi } from '@/services/research/research.api';
import ForecastJournal from '../../ForecastJournal';

const mockRequest = jest.fn();
jest.mock('@/services/research/research.api', () => {
  const { createApi } = require('@reduxjs/toolkit/query/react');
  return {
    researchApi: createApi({
      reducerPath: 'researchApi',
      baseQuery: (request) => mockRequest(request),
      endpoints: () => ({}),
    }),
  };
});

const start = new Date(2026, 11, 2, 16).getTime();
const interval = 15 * 60_000;
const entry = (roundsAgo, prediction, status) => ({
  startsAt: start - roundsAgo * interval,
  expiresAt: start - (roundsAgo - 1) * interval,
  issuedAt: start - roundsAgo * interval - 60_000,
  prediction,
  status,
});
const localTime = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
const expectRound = (journal, record, result) => {
  const row = journal.getByRole('row', {
    name: new RegExp(record.prediction + ' ' + result + '$'),
  });
  expect(row).toHaveTextContent(
    localTime.formatRange(record.startsAt, record.expiresAt).replace(/\s+/g, ' '),
  );
};
let store;
let removeListeners;
const openDashboardJournal = () => {
  store = configureStore({
    reducer: { [researchApi.reducerPath]: researchApi.reducer },
    middleware: (defaults) => defaults().concat(researchApi.middleware),
  });
  removeListeners = setupListeners(store.dispatch);
  render(
    <Provider store={store}>
      <ForecastJournal />
    </Provider>,
  );
  return userEvent.setup();
};
afterEach(() => {
  cleanup();
  removeListeners();
  store.dispatch(researchApi.util.resetApiState());
  mockRequest.mockReset();
});

it('updates a pending result in place and labels the cached score when the summary refresh fails', async () => {
  const accuracy = { correct: 0, incorrect: 1, scored: 1 };
  const newest = entry(0, 'DOWN', 'incorrect');
  const latest = { accuracy, entries: [newest], nextBefore: newest.startsAt };
  const older = { accuracy, entries: [entry(1, 'UP', 'pending')], nextBefore: null };
  mockRequest.mockImplementation(({ params }) => ({ data: params.before ? older : latest }));
  const user = openDashboardJournal();
  expect(await screen.findByText('0%')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'View journal' }));
  const journal = within(screen.getByRole('dialog', { name: 'Forecast journal' }));
  await user.click(journal.getByRole('button', { name: 'Older rounds' }));
  expect(await journal.findByRole('row', { name: /UP Pending/ })).toBeVisible();
  const scroller = journal.getByRole('table').closest('.modal-body');
  scroller.scrollTop = 40;
  const resolved = { ...older, entries: [entry(1, 'UP', 'correct')] };
  mockRequest.mockImplementation(({ params }) =>
    params.before ? { data: resolved } : { error: { status: 503, data: null } },
  );
  fireEvent.focus(window);
  expect(await journal.findByRole('row', { name: /UP Right/ })).toBeVisible();
  expect(journal.getByText('Page 2')).toBeVisible();
  expect(scroller.scrollTop).toBe(40);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('Last loaded')).toBeVisible();
  expect(screen.getByText('0 of 1 scored calls')).toBeVisible();
});

it('shows only the 85¢ hit rate and lets a reader page through saved calls', async () => {
  const accuracy = { correct: 2, incorrect: 1, scored: 3 };
  const latest = {
    accuracy,
    entries: [
      entry(0, 'DOWN', 'pending'),
      entry(1, 'UP', 'correct'),
      entry(2, 'DOWN', 'incorrect'),
    ],
    nextBefore: start - 2 * interval,
    // A full research response also contains diagnostics and a separate review cursor.
    learning: { official: { correct: 1, scored: 4, accuracy: 0.25 } },
    reviews: [{ ...entry(3, null, null), issueStatus: 'missed' }],
    reviewNextBefore: null,
  };
  const history = {
    accuracy,
    entries: [entry(3, 'UP', 'pending'), entry(4, 'DOWN', 'pending'), entry(5, 'UP', 'correct')],
    nextBefore: null,
  };
  mockRequest.mockImplementation(({ params }) => ({ data: params.before ? history : latest }));
  const user = openDashboardJournal();
  expect(await screen.findByText('66.7%')).toBeVisible();
  expect(screen.getAllByText(/\d+%/)).toHaveLength(1);
  expect(screen.getByText('2 of 3 scored calls')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Forecast journal' })).toHaveTextContent(
    'Latest call DOWN · Pending',
  );
  expect(screen.getByRole('button', { name: 'Research data' })).toBeVisible();
  const trigger = screen.getByRole('button', { name: 'View journal' });
  await user.click(trigger);
  const journal = within(screen.getByRole('dialog', { name: 'Forecast journal' }));
  expectRound(journal, latest.entries[0], 'Pending');
  expectRound(journal, latest.entries[1], 'Right');
  expectRound(journal, latest.entries[2], 'Wrong');
  expect(journal.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
    'Round (local time)',
    'Call',
    'Result',
  ]);
  expect(journal.getAllByText(/\d+%/)).toHaveLength(1);
  expect(journal.queryByText(/settlement|correction|model history|recurring misses/i)).toBeNull();
  expect(journal.getByRole('button', { name: 'Newer rounds' })).toBeDisabled();
  await user.click(journal.getByRole('button', { name: 'Older rounds' }));
  expect(await journal.findByText('Page 2')).toBeVisible();
  expect(journal.getByText('66.7%')).toBeVisible();
  await journal.findByRole('row', { name: /UP Pending/ });
  expectRound(journal, history.entries[0], 'Pending');
  expectRound(journal, history.entries[1], 'Pending');
  expectRound(journal, history.entries[2], 'Right');
  expect(journal.getByRole('button', { name: 'Older rounds' })).toBeDisabled();
  expect(mockRequest).toHaveBeenCalledWith({
    url: 'forecast-journal',
    params: { view: 'calls', before: latest.nextBefore },
    cache: 'no-store',
  });
  await user.click(journal.getByRole('button', { name: 'Newer rounds' }));
  expect(journal.getByRole('row', { name: /DOWN Pending/ })).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(trigger).toHaveFocus();
});

it('retries a failed journal and distinguishes an empty history from zero accuracy', async () => {
  const empty = {
    accuracy: { correct: 0, incorrect: 0, scored: 0 },
    entries: [],
    nextBefore: null,
  };
  mockRequest
    .mockResolvedValueOnce({ error: { status: 503, data: null } })
    .mockResolvedValueOnce({ data: empty });
  const user = openDashboardJournal();
  expect(await screen.findByText('Unavailable')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'View journal' }));
  const journal = within(screen.getByRole('dialog', { name: 'Forecast journal' }));
  expect(journal.getByRole('alert')).toHaveTextContent('Could not load these rounds.');
  await user.click(journal.getByRole('button', { name: 'Retry' }));
  expect(await journal.findByText('No eligible UP or DOWN calls yet.')).toBeVisible();
  expect(journal.getByText('N/A')).toBeVisible();
  expect(journal.getByText('No scored calls')).toBeVisible();
  expect(journal.queryByText('0%')).toBeNull();
});

it('shows zero percent when every scored call was wrong', async () => {
  mockRequest.mockResolvedValue({
    data: {
      accuracy: { correct: 0, incorrect: 1, scored: 1 },
      entries: [entry(0, 'DOWN', 'incorrect')],
      nextBefore: null,
    },
  });
  openDashboardJournal();
  expect(await screen.findByText('0%')).toBeVisible();
  expect(screen.getByText('0 of 1 scored calls')).toBeVisible();
});

it('shows both local dates when a round ends at midnight', async () => {
  const startsAt = new Date(2026, 11, 31, 23, 45).getTime();
  const expiresAt = startsAt + interval;
  mockRequest.mockResolvedValue({
    data: {
      accuracy: { correct: 0, incorrect: 0, scored: 0 },
      entries: [{ ...entry(0, 'UP', 'pending'), startsAt, expiresAt }],
      nextBefore: null,
    },
  });
  const user = openDashboardJournal();
  await user.click(screen.getByRole('button', { name: 'View journal' }));
  const row = await screen.findByRole('row', { name: /UP Pending/ });
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  expect(row).toHaveTextContent(day.format(startsAt));
  expect(row).toHaveTextContent(day.format(expiresAt));
  expect(row).toHaveTextContent(localTime.format(startsAt).replace(/\s+/g, ' '));
  expect(row).toHaveTextContent(localTime.format(expiresAt).replace(/\s+/g, ' '));
});
