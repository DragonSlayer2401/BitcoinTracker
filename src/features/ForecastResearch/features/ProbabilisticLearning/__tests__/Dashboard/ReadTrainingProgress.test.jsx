import { cleanup, render, screen, within } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import userEvent from '@testing-library/user-event';
import TrainingProgress from '../../components/TrainingProgress';
import { researchApi } from '@/services/research/research.api';
import { formatDateTime } from '@/utils/format.utils';

const mockProgress = jest.fn();
jest.mock('@/services/research/research.api', () => {
  const { createApi } = require('@reduxjs/toolkit/query/react');
  return {
    researchApi: createApi({
      reducerPath: 'researchApi',
      baseQuery: (request) => mockProgress(request),
      endpoints: () => ({}),
    }),
  };
});

const at = Date.UTC(2026, 11, 16, 22);
const progress = {
  status: 'collecting',
  eligible: 12,
  required: 480,
  percent: 2.5,
  ratePerDay: 38.5,
  estimatedReadyAt: at + 1050270000,
  asOf: at,
  lastSuccessfulAt: at - 840000,
  lastAttemptAt: null,
  nextReviewAt: at + 240000,
  lastReviewAt: at - 60000,
  firstShadowAt: null,
  exclusions: { pending_settlement: 2, missing_history: 1 },
  recorder: { health: 'observed', lastSeenAt: at - 1000 },
  pretraining: { status: 'insufficient_data', eligible: 70, required: 150 },
};
let store;
const mount = (response) => {
  mockProgress.mockResolvedValue(response);
  store = configureStore({
    reducer: { researchApi: researchApi.reducer },
    middleware: (defaults) => defaults().concat(researchApi.middleware),
  });
  render(
    <Provider store={store}>
      <TrainingProgress />
    </Provider>,
  );
  return userEvent.setup();
};

afterEach(() => {
  cleanup();
  store.dispatch(researchApi.util.resetApiState());
  mockProgress.mockReset();
});

it('shows the server-observed collection rate and separates pretraining from eligible live examples', async () => {
  const user = mount({ data: progress });
  const panel = within(await screen.findByRole('region', { name: 'V3 training progress' }));
  expect(mockProgress).toHaveBeenCalledTimes(1);
  expect(mockProgress).toHaveBeenCalledWith({
    url: 'probabilistic?view=progress',
    cache: 'no-store',
  });
  expect(panel.getByRole('progressbar', { name: /Eligible observations/ })).toHaveAttribute(
    'value',
    '2.5',
  );
  expect(panel.getByText('12 of 480 eligible · 2.5%')).toBeVisible();
  expect(panel.getByText('Recorder · Recent activity')).toBeVisible();
  await user.tab();
  expect(panel.getByText('Training schedule and exclusions')).toHaveFocus();
  await user.click(panel.getByText('Training schedule and exclusions'));
  expect(panel.getByText('38.5 eligible per day')).toBeVisible();
  for (const key of ['estimatedReadyAt', 'lastSuccessfulAt', 'nextReviewAt', 'lastReviewAt']) {
    expect(panel.getByText(formatDateTime(progress[key]))).toBeVisible();
  }
  expect(panel.getByText(/70 of 150 examples/)).toBeVisible();
  expect(panel.getByText('pending settlement · 2')).toBeVisible();
  expect(panel.getByText('missing history · 1')).toBeVisible();
  expect(panel.getByText('Last training attempt').parentElement).toHaveTextContent('None recorded');
});

it('reports a failed review and stale recorder while withholding an estimate without observations', async () => {
  const user = mount({
    data: {
      ...progress,
      ratePerDay: null,
      eligible: 0,
      percent: 0,
      lastAttemptAt: at - 1000,
      lastFailureAt: at - 500,
      retryAt: at + 30000,
      recorder: { health: 'stale' },
      pretraining: {
        status: 'experimental',
        eligible: 190,
        required: 150,
        publishedAt: at - 30000,
      },
    },
  });
  expect(await screen.findByText(/Training failed. Retry scheduled/)).toBeVisible();
  expect(screen.getByText('Recorder · Activity overdue')).toBeVisible();
  expect(screen.getByText('Collecting outcomes')).toBeVisible();
  expect(
    screen.getByText('Historical model · unvalidated. Waiting for the first eligible prediction.'),
  ).toBeVisible();
  await user.click(screen.getByText('Training schedule and exclusions'));
  expect(screen.getByText('Waiting for a measurable collection rate')).toBeVisible();
  expect(screen.queryByText(formatDateTime(progress.estimatedReadyAt))).toBeNull();
  expect(screen.getByText('Last training attempt').parentElement).toHaveTextContent(
    formatDateTime(at - 1000),
  );
});
it('keeps service failure distinct from zero eligible observations', async () => {
  mount({ error: { status: 503 } });
  expect(await screen.findByText(/Training progress unavailable/)).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
});
