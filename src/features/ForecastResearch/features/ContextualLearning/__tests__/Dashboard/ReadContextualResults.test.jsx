import { fireEvent, render, screen, within } from '@testing-library/react';
import StudyResults from '../../../ProbabilisticLearning/components/StudyResults';
import { prospectiveMetrics } from '../../../ProbabilisticLearning/utils/prospective.utils';
import { compareContextModels } from '../../utils/contextComparison.utils';
import { contextFeatureSchemaVersion, contextModelVersion } from '../../utils/contextModels.config';
import { ContextualWarnings } from '../../components/ContextualResults';

const startsAt = Date.UTC(2026, 11, 16, 12);
const expiresAt = startsAt + 900000;

it('keeps paired win estimates distinct from all observed warning outcomes', () => {
  render(
    <ContextualWarnings
      recovery={{
        days: 7,
        contextualCheckpoints: [
          {
            seconds: 300,
            observations: 49,
            baseline: {
              scored: 41,
              brier: 0.21,
              logLoss: 0.62,
              alerts: 9,
              falseAlerts: 5,
              misses: 2,
            },
            contextual: {
              scored: 41,
              brier: 0.23,
              logLoss: 0.59,
              alerts: 6,
              falseAlerts: 4,
              misses: 1,
            },
          },
        ],
      }}
    />,
  );
  fireEvent.click(screen.getByText('Experimental recovery and reversal warnings'));
  const scores = within(screen.getByRole('table', { name: 'Recovery comparisons' }));
  expect(scores.getByRole('row', { name: '300s Original 49 41 0.210 0.620 9 5 2' })).toBeVisible();
  expect(
    scores.getByRole('row', { name: '300s Contextual 49 41 0.230 0.590 6 4 1' }),
  ).toBeVisible();
});

const observation = (checkpoint, offset, probabilityUp) => ({
  startsAt,
  expiresAt,
  checkpoint,
  decisionAt: startsAt + offset,
  issuedAt: startsAt + offset + 200,
  settledAt: expiresAt + 5000,
  featureSchemaVersion: contextFeatureSchemaVersion,
  provenance: 'prospective',
  direction: 'UP',
  regime: 'bullish',
  maturity: 'decelerating',
  events: { reversal: true },
  probabilities: { reversal: 0.4 },
  execution: { UP: { entryPrice: 0.55, net: 0.42, hit85: false } },
  predictions: {
    events: {
      reversal: {
        probability: 0.7,
        baselineProbability: 0.5,
        publishedAt: startsAt - 90000,
        modelVersion: contextModelVersion,
      },
    },
    G: {
      direction: probabilityUp >= 0.5 ? 'UP' : 'DOWN',
      probabilityUp,
      publishedAt: startsAt - 90000,
      modelVersion: contextModelVersion,
    },
  },
});

it('compares real issuance delays on matched rounds and separates settlements from 85¢ trades', () => {
  const contextual = {
    performance: compareContextModels(
      [observation('T-60', -59000, 0.42), observation('T', 200, 0.59)],
      expiresAt + 10000,
    ),
    training: { checkpoints: { T: { eligible: 520, required: 480 } } },
  };
  render(
    <StudyResults
      report={{
        status: 'insufficient_data',
        overall: prospectiveMetrics([]),
        eligible: 0,
        legacy: 0,
        history: [],
        evaluations: [],
        recovery: {
          simulation: { eligible: 0, filled: 0, unavailable: 0, settled: 0 },
          checkpoints: [],
        },
        contextual,
      }}
    />,
  );
  fireEvent.click(screen.getByText(/Contextual models and opening times/));
  const overall = within(screen.getByRole('table', { name: 'Opening time experiments' }));
  expect(overall.getByText('58.8s')).toBeVisible();
  expect(overall.getByText('-0.4s')).toBeVisible();
  fireEvent.click(screen.getByText('Matched opening times'));
  const paired = within(screen.getByRole('table', { name: 'Matched timing results' }));
  expect(paired.getByText('59.2s')).toBeVisible();
  expect(paired.getByText('100.0%')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Compare models at'), { target: { value: 'T' } });
  expect(screen.getByText(/520 eligible training examples · minimum 480/)).toBeVisible();
  const scores = within(screen.getByRole('table', { name: 'Contextual settlement results' }));
  expect(scores.getByText('0.168')).toBeVisible();
  fireEvent.click(screen.getByText('Accuracy by market conditions and model version'));
  fireEvent.change(screen.getByLabelText('Group scored calls by'), {
    target: { value: 'byMaturity' },
  });
  expect(screen.getByText('decelerating')).toBeVisible();
  fireEvent.click(screen.getByText('Market event prediction scores'));
  const events = within(screen.getByRole('table', { name: 'Market event predictions' }));
  expect(events.getByText('0.090')).toBeVisible();
  expect(events.getByText('0.360')).toBeVisible();
  fireEvent.click(screen.getByText('Post-issuance trades and simulated returns'));
  const trades = within(screen.getByRole('table', { name: 'Contextual trade evidence' }));
  const combined = within(trades.getByRole('row', { name: /G · Combined context/ }));
  expect(combined.getByText('0.0%')).toBeVisible();
  expect(combined.getByText('$0.5500')).toBeVisible();
  expect(combined.getByText('$0.4200')).toBeVisible();
});
