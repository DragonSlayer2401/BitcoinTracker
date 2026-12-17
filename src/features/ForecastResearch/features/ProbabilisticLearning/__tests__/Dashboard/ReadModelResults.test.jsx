import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { researchApi } from '@/services/research/research.api';
import ModelResearch from '../../components/ModelResearch';
import StudyResults from '../../components/StudyResults';
import { prospectiveMetrics } from '../../utils/prospective.utils';
import OpeningPrediction from '@/features/Forecasting/features/RoundForecast/components/OpeningPrediction';

const mockReport = jest.fn();
jest.mock('@/services/research/research.api', () => {
  const { createApi } = require('@reduxjs/toolkit/query/react');
  return {
    researchApi: createApi({
      reducerPath: 'researchApi',
      baseQuery: (request) => mockReport(request),
      endpoints: () => ({}),
    }),
  };
});
const start = Date.UTC(2026, 11, 16, 21, 45);
const cutoff = start - 60000;
it('keeps the original opening separate from a contrary shadow probability and illustrative chart', async () => {
  const user = userEvent.setup();
  const forecast = {
    role: 'shadow',
    direction: 'DOWN',
    probabilityUp: 0.4,
    probabilityDown: 0.6,
    calibrationStatus: 'uncalibrated',
    issuedAt: cutoff,
    modelVersion: 'bitcoin-probabilistic-v3',
    timing: {
      horizonMs: 960000,
      observationAgeMs: 0,
      openingWindow: { endAt: start },
      closingWindow: { endAt: start + 900000 },
    },
    evidence: {
      anchor: { price: 100 },
      pattern: 'doji',
      chartDirection: 'bullish',
      opposing: ['Weakening volume'],
    },
    distribution: {
      status: 'estimated',
      count: 25,
      opening: { lower: 90, upper: 110 },
      closing: { lower: 85, upper: 115 },
      scenarios: [{ name: 'down', weight: 0.6 }],
    },
  };
  render(
    <OpeningPrediction
      now={start}
      opening={{
        startsAt: start,
        record: {
          decision: { side: 'UP', issuedAt: cutoff },
          technical: {},
          probabilistic: forecast,
        },
      }}
    />,
  );
  expect(screen.getByText('UP')).toBeVisible();
  expect(screen.getByText('V3 experimental')).toBeVisible();
  expect(screen.getByText('DOWN')).toBeVisible();
  expect(screen.getByText('Models disagree')).toBeVisible();
  expect(screen.getByText(/V3 settlement · UP 40% · DOWN 60%/)).toBeVisible();
  expect(screen.getByText('Uncalibrated · awaiting live validation')).toBeVisible();
  expect(screen.getByText(/middle 80% of 25/)).toBeVisible();
  await user.click(screen.getByText('Technical evidence at the cutoff'));
  expect(screen.getByText('Weakening volume')).toBeVisible();
});

it('shows the incumbent evidence during collection without presenting a shadow win rate', async () => {
  const user = userEvent.setup();
  const overall = prospectiveMetrics([
    { startsAt: start, v2Direction: 'DOWN', outcome: 'DOWN', valid: true },
  ]);
  render(
    <StudyResults
      report={{
        status: 'insufficient_data',
        pretraining: {
          validation: { scored: 10, correct: 4, accuracy: 0.4, brier: 0.27 },
          coin: { scored: 10, brier: 0.25 },
          prevalence: { scored: 10, brier: 0.26 },
          prospective: prospectiveMetrics([]),
        },
        eligible: 1,
        legacy: 0,
        overall,
        history: [],
        evaluations: [],
        recovery: {
          checkpoints: [],
          simulation: { eligible: 0, filled: 0, unavailable: 0, settled: 0, netProfit: null },
        },
      }}
    />,
  );
  expect(
    screen.getByText(/V2 settlement accuracy · 100.0% across 1 verified call\./),
  ).toBeVisible();
  expect(screen.queryByText('V3 shared')).not.toBeInTheDocument();
  await user.click(screen.getByText('Historical model · unvalidated'));
  expect(screen.getByText(/4 correct out of 10\. .*did not beat/)).toBeVisible();
  expect(screen.getByRole('table', { name: 'Historical model benchmarks' })).toBeVisible();
  expect(screen.getByText('No live predictions recorded yet.')).toBeVisible();
});

it('loads paired settlement results and calibration on demand and closes with Escape', async () => {
  const user = userEvent.setup();
  const metrics = prospectiveMetrics([
    {
      startsAt: start,
      valid: true,
      direction: 'UP',
      v2Direction: 'DOWN',
      probabilityUp: 0.6,
      outcome: 'UP',
    },
  ]);
  const store = configureStore({
    reducer: { researchApi: researchApi.reducer },
    middleware: (getDefault) => getDefault().concat(researchApi.middleware),
  });
  mockReport.mockResolvedValue({
    data: {
      status: 'ready',
      history: [
        { action: 'shadow', artifact_id: 'test-model', effective_open: start, recorded_at: cutoff },
      ],
      candidate: metrics,
      overall: metrics,
      eligible: 480,
      legacy: 45,
      asOf: start + 1000000,
      assessment: {
        accumulated: 1,
        required: 17442,
        reason: 'More prospective pairs are needed.',
        minimumDays: 30,
        comparison: { days: 1, gain: 1 },
      },
      evaluations: [],
      recovery: {
        simulation: { eligible: 0, filled: 0, unavailable: 0, settled: 0, netProfit: null },
        checkpoints: [],
      },
    },
  });
  render(
    <Provider store={store}>
      <ModelResearch />
    </Provider>,
  );
  expect(mockReport).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Model research' }));
  expect(await screen.findByText(/Frozen model · test-model/)).toBeVisible();
  expect(screen.getByText(/Official settlement · V2 active/)).toBeVisible();
  expect(screen.getByText(/Sequential review · Planning cap/)).toBeVisible();
  expect(screen.getByText(/V3 can qualify before the cap/)).toBeVisible();
  expect(screen.getByText('Preliminary')).toBeVisible();
  expect(screen.getByText('Not eligible')).toBeVisible();
  expect(
    screen.getAllByText(/1 settled pair · 1 disagreement · 1 corrected · 0 spoiled/)[0],
  ).toBeVisible();
  expect(
    screen.getAllByRole('region', { name: 'Prospective settlement scores table' })[0],
  ).toHaveAttribute('tabindex', '0');
  await user.click(screen.getAllByText('Calibration by predicted UP probability')[0]);
  expect(
    screen.getAllByRole('img', { name: 'Predicted versus observed UP probability' })[0],
  ).toBeVisible();
  await user.keyboard('{Escape}');
  await screen.findByRole('button', { name: 'Model research' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  store.dispatch(researchApi.util.resetApiState());
});
