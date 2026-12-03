import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Forecasting from '../../../../Forecasting';
import useRoundMonitoring from '../../hooks/useRoundMonitoring';
import { getOpeningRound } from '../../utils/roundSchedule.utils';

const start = Date.UTC(2026, 11, 1, 4);
const round = getOpeningRound(start);
const next = getOpeningRound(round.expiresAt);
const at = start + 66_000;
const originalFetch = global.fetch;
const response = (assessment) =>
  Promise.resolve({ ok: true, json: () => Promise.resolve({ assessment }) });
const createAssessment = (entry, time = at) => ({
  schemaVersion: 'round-monitoring-v1',
  id: entry.key + '/' + time,
  observedAt: time,
  issuedAt: time,
  round: entry,
  openingIssuedAt: entry.startsAt,
  openingDecisionAt: entry.startsAt,
  thesis: {
    status: 'invalidated',
    reason: 'failed_reclaim',
    regime: 'bearish',
    recovery: {
      status: 'adverse',
      observedSlotCount: 10,
      futureSlotCount: 50,
      remainingMs: 92_000,
    },
  },
  positions: [
    {
      id: 'advisor/1',
      basis: 'simulated',
      account: 'advisor',
      side: 'UP',
      quantity: 2,
      action: 'SELL UP',
      holdingStatus: 'held',
      reason: 'net_exit_exceeds_hold_value',
      fillAt: entry.startsAt + 500,
      economics: { netExitProceeds: 1.23, holdValue: 0.04, fees: 0.01, validUntil: time + 1500 },
    },
  ],
});

const DashboardForecast = ({ now = at, selected = round }) => {
  const monitoring = useRoundMonitoring(now, selected.startsAt);
  const opening = {
    startsAt: selected.startsAt,
    record: {
      round: selected,
      technicalIssuedAt: selected.startsAt,
      status: 'issued',
      decision: { side: 'UP', issuedAt: selected.startsAt },
    },
  };
  return (
    <Forecasting
      now={now}
      marketData={{}}
      estimates={{}}
      opening={opening}
      monitoring={monitoring}
    />
  );
};
const showDetails = () => fireEvent.click(screen.getByRole('button', { name: 'Forecast details' }));
const forecast = () => {
  const dialog = screen.queryByRole('dialog', { name: 'Forecast details' });
  return dialog ? within(dialog) : screen;
};
const monitored = () => within(forecast().getByRole('region', { name: 'Round monitoring' }));
const guidance = () => within(screen.getByRole('region', { name: 'Position guidance' }));
const priceCall = () =>
  within(forecast().getByRole('region', { name: 'Original round prediction' }));

it('shows finality for an unfilled order without implying an owned position', async () => {
  const assessment = createAssessment(round, round.expiresAt);
  assessment.outcome = { result: 'yes' };
  assessment.positions = [
    {
      id: 'pending/1',
      account: 'paper',
      basis: 'simulated',
      side: 'UP',
      holdingStatus: 'pending',
      quantity: 0,
      fillId: null,
      action: 'SETTLED',
      reason: 'market_settled_without_observed_entry_fill',
    },
  ];
  global.fetch = jest.fn((_url, options) => response(options.method === 'GET' ? assessment : null));
  render(<DashboardForecast now={round.expiresAt + 2000} />);
  showDetails();
  expect(await monitored().findByText('SETTLED')).toBeVisible();
  expect(monitored().getByText('No entry fill recorded')).toBeVisible();
  expect(monitored().queryByText('Current thesis')).toBeNull();
  expect(monitored().queryByText('Recovery outlook')).toBeNull();
});
beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(at);
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

it('preserves the original call and suppresses an expired sale quote before the next observation', async () => {
  jest.useFakeTimers({ now: at });
  try {
    const assessment = createAssessment(round);
    assessment.positions.unshift({
      id: 'hyp/1',
      basis: 'hypothetical',
      side: 'DOWN',
      action: 'HOLD DOWN',
    });
    global.fetch = jest.fn(() => response(assessment));
    render(<DashboardForecast />);
    expect(await guidance().findByText('Simulated advisor account · UP')).toBeVisible();
    expect(guidance().getByText('SELL UP')).toBeVisible();
    expect(guidance().getByText('Hypothetical position · DOWN')).toBeVisible();
    expect(guidance().getByText('HOLD DOWN')).toBeVisible();
    expect(screen.queryByText('$1.23')).toBeNull();
    showDetails();
    expect(await monitored().findByText('SELL UP')).toBeVisible();
    expect(monitored().getByText('HOLD DOWN')).toBeVisible();
    expect(monitored().getByText('Simulated advisor account · UP')).toBeVisible();
    expect(monitored().getByText('$1.23')).toBeVisible();
    expect(priceCall().getByText('UP')).toBeVisible();
    act(() => jest.advanceTimersByTime(1500));
    expect(await monitored().findByText('Exit quote expired')).toBeVisible();
    expect(monitored().queryByText('SELL UP')).toBeNull();
    expect(monitored().queryByText('$1.23')).toBeNull();
    expect(monitored().getByText('10 readings observed · 50 future')).toBeVisible();
    fireEvent.click(forecast().getByRole('button', { name: 'Close' }));
    expect(guidance().getByText('Exit quote expired')).toBeVisible();
    expect(screen.queryByText('SELL UP')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('uses the response receipt clock between dashboard ticks and shows a supported reversal immediately', async () => {
  const time = at + 450;
  Date.now.mockReturnValue(time);
  let current = createAssessment(round, time);
  global.fetch = jest.fn(() => response(current));
  const view = render(<DashboardForecast />);
  expect(await screen.findByText('SELL UP')).toBeVisible();
  current = createAssessment(round, at + 2000);
  current.positions[0].action = 'HOLD UP';
  view.rerender(<DashboardForecast now={at + 2000} />);
  expect(await guidance().findByText('HOLD UP')).toBeVisible();
  expect(screen.queryByText('SELL UP')).toBeNull();
  view.rerender(<DashboardForecast now={at + 20_000} />);
  expect(await guidance().findByText('Awaiting a fresh recommendation')).toBeVisible();
  expect(guidance().queryByText('HOLD UP')).toBeNull();
});

it('explains an incomplete comparison without presenting a sale or an invented hold value', async () => {
  const assessment = createAssessment(round);
  assessment.positions[0] = {
    ...assessment.positions[0],
    action: 'HOLD — ELEVATED RISK',
    reason: 'recovery_or_hold_value_unresolved',
    economics: {
      ...assessment.positions[0].economics,
      holdValue: null,
      reason: 'qualified_hold_value_unavailable',
    },
  };
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(await guidance().findByText('HOLD — ELEVATED RISK')).toBeVisible();
  expect(
    guidance().getByText('The available evidence leaves the value of holding unresolved.'),
  ).toBeVisible();
  expect(screen.queryByText('Exit comparison · Qualified hold value unavailable')).toBeNull();
  showDetails();
  expect(await monitored().findByText('HOLD — ELEVATED RISK')).toBeVisible();
  expect(monitored().getByText('Exit comparison · Qualified hold value unavailable')).toBeVisible();
  expect(monitored().queryByText('Value of holding')).toBeNull();
  expect(monitored().queryByText('SELL UP')).toBeNull();
});

it('starts with a held position and keeps the chosen account through a reordered assessment', async () => {
  const user = userEvent.setup();
  let assessment = createAssessment(round);
  const advisor = assessment.positions[0];
  const settled = {
    ...advisor,
    id: 'paper/1',
    account: 'paper',
    action: 'SETTLED',
    holdingStatus: 'settled',
  };
  const paper = { ...advisor, id: 'paper/2', account: 'paper', side: 'DOWN', action: 'HOLD DOWN' };
  assessment.positions = [settled, advisor, paper];
  global.fetch = jest.fn(() => response(assessment));
  const view = render(<DashboardForecast />);
  const picker = await guidance().findByRole('combobox', { name: 'Position to inspect' });
  expect(guidance().getByText('SELL UP')).toBeVisible();
  await user.type(picker, 'Paper account');
  expect(screen.getAllByRole('option')).toHaveLength(2);
  await user.click(screen.getByRole('option', { name: /Paper account · DOWN/ }));
  expect(guidance().getByText('HOLD DOWN')).toBeVisible();
  expect(guidance().queryByText('SELL UP')).toBeNull();

  assessment = createAssessment(round, at + 2000);
  assessment.positions = [advisor, { ...paper, action: 'HOLD — ELEVATED RISK' }, settled];
  view.rerender(<DashboardForecast now={at + 2000} />);
  expect(await guidance().findByText('HOLD — ELEVATED RISK')).toBeVisible();
  expect(guidance().getByText('2. Paper account · DOWN')).toBeVisible();
  showDetails();
  expect(monitored().getByText('SETTLED')).toBeVisible();
  expect(monitored().getByText('HOLD — ELEVATED RISK')).toBeVisible();
});

it('discards assessments linked to a different opening decision on the same schedule', async () => {
  global.fetch = jest.fn(() =>
    response({ ...createAssessment(round), openingDecisionAt: start + 1 }),
  );
  render(<DashboardForecast />);
  showDetails();
  expect(
    await monitored().findByText('Waiting for an assessment of the recorded opening.'),
  ).toBeVisible();
  expect(monitored().queryByText('SELL UP')).toBeNull();
  fireEvent.click(forecast().getByRole('button', { name: 'Close' }));
  expect(guidance().getByText('Waiting for an assessment of the recorded opening.')).toBeVisible();
  expect(screen.queryByText('SELL UP')).toBeNull();
});

it('retains the assessment timestamp in monitoring history without a second countdown', async () => {
  const assessment = createAssessment(round);
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(await guidance().findByText('SELL UP')).toBeVisible();
  expect(screen.queryByText('Time left at assessment')).toBeNull();
  expect(screen.queryByText('01:32')).toBeNull();
  showDetails();
  const assessed = monitored().getByText('Assessed');
  expect(assessed.querySelector('time')).toHaveAttribute('datetime', new Date(at).toISOString());
  expect(monitored().queryByText('Time left at assessment')).toBeNull();
  expect(monitored().queryByText('01:32')).toBeNull();
});

it('ignores an older selected-round read and keeps a failed refresh from presenting an old recommendation', async () => {
  const current = createAssessment(round);
  const older = {
    ...createAssessment(round, at - 2000),
    thesis: { status: 'viable' },
    positions: [],
  };
  let sendRead;
  let fails = false;
  global.fetch = jest.fn((_url, options) => {
    if (options.method === 'GET')
      return new Promise((resolve) => {
        sendRead = resolve;
      });
    return fails ? Promise.reject(new Error('offline')) : response(current);
  });
  const view = render(<DashboardForecast />);
  showDetails();
  expect(await monitored().findByText('Invalidated')).toBeVisible();
  await act(async () => sendRead(await response(older)));
  expect(monitored().queryByText('Viable')).toBeNull();
  fails = true;
  view.rerender(<DashboardForecast now={at + 2000} />);
  expect(await monitored().findByText('Refresh unavailable. Retrying.')).toBeVisible();
  expect(monitored().queryByText('SELL UP')).toBeNull();
  expect(monitored().getByText('Invalidated')).toBeVisible();
  expect(priceCall().getByText('UP')).toBeVisible();
  fireEvent.click(forecast().getByRole('button', { name: 'Close' }));
  expect(guidance().queryByText('SELL UP')).toBeNull();
});

it('continues observing the active round while another round is selected and ignores a late response after rollover', async () => {
  let finishOld;
  let current = round;
  const post = jest.fn(() =>
    current === round
      ? new Promise((resolve) => {
          finishOld = resolve;
        })
      : response({
          ...createAssessment(next, next.startsAt),
          positions: [
            {
              id: 'hyp/1',
              basis: 'hypothetical',
              side: 'DOWN',
              quantity: 1,
              action: 'HOLD DOWN',
            },
          ],
        }),
  );
  global.fetch = jest.fn((_url, options) => (options.method === 'POST' ? post() : response(null)));
  const view = render(<DashboardForecast selected={next} />);
  showDetails();
  expect(
    await monitored().findByText('Waiting for an assessment of the recorded opening.'),
  ).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  current = next;
  view.rerender(<DashboardForecast selected={next} now={next.startsAt} />);
  expect(await monitored().findByText('HOLD DOWN')).toBeVisible();
  expect(monitored().getByText('Hypothetical position · DOWN')).toBeVisible();
  await act(async () => finishOld(await response(createAssessment(round))));
  expect(monitored().getByText('HOLD DOWN')).toBeVisible();
  expect(monitored().queryByText('SELL UP')).toBeNull();
  expect(
    global.fetch.mock.calls
      .filter(([, opts]) => opts.method === 'POST')
      .every(([url, opts]) => url === '/api/research/round-monitoring' && opts.body === undefined),
  ).toBe(true);
});

it.each(['EXITED', 'SETTLED'])(
  'retains the recorded %s state after close and does not suggest another position',
  async (action) => {
    const assessment = createAssessment(round, round.expiresAt);
    assessment.positions[0] = {
      ...assessment.positions[0],
      action,
      holdingStatus: action.toLowerCase(),
    };
    assessment.outcome = action === 'SETTLED' ? { result: 'no' } : null;
    global.fetch = jest.fn((_url, opts) => response(opts.method === 'GET' ? assessment : null));
    render(<DashboardForecast now={round.expiresAt + 30_000} />);
    showDetails();
    expect(await monitored().findByText(action)).toBeVisible();
    expect(monitored().queryByText('$1.23')).toBeNull();
    if (action === 'SETTLED') expect(monitored().getByText('Official result · DOWN')).toBeVisible();
    expect(priceCall().getByText('UP')).toBeVisible();
  },
);
