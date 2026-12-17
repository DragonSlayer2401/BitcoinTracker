import { fireEvent, render, screen, within } from '@testing-library/react';
import Forecasting from '../../../../Forecasting';
import { getOpeningRound } from '../../../RoundForecast/utils/roundSchedule.utils';

const start = Date.UTC(2026, 11, 16, 12);
const round = getOpeningRound(start);
const decisionAt = start - 58_000;
const issuedAt = decisionAt + 40;
const combined = {
  direction: 'DOWN',
  probabilityUp: 0.43,
  calibrationStatus: 'uncalibrated',
  contributions: [{ feature: 'correctionDepth', effect: -0.17 }],
};
const contextual = {
  checkpoint: 'T-60',
  provenance: 'prospective',
  startsAt: start,
  issuedAt,
  decisionAt,
  price: 50_050,
  expiresAt: round.expiresAt,
  technical: {
    trend: { direction: 1, stage: 'decelerating', durationSeconds: 1200 },
    structure: { state: 'vulnerable' },
    momentum: { state: 'weakening_participation', divergence: true },
    frames: { 15: { direction: -1, stage: 'formation' }, 300: { direction: 1, stage: 'mature' } },
  },
  predictions: {
    G: combined,
    events: { structuralBreak: { probability: 0.31, baselineProbability: 0.22 } },
  },
  hypotheses: {
    bullish: {
      supporting: ['Price held above support.'],
      contradicting: ['The last two advances were smaller.'],
      scenario: 'Trend continuation.',
      objective: 50_085,
      invalidation: 50_015,
      condition: 'A sustained close below the low would invalidate the bullish case.',
      probabilityReach: 0.65,
    },
    bearish: {
      scenario: 'Correction within the uptrend.',
      supporting: ['Downward momentum increased.'],
      contradicting: ['The larger trend remains intact.'],
    },
    consolidation: { probabilityRange: 0.33 },
  },
  analogs: {
    count: 55,
    effectiveCount: 49.43,
    probabilityUp: 0.48,
    interval: [0.33, 0.63],
    settlementRange: [50_001, 50_094],
  },
};
const record = {
  decision: { side: 'UP', issuedAt, reference: { target: 50_054 } },
  status: 'issued',
  round,
  contextual,
  contextualCheckpoints: [
    { decisionAt, issuedAt, checkpoint: 'T-60', ...combined },
    {
      decisionAt: start,
      issuedAt: start + 300,
      checkpoint: 'T',
      direction: 'UP',
      probabilityUp: 0.52,
    },
    {
      decisionAt: start + 15000,
      issuedAt: start + 15100,
      checkpoint: 'T+15',
      direction: 'UP',
      probabilityUp: 0.57,
    },
  ],
};
const monitor = {
  observedAt: start + 3000,
  issuedAt: start + 3700,
  round,
  openingDecisionAt: issuedAt,
  thesis: { side: 'UP', status: 'supported' },
  contextual: {
    status: 'Ordinary pullback',
    reason: 'Support remains intact.',
    remainingSeconds: 897,
    probabilityRecovery: 0.61,
    sampleCount: 57,
  },
};
const dashboard = (now, opening = record, assessment = monitor) => (
  <Forecasting
    now={now}
    marketData={{}}
    estimates={{}}
    opening={{ startsAt: start, record: opening }}
    monitoring={{ assessment }}
  />
);

it('keeps the as-issued case, contrary experiment and current assessment separate', () => {
  const { rerender } = render(dashboard(start + 5000));
  expect(screen.getByText('UP')).toBeVisible();
  expect(screen.getByText(/Opening context · Bullish · decelerating/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Forecast details' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Forecast details' }));
  const panel = within(dialog.getByRole('region', { name: 'Experimental opening context' }));
  expect(panel.getByText('Combined model · DOWN')).toBeVisible();
  expect(panel.getByText('Pending')).toBeVisible();
  for (const text of [
    'Bullish case',
    'Bearish case',
    'Price held above support.',
    'The last two advances were smaller.',
    'Downward momentum increased.',
    'The larger trend remains intact.',
    /Reached by expiry · 65.0%/,
    /Consolidation case/,
    /55 comparable rounds · effective sample of 49.4/,
    /48.0% · approximate 95% interval 33.0% to 63.0%/,
    /50,001.00 to .*50,094.00/,
  ])
    expect(panel.getByText(text)).toBeVisible();
  fireEvent.click(panel.getByText('What moved the combined model score'));
  expect(panel.getByText(/Depth of the last pullback · -0.170/)).toBeVisible();
  fireEvent.click(panel.getByText('Experimental market event probabilities'));
  expect(panel.getByText('Break of the protected level · 31.0% · baseline 22.0%')).toBeVisible();
  fireEvent.click(panel.getByText('Trend, momentum and timeframe evidence'));
  expect(panel.getByText('Bearish · formation')).toBeVisible();
  expect(panel.getByText('Bullish · mature')).toBeVisible();
  fireEvent.click(panel.getByText('Experimental calls and timing'));
  const table = within(panel.getByRole('table', { name: 'Combined model by checkpoint' }));
  expect(table.getByText('52.0%')).toBeVisible();
  expect(table.queryByText('57.0%')).toBeNull();
  expect(dialog.getByText(/Estimated recovery probability 61.0% · 57/)).toBeVisible();
  rerender(
    dashboard(start + 9000, record, {
      ...monitor,
      contextual: { ...monitor.contextual, probabilityRecovery: null, probabilityWin: 0.71 },
    }),
  );
  expect(
    dialog.getByText(/Estimated settlement probability for the original side 71.0%/),
  ).toBeVisible();
  expect(dialog.queryByText(/Estimated recovery probability/)).toBeNull();
  rerender(dashboard(start + 20000));
  expect(table.getByText('57.0%')).toBeVisible();
  expect(dialog.queryByText(/Estimated recovery probability/)).toBeNull();
});

it('omits future and wrong-round contexts and leaves inadequate samples unscored', () => {
  const { rerender } = render(dashboard(issuedAt - 1));
  expect(screen.queryByText(/Opening context/)).toBeNull();
  rerender(dashboard(start, { ...record, contextual: { ...contextual, expiresAt: start } }));
  expect(screen.queryByText(/Opening context/)).toBeNull();
  rerender(
    dashboard(start, {
      ...record,
      contextual: {
        ...contextual,
        predictions: {},
        hypotheses: {},
        analogs: { count: 3, effectiveCount: 2.8, probabilityUp: null },
      },
      contextualCheckpoints: [],
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Forecast details' }));
  const panel = within(screen.getByRole('region', { name: 'Experimental opening context' }));
  expect(panel.getByText(/Too few close matches/)).toBeVisible();
  expect(panel.getByText(/no prediction at this checkpoint/)).toBeVisible();
  expect(panel.queryByText(/Historical UP rate/)).toBeNull();
});
