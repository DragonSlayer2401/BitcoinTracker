import { act, fireEvent, render, screen, within } from '@testing-library/react';
import Forecasting from '../../../../Forecasting';
import useRoundMonitoring from '../../hooks/useRoundMonitoring';
import { getOpeningRound } from '../../utils/roundSchedule.utils';

const start = Date.UTC(2026, 11, 1, 4);
const round = getOpeningRound(start);
const next = getOpeningRound(round.expiresAt);
const at = start + 66_000;
const originalFetch = global.fetch;
const upWarning = 'Confirmed reversal against the original UP call.';
const response = (assessment) =>
  Promise.resolve({ ok: true, json: () => Promise.resolve({ assessment }) });
const createAssessment = (entry, time = at, side = 'UP') => ({
  schemaVersion: 'round-monitoring-v1',
  id: entry.key + '/' + time,
  observedAt: time,
  issuedAt: time,
  round: entry,
  openingIssuedAt: entry.startsAt,
  openingDecisionAt: entry.startsAt,
  thesis: {
    side,
    observedAt: time,
    settlementRisk: {
      version: 'coinbase-minute-close-risk-v1',
      sourceId: 'coinbase-btc-usd',
      anchorAt: time,
      side,
      observedAt: time,
      status: 'available',
      adverseProbability: 0.98,
      adverseProbabilityLowerBound: 0.93,
      sampleCount: 100,
      projectedClose: { p10: 58450, p90: 58495 },
      currentPrice: 58480,
      target: 58500,
      requiredAdverseVelocityPerSecond: 0,
      recoveryGivenCrossing: 0.02,
    },
    guidance: 'CONSIDER_EARLY_SALE',
    guidanceValidUntil: Math.min(entry.expiresAt, time + 60_000),
    sourceId: 'coinbase-btc-usd',
    technicalDirection: side === 'UP' ? 'bullish' : 'bearish',
    status: 'invalidated',
    reason: 'corroborated_structural_failure',
    regime: side === 'UP' ? 'bearish' : 'bullish',
    evidence: {
      workingFrameSeconds: 60,
      invalidation: { price: 58518.29, breached: true, consecutiveOutside: 2 },
      adverseRegime: true,
    },
    recovery: {
      status: 'adverse',
      observedSlotCount: 10,
      futureSlotCount: 50,
      remainingMs: 92_000,
    },
  },
});

const DashboardForecast = ({ now = at, selected = round, side = 'UP' }) => {
  const monitoring = useRoundMonitoring(now, selected.startsAt);
  const opening = {
    startsAt: selected.startsAt,
    record: {
      round: selected,
      technicalIssuedAt: selected.startsAt,
      status: 'issued',
      decision: { side, issuedAt: selected.startsAt },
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
const warnings = () => within(screen.getByRole('region', { name: 'Live round warnings' }));
const priceCall = () =>
  within(forecast().getByRole('region', { name: 'Original round prediction' }));

it('keeps the original side and separates monitored settlement odds from a Coinbase warning', async () => {
  const assessment = createAssessment(round);
  assessment.recoveryEstimate = {
    direction: 'UP',
    status: 'Insufficient evidence',
    probabilityWin: null,
    settlement: { observedCount: 20, remainingCount: 40, requiredRemainingAverage: 58500 },
  };
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(await warnings().findByText(/Original UP call · Insufficient evidence/)).toBeVisible();
  expect(warnings().getByText(/BRTI · 20 of 60 samples received/)).toBeVisible();
  expect(warnings().getByText(/Coinbase benchmark/)).toBeVisible();
  expect(warnings().queryByText(/HOLD|early sale|confirmed reversal|stands/i)).toBeNull();
});

it('labels Coinbase risk, the closing price and recovery evidence while preserving Kalshi as the grading source', async () => {
  const assessment = createAssessment(round, at, 'UP');
  const risk = assessment.thesis.settlementRisk;
  Object.assign(risk, {
    version: 'coinbase-minute-close-risk-v1',
    sourceId: 'coinbase-btc-usd',
    reason: 'comparable_coinbase_closes',
    adverseCount: 100,
    projectedClose: { p10: 58_450, p90: 58_495 },
  });
  assessment.thesis.recovery = {
    sourceId: 'coinbase-btc-usd',
    status: 'estimated',
    requirement: {
      version: risk.version,
      side: 'UP',
      target: risk.target,
      currentPrice: risk.currentPrice,
      status: 'available',
      sampleCount: risk.sampleCount,
      possibleWins: 0,
    },
  };
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(
    await warnings().findByRole('heading', { name: 'Recovery unlikely on Coinbase' }),
  ).toBeVisible();
  expect(warnings().getByText(/comparable Coinbase windows/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Forecast details' }));
  expect(monitored().getByRole('heading', { name: 'Coinbase close estimate' })).toBeVisible();
  expect(monitored().getByText(/Kalshi reports the official result separately/)).toBeVisible();
});

it.each(['UP', 'DOWN'])(
  'shows the independent Coinbase trade direction on a trade-only %s opening',
  async (side) => {
    const assessment = createAssessment(round, at, side);
    Object.assign(assessment.thesis, {
      sourceId: 'coinbase-btc-usd',
      monitoringMethod: 'coinbase-trade-trend',
      settlementRisk: { side, status: 'unavailable', reason: 'fresh_coinbase_trade_required' },
      guidance: 'HOLD',
      status: 'deteriorating',
      reason: 'coinbase_trade_trend_against_original_call',
      evidence: {
        kind: 'coinbase-trade-trend',
        count: 2,
        first: { price: 50000, eventAt: at - 5000 },
        latest: { price: side === 'UP' ? 49900 : 50100, eventAt: at - 1000 },
      },
    });
    global.fetch = jest.fn(() => response(assessment));
    render(<DashboardForecast side={side} />);
    expect(
      await warnings().findByText(
        new RegExp('Coinbase trades moved against the original ' + side + ' call'),
      ),
    ).toBeVisible();
    expect(warnings().queryByText('Consider an early sale')).toBeNull();
  },
);

it('shows a weakening call and names the missing input when monitoring loses the original series', async () => {
  let assessment = createAssessment(round);
  assessment.thesis.status = 'deteriorating';
  assessment.thesis.evidence = { adverseRegime: true };
  Object.assign(assessment.thesis.settlementRisk, {
    adverseProbability: 0.65,
    adverseProbabilityLowerBound: 0.56,
  });
  assessment.thesis.guidance = 'HOLD';
  global.fetch = jest.fn(() => response(assessment));
  const view = render(<DashboardForecast />);
  expect(
    await warnings().findByText('Evidence is weakening for the original UP call.'),
  ).toBeVisible();
  assessment = createAssessment(round, at + 2000);
  Date.now.mockReturnValue(at + 2000);
  assessment.thesis = {
    side: 'UP',
    status: 'unavailable',
    reason: 'monitoring_series_mismatch',
    mismatch: { field: 'issue.series.sourceId', expected: 'coinbase-btc-usd', observed: null },
  };
  view.rerender(<DashboardForecast now={at + 2000} />);
  expect(await warnings().findByText('Monitoring unavailable.')).toBeVisible();
  expect(
    warnings().getByText(/The opening used Coinbase BTC–USD. This check received no price source./),
  ).toBeVisible();
  showDetails();
  expect(monitored().getByText('Monitoring unavailable.')).toBeVisible();
  expect(monitored().getByText(/The opening used Coinbase/)).toBeVisible();
});

it('shows the official result from a historical assessment while omitting its account positions', async () => {
  Date.now.mockReturnValue(round.expiresAt + 2000);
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
  expect(await monitored().findByText('Official result · UP')).toBeVisible();
  expect(monitored().queryByText('SETTLED')).toBeNull();
  expect(monitored().queryByText('No entry fill recorded')).toBeNull();
  expect(monitored().queryByText('Chart structure')).toBeNull();
  expect(monitored().queryByText('Recovery outlook')).toBeNull();
});
beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(at);
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

it('holds when a legacy live assessment only has a chart reversal and archived positions', async () => {
  const assessment = createAssessment(round);
  delete assessment.thesis.settlementRisk;
  delete assessment.thesis.guidance;
  assessment.positions = [
    {
      id: 'older-up',
      basis: 'hypothetical',
      side: 'UP',
      quantity: 1,
      action: 'SELL UP',
      economics: { netExitProceeds: 0.57 },
    },
    { id: 'older-down', basis: 'simulated', account: 'paper', side: 'DOWN', action: 'HOLD DOWN' },
  ];
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(await warnings().findByText(/Waiting for a current risk assessment/)).toBeVisible();
  expect(warnings().getByText('HOLD')).toBeVisible();
  expect(warnings().queryByText(upWarning)).toBeNull();
  expect(warnings().queryByText(/cash-out|hypothetical|sell up|hold down/i)).toBeNull();
  showDetails();
  expect(monitored().getByText(/Waiting for a current risk assessment/)).toBeVisible();
  expect(monitored().queryByText('Closing window')).toBeNull();
  expect(monitored().queryByText(/cash-out|hypothetical|sell up|hold down|0\.57/i)).toBeNull();
});

it('uses the receipt clock between dashboard ticks and labels stale warnings as historical', async () => {
  const time = at + 450;
  Date.now.mockReturnValue(time);
  global.fetch = jest.fn(() => response(createAssessment(round, time)));
  const view = render(<DashboardForecast />);
  expect(await warnings().findByText(upWarning)).toBeVisible();
  view.rerender(<DashboardForecast now={at + 20_000} />);
  expect(await warnings().findByText('Waiting for a fresh price assessment.')).toBeVisible();
  expect(warnings().getByText('Last recorded warning · ' + upWarning)).toBeVisible();
  expect(warnings().getByText('HOLD')).toBeVisible();
  expect(warnings().queryByText('Consider an early sale')).toBeNull();
});

it('returns to HOLD when trading status expires during a fresh settlement warning', async () => {
  const assessment = createAssessment(round);
  assessment.thesis.guidanceValidUntil = at + 1000;
  global.fetch = jest.fn(() => response(assessment));
  const view = render(<DashboardForecast />);
  expect(await warnings().findByText('Consider an early sale')).toBeVisible();
  view.rerender(<DashboardForecast now={at + 1000} />);
  expect(await warnings().findByText('HOLD')).toBeVisible();
  expect(warnings().getByText(upWarning)).toBeVisible();
  expect(warnings().queryByText('Consider an early sale')).toBeNull();
});

it.each(['DOWN', 'UP'])(
  'holds the locked %s call when chart structure fails far from the target',
  async (side) => {
    const time = round.expiresAt - 240_000;
    Date.now.mockReturnValue(time);
    const assessment = createAssessment(round, time, side);
    Object.assign(assessment.thesis.settlementRisk, {
      currentPrice: side === 'DOWN' ? 57949 : 59051,
      adverseProbability: 0.02,
      adverseProbabilityLowerBound: 0.005,
    });
    assessment.thesis.guidance = 'HOLD';
    global.fetch = jest.fn(() => response(assessment));
    render(<DashboardForecast now={time} side={side} />);
    expect(
      await warnings().findByText(/2\.0% estimated chance of an unfavorable Coinbase minute close/),
    ).toBeVisible();
    expect(warnings().getByText('HOLD')).toBeVisible();
    expect(warnings().queryByText(/weakening|confirmed reversal|early sale/i)).toBeNull();
    expect(priceCall().getByText(side)).toBeVisible();
    showDetails();
    expect(monitored().getByText('Invalidated')).toBeVisible();
    expect(monitored().getByRole('heading', { name: 'Coinbase close estimate' })).toBeVisible();
  },
);

it('discards assessments linked to a different opening decision on the same schedule', async () => {
  global.fetch = jest.fn(() =>
    response({ ...createAssessment(round), openingDecisionAt: start + 1 }),
  );
  render(<DashboardForecast />);
  showDetails();
  expect(
    await monitored().findByText('Waiting for an assessment of the recorded opening.'),
  ).toBeVisible();
  expect(monitored().queryByText(upWarning)).toBeNull();
  fireEvent.click(forecast().getByRole('button', { name: 'Close' }));
  expect(warnings().queryByText(upWarning)).toBeNull();
});

it('retains the assessment timestamp in monitoring history without a second countdown', async () => {
  const assessment = createAssessment(round);
  global.fetch = jest.fn(() => response(assessment));
  render(<DashboardForecast />);
  expect(await warnings().findByText(upWarning)).toBeVisible();
  expect(screen.queryByText('Time left at assessment')).toBeNull();
  expect(screen.queryByText('01:32')).toBeNull();
  showDetails();
  const assessed = monitored().getByText('Assessed');
  expect(assessed.querySelector('time')).toHaveAttribute('datetime', new Date(at).toISOString());
  expect(monitored().queryByText('Time left at assessment')).toBeNull();
  expect(monitored().queryByText('01:32')).toBeNull();
});

it('keeps the newest accepted warning across both failed requests and expires it from the original observation', async () => {
  const current = createAssessment(round);
  const older = {
    ...createAssessment(round, at - 2000),
    thesis: { status: 'viable' },
  };
  let sendRead;
  let fails = false;
  global.fetch = jest.fn((_url, options) => {
    if (fails) return Promise.reject(new Error('offline'));
    if (options.method === 'GET')
      return new Promise((resolve) => {
        sendRead = resolve;
      });
    return response(current);
  });
  const view = render(<DashboardForecast />);
  showDetails();
  expect(await monitored().findByText('Invalidated')).toBeVisible();
  await act(async () => sendRead(await response(older)));
  expect(monitored().queryByText('Viable')).toBeNull();
  fails = true;
  Date.now.mockReturnValue(at + 14_999);
  await act(async () => view.rerender(<DashboardForecast now={at + 14_999} />));
  expect(monitored().getByText(upWarning)).toBeVisible();
  expect(global.fetch.mock.calls.filter(([, options]) => options.method === 'GET')).toHaveLength(2);
  Date.now.mockReturnValue(at + 15_000);
  view.rerender(<DashboardForecast now={at + 15_000} />);
  expect(await monitored().findByText('Refresh unavailable. Retrying.')).toBeVisible();
  expect(monitored().queryByText(upWarning)).toBeNull();
  expect(monitored().getByText('Invalidated')).toBeVisible();
  expect(priceCall().getByText('UP')).toBeVisible();
  fireEvent.click(forecast().getByRole('button', { name: 'Close' }));
  expect(warnings().queryByText(upWarning)).toBeNull();
});

it('continues observing the active round while another round is selected and ignores a late response after rollover', async () => {
  let finishOld;
  let current = round;
  const post = jest.fn(() =>
    current === round
      ? new Promise((resolve) => {
          finishOld = resolve;
        })
      : response(createAssessment(next, next.startsAt, 'DOWN')),
  );
  global.fetch = jest.fn((_url, options) => (options.method === 'POST' ? post() : response(null)));
  const view = render(<DashboardForecast selected={next} side="DOWN" />);
  showDetails();
  expect(
    await monitored().findByText('Waiting for an assessment of the recorded opening.'),
  ).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  current = next;
  Date.now.mockReturnValue(next.startsAt);
  view.rerender(<DashboardForecast selected={next} now={next.startsAt} side="DOWN" />);
  expect(
    await monitored().findByText('Confirmed reversal against the original DOWN call.'),
  ).toBeVisible();
  await act(async () => finishOld(await response(createAssessment(round))));
  expect(monitored().getByText('Confirmed reversal against the original DOWN call.')).toBeVisible();
  expect(monitored().queryByText(upWarning)).toBeNull();
  expect(
    global.fetch.mock.calls
      .filter(([, opts]) => opts.method === 'POST')
      .every(([url, opts]) => url === '/api/research/round-monitoring' && opts.body === undefined),
  ).toBe(true);
});

it('rejects an assessment issued after its own receipt even when a later failed response arrives', async () => {
  const assessment = createAssessment(round, at + 500);
  let failObservation;
  global.fetch = jest.fn((_url, options) =>
    options.method === 'GET'
      ? response(assessment)
      : new Promise((_resolve, reject) => {
          failObservation = reject;
        }),
  );
  render(<DashboardForecast />);
  expect(await warnings().findByText('Monitoring unavailable. Retrying.')).toBeVisible();
  Date.now.mockReturnValue(at + 1200);
  await act(async () => failObservation(new Error('offline')));
  expect(warnings().getByText('Monitoring unavailable. Retrying.')).toBeVisible();
  expect(warnings().queryByText(upWarning)).toBeNull();
});

it('ends a fresh warning at close and leaves the next round unavailable when both requests fail', async () => {
  const observedAt = round.expiresAt - 1000;
  let fail = false;
  global.fetch = jest.fn(() =>
    fail ? Promise.reject(new Error('offline')) : response(createAssessment(round, observedAt)),
  );
  Date.now.mockReturnValue(observedAt);
  const view = render(<DashboardForecast now={observedAt} />);
  expect(await warnings().findByText(upWarning)).toBeVisible();
  fail = true;
  Date.now.mockReturnValue(round.expiresAt);
  await act(async () => view.rerender(<DashboardForecast now={round.expiresAt} />));
  expect(warnings().getByText('Round closed.')).toBeVisible();
  expect(warnings().queryByText(upWarning)).toBeNull();
  await act(async () =>
    view.rerender(<DashboardForecast selected={next} now={next.startsAt} side="DOWN" />),
  );
  expect(warnings().getByText('Monitoring unavailable. Retrying.')).toBeVisible();
  expect(warnings().queryByText(/confirmed reversal/i)).toBeNull();
});

it('shows the final result after close and keeps the original prediction', async () => {
  Date.now.mockReturnValue(round.expiresAt + 30_000);
  const assessment = createAssessment(round, round.expiresAt);
  assessment.outcome = { result: 'no' };
  global.fetch = jest.fn((_url, opts) => response(opts.method === 'GET' ? assessment : null));
  render(<DashboardForecast now={round.expiresAt + 30_000} />);
  showDetails();
  expect(await monitored().findByText('Official result · DOWN')).toBeVisible();
  expect(priceCall().getByText('UP')).toBeVisible();
});
