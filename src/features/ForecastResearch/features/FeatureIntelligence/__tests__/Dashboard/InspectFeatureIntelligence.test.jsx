import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { researchApi } from '@/services/research/research.api';
import ModelResearch from '../../../ProbabilisticLearning/components/ModelResearch';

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

const startsAt = Date.UTC(2026, 11, 17, 3);
const models = [
  { id: 'base', label: 'Technical', version: 'V2', algorithm: 'rules' },
  {
    id: 'v3',
    label: 'Historical',
    version: 'V3',
    algorithm: 'logistic',
    artifactId: 'published-model',
    accuracy: 0.5,
    scored: 2,
  },
  { id: 'later', name: 'G', label: 'V3.1 · T+5 · G', version: 'V3.1', checkpoint: 'T+5' },
  {
    id: 'context-T-60-expanded',
    name: 'expanded',
    label: 'V3.1 · T-60 · expanded',
    version: 'V3.1',
    checkpoint: 'T-60',
  },
];
const shared = {
  shared: 2,
  agreement: 0.5,
  disagreement: 0.5,
  scored: 2,
  corrected: 1,
  spoiled: 0,
  bothIncorrect: 1,
};
const report = {
  asOf: startsAt + 3_600_000,
  models,
  independence: [
    {
      left: 'V2',
      right: 'V3',
      ...shared,
      byRegime: { trend: shared },
      byMaturity: { late: shared },
    },
  ],
  failures: [
    {
      modelId: 'v3',
      scored: 2,
      failed: 1,
      byEvent: { 'Support failure': { scored: 1, failed: 1 } },
      examples: ['old'],
    },
  ],
};
const selected = {
  key: 'ema',
  name: 'EMA change',
  value: 2,
  coefficient: 0.2,
  importance: 0.4,
  category: 'Trend',
  available: true,
  selected: true,
  definition: 'Difference between successive averages.',
  status: 'material',
  timeframe: '5m',
};
const registry = {
  counts: { registered: 3, available: 2, active: 1, material: 1 },
  rows: [
    selected,
    {
      key: 'flow',
      name: 'Buying pressure',
      value: 0,
      available: true,
      selected: false,
      category: 'Pressure',
      status: 'excluded',
      reason: 'Outside the fitted feature set.',
    },
    {
      key: 'analog',
      name: 'Similar cases',
      category: 'History',
      available: false,
      selected: false,
      status: 'insufficient_coverage',
    },
  ],
};
const issued = { modelId: 'v3', direction: 'UP', probabilityUp: 1 / (1 + Math.exp(-0.4)) };
const predictions = [
  { ...issued, id: 'new', startsAt, outcome: 'UP' },
  { ...issued, id: 'old', startsAt: startsAt - 900_000, outcome: 'DOWN' },
];
const explanation = {
  method: 'logistic',
  intercept: 0,
  baselineScore: 0,
  baselineProbabilityUp: 0.5,
  score: 0.4,
  rawProbabilityUp: issued.probabilityUp,
  probabilityUp: issued.probabilityUp,
  calibration: { method: 'none' },
  direction: 'UP',
  terms: [
    {
      ...selected,
      effect: 0.4,
      center: 0,
      scale: 1,
      transformed: 2,
      standardized: 2,
      missingFlag: false,
    },
  ],
  sensitivity: [{ family: 'Trend', share: 1, flipped: false, probabilityUp: 0.5 }],
  contradictions: ['Momentum slowed.'],
};
const research = {
  eligible: 480,
  required: 480,
  folds: [{ periods: { training: { first: startsAt, last: startsAt, count: 190 } }, usable: true }],
  effectiveness: {
    ema: {
      count: 48,
      upRate: 0.5,
      downRate: 0.5,
      baseline: 0.48,
      difference: 0.02,
      interval: [0.4, 0.6],
      threshold: 0,
      regimes: { range: { count: 12, upRate: 0.25 } },
    },
  },
  ablations: [
    {
      family: 'Trend',
      count: 96,
      assessment: 'Descriptive only',
      better: 3,
      worse: 2,
      brier: -0.007,
    },
  ],
};
const reply = ({ url, params }) => {
  if (url === 'probabilistic') return { data: { status: 'awaiting_recorder' } };
  if (params?.model === 'v3')
    return {
      data: { registry, predictions, research, drift: { warnings: ['Selection changed.'] } },
    };
  if (params?.model === 'base')
    return {
      data: { predictions: [{ modelId: 'base', id: 'rule', startsAt, direction: 'DOWN' }] },
    };
  if (params?.model) return { data: { predictions: [] } };
  if (params?.id === 'rule') return { data: { explanation: null } };
  if (params?.id)
    return {
      data: {
        explanation,
        registry,
        artifactId: params.id === 'old' ? 'earlier-model' : 'published-model',
        review:
          params.id === 'old'
            ? { outcome: 'DOWN', hit85: false, events: ['Support failure'] }
            : { outcome: 'UP', hit85: true },
      },
    };
  return { data: report };
};

const openDashboard = async (respond = reply) => {
  const store = configureStore({
    reducer: { researchApi: researchApi.reducer },
    middleware: (getDefault) => getDefault().concat(researchApi.middleware),
  });
  const user = userEvent.setup();
  mockReport.mockImplementation(respond);
  const { unmount } = render(
    <Provider store={store}>
      <ModelResearch />
    </Provider>,
  );
  const click = (name) => user.click(screen.getByRole('button', { name }));
  await click('Model research');
  await screen.findByText(/hasn’t started V3/);
  expect(mockReport).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('tab', { name: 'Feature intelligence' }));
  return {
    user,
    click,
    close: () => {
      unmount();
      store.dispatch(researchApi.util.resetApiState());
    },
  };
};

it('loads only requested reports and keeps zero, absence and exclusion distinct while sorting and filtering', async () => {
  const { user, click, close } = await openDashboard();
  expect(await screen.findByText('Selection changed.')).toBeVisible();
  expect(mockReport).toHaveBeenCalledWith({
    url: 'feature-intelligence',
    params: { model: 'v3' },
    cache: 'no-store',
  });
  expect(screen.getByText('50.0%')).toBeVisible();
  await click('Feature registry');
  const region = screen.getByRole('region', { name: 'Feature registry table' });
  expect(region).toHaveAttribute('tabindex', '0');
  await click('Value');
  expect(within(region).getByRole('columnheader', { name: 'Value' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  expect(within(region).getAllByRole('rowheader')[0]).toHaveTextContent('Buying pressure');
  expect(within(region).getByRole('cell', { name: '0' })).toBeVisible();
  await click('Value');
  expect(within(region).getAllByRole('rowheader')[0]).toHaveTextContent('EMA change');
  await click('EMA change');
  expect(screen.getByText(selected.definition)).toBeVisible();
  await user.type(screen.getByRole('searchbox', { name: 'Search features' }), 'pressure');
  expect(screen.queryByText('EMA change')).not.toBeInTheDocument();
  expect(screen.getByText('Outside the fitted feature set.')).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Availability' }), 'false');
  expect(screen.getByText('No matching features.')).toBeVisible();
  await user.clear(screen.getByRole('searchbox'));
  expect(within(screen.getByRole('table')).getByText('insufficient coverage')).toBeVisible();
  close();
});

it('links verified failures to their original artifact and separates unavailable evidence, probability and log odds', async () => {
  const { user, click, close } = await openDashboard();
  await screen.findByText('Selection changed.');
  await click('Failure analysis');
  expect(screen.getByText('Support failure')).toBeVisible();
  await click(/Settled DOWN/);
  expect(await screen.findByText('Artifact · earlier-model')).toBeVisible();
  expect(screen.getByText('EMA change · +0.4')).toBeVisible();
  expect(screen.getByText('Contribution waterfall · UP log odds')).toBeVisible();
  expect(screen.getByText('Momentum slowed.')).toBeVisible();
  expect(screen.getByText('Support failure')).toBeVisible();
  await user.click(screen.getByText('Excluded observations · 1'));
  expect(screen.getByText('Outside the fitted feature set.')).toBeVisible();
  await user.click(screen.getByText('Unavailable observations · 1'));
  expect(screen.getByText('Similar cases')).toBeVisible();
  await user.click(screen.getByText('Probability sensitivity by group'));
  expect(screen.getByRole('cell', { name: /^-9.* pp$/ })).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Recorded prediction' }), 'new');
  expect(await screen.findByText('Artifact · published-model')).toBeVisible();
  expect(screen.queryByText('Support failure')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Model and checkpoint' }), 'base');
  expect(await screen.findByText(/V2 used a technical rule/)).toBeVisible();
  expect(screen.queryByText('EMA change · +0.4')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Model and checkpoint' }), 'later');
  expect(await screen.findByText('Waiting for eligible recorded calls.')).toBeVisible();
  close();
});

it('separates historical rates from retrained comparisons and agreement on the same rounds', async () => {
  const { user, click, close } = await openDashboard();
  await screen.findByText('Selection changed.');
  await click('Feature effectiveness');
  expect(screen.getByText('40.0% to 60.0%')).toBeVisible();
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Break down observations by' }),
    'regimes',
  );
  expect(screen.getByRole('rowheader', { name: 'range' })).toBeVisible();
  await user.click(screen.getByText('Family ablations'));
  expect(screen.getByText('Descriptive only')).toBeVisible();
  expect(screen.getByText('-0.007')).toBeVisible();
  await click('Model independence');
  const matrix = screen.getByRole('table', { name: 'Agreement matrix' });
  expect(within(matrix).getByRole('columnheader', { name: 'Shared failures' })).toBeVisible();
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Group shared predictions by' }),
    'byMaturity',
  );
  expect(screen.getByRole('rowheader', { name: 'late' })).toBeVisible();
  close();
});

it('distinguishes a pending review from a failed request and refreshes from the active section', async () => {
  let available = false;
  const { click, close } = await openDashboard((request) =>
    request.url === 'probabilistic'
      ? reply(request)
      : available
        ? { data: {} }
        : { error: { status: 503 } },
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh results to retry');
  available = true;
  await click('Refresh results');
  expect(await screen.findByText(/waiting for the first recorder review/)).toBeVisible();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  close();
});

it('keeps the archive refit and held-out diagnostics separate from live and pending fits', async () => {
  const audit = {
    refitExact: true,
    reviewed: 501,
    eligible: 480,
    purged: 6,
    keys: ['ema'],
    columns: [selected],
    policy: { ridge: 0.05 },
    intercept: 0.1,
    selectionBrier: { raw: 0.24, platt: 0.26 },
    calibrationMethod: 'none',
    exclusions: { missing_chart: 21 },
    stages: {
      training: { scored: 190, actualUp: 102, predictedUp: 100, association: { ema: 0.1 } },
      test: { scored: 96, actualUp: 40, predictedUp: 80, correct: 42, association: { ema: -0.1 } },
    },
    effects: [{ ...selected, meanSigned: -0.2, meanAbsolute: 0.4 }],
    correlations: { strongest: [] },
    rawPermutation: [{ feature: 'ema', brierIncrease: -0.003 }],
  };
  const { user, close } = await openDashboard((request) =>
    request.params?.model === 'v3' ? { data: { registry, audit } } : reply(request),
  );
  await user.click(await screen.findByText(/42 correct in 96 held-out rounds/));
  expect(screen.getByText('missing chart · 21')).toBeVisible();
  expect(
    within(screen.getByRole('table', { name: 'Historical fitted columns' })).getByText('-0.003'),
  ).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Model and checkpoint' }), 'later');
  expect(await screen.findByText(/Pending initial training/)).toBeVisible();
  expect(screen.queryByText('missing chart · 21')).not.toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Model and checkpoint' })).toHaveDisplayValue(
    'V3.1 · T+5 · G · Combined context',
  );
  expect(
    screen.getByRole('option', { name: 'V3.1 · T-60 · Expanded research' }),
  ).toBeInTheDocument();
  close();
});

it('shows sensitivity and regime counts from the same publication as the registry', async () => {
  const group = { family: 'ema', count: 2, meanShare: 0.6, dominant: 1, flips: 1 };
  const period = {
    count: 1,
    scored: 1,
    first: startsAt,
    last: startsAt,
    accuracy: 1,
    byRegime: { bullish: { accuracy: 1, scored: 1 } },
    sensitivity: [{ ...group, count: 1, meanShare: 0.8 }],
  };
  const { user, close } = await openDashboard((request) =>
    request.params?.model === 'v3'
      ? {
          data: {
            model: { ...models[1], artifactId: 'latest-fit' },
            registry,
            sensitivity: [group],
            drift: {
              periods: [
                period,
                {
                  ...period,
                  first: startsAt + 900_000,
                  last: startsAt + 900_000,
                  accuracy: 0,
                  byRegime: {},
                  sensitivity: [{ ...group, count: 1, meanShare: 0.4 }],
                },
              ],
            },
          },
        }
      : reply(request),
  );
  expect(await screen.findByText('Artifact · latest-fit')).toBeVisible();
  expect(screen.getByText('EMA movement')).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sensitivity period' }), '1');
  expect(screen.getByText('40.0%')).toBeVisible();
  await user.click(screen.getByText('Accuracy by period and market regime'));
  expect(screen.getByText('bullish')).toBeVisible();
  close();
});

it('keeps contextual event probabilities and aligned contributions separate from settlement', async () => {
  const base = {
    probability: 0.5,
    rawProbability: 0.5,
    intercept: 0,
    score: 0,
    calibration: { method: 'none' },
    terms: [],
  };
  const ridge = {
    ...base,
    probability: 0.7,
    rawProbability: 0.7,
    score: Math.log(7 / 3),
    terms: [
      {
        key: 'legProgress',
        value: 1,
        transformed: 1,
        center: 0,
        scale: 1,
        standardized: 1,
        coefficient: Math.log(7 / 3),
        effect: Math.log(7 / 3),
      },
    ],
  };
  const { user, click, close } = await openDashboard((request) => {
    if (request.params?.model === 'later')
      return { data: { predictions: [{ ...predictions[0], modelId: 'later' }] } };
    if (request.params?.id)
      return { data: { ...reply(request).data, events: [{ name: 'reversal', base, ridge }] } };
    return reply(request);
  });
  await screen.findByText('Selection changed.');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Model and checkpoint' }), 'later');
  await click('Prediction breakdown');
  await user.click(await screen.findByText('Supplemental event estimates'));
  await user.click(screen.getByText('Reversal · baseline 50.0% · contextual 70.0%'));
  expect(screen.getByText(/do not enter the settlement decision/)).toBeVisible();
  const table = screen.getByRole('table', { name: 'Reversal · Contextual event contributions' });
  expect(within(table).getByText('+0.8473')).toBeVisible();
  expect(screen.getByText('EMA change · +0.4')).toBeVisible();
  close();
});
