/** @jest-environment node */
import { summarizeSupportTrial, getSupportTrialWindow } from '../../utils/supportTrial.utils';
import { INCUMBENT_OPENING_VERSION } from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

const window = getSupportTrialWindow(1);
const panel = () =>
  Array.from({ length: 384 }, (_, i) => {
    const live = i % 2 ? 'DOWN' : 'UP';
    const candidate = i % 8 === 0 ? 'DOWN' : live;
    return {
      startsAt: window.startAt + i * openingRoundDurationMs,
      live,
      candidate,
      outcome: candidate,
      version: INCUMBENT_OPENING_VERSION,
      prices: { complete: 1 },
    };
  });

it('freezes the direction gate separately from journal and never deploys on an interim look', () => {
  const rows = panel();
  rows[0].outcome = 'UP';
  rows[1].prices = null;
  const report = summarizeSupportTrial(rows, 1, window.evaluateAt);
  expect(report).toMatchObject({
    decision: 'eligible',
    alpha: 0.025,
    missedLive: 0,
    missedCandidate: 0,
    official: {
      scored: 384,
      corrected: 47,
      spoiled: 1,
      alwaysUp: { correct: 145 },
      alwaysDown: { correct: 239 },
    },
    journal85c: { scored: 383, corrected: 47, spoiled: 1 },
  });
  expect(report.official.candidate.interval[0]).toBeLessThan(report.official.candidate.accuracy);
  expect(report.official.pValue).toBeLessThan(report.alpha);
  expect(summarizeSupportTrial(rows, 1, window.evaluateAt - 1).decision).toBe('collecting');
});

it('charges missing shadow, live and outcome evidence against the same scheduled block', () => {
  const rows = panel();
  rows[0].candidate = null;
  rows[1].live = rows[1].candidate = null;
  rows[2].outcome = null;
  expect(summarizeSupportTrial(rows, 1, window.evaluateAt)).toMatchObject({
    decision: 'inconclusive',
    opened: 384,
    scheduled: 384,
    missedLive: 1,
    missedCandidate: 2,
    unresolved: 1,
    official: { scored: 381, pending: 1 },
    journal85c: { scored: 381, pending: 1 },
  });
  expect(getSupportTrialWindow(2).startAt).toBe(window.endAt);
});

it('rejects a candidate that only reproduces the stronger constant-side baseline', () => {
  const rows = panel().map((row) => ({ ...row, outcome: 'DOWN', candidate: 'DOWN' }));
  expect(summarizeSupportTrial(rows, 1, window.evaluateAt)).toMatchObject({
    decision: 'inconclusive',
    official: { scored: 384, candidate: { correct: 384 }, alwaysDown: { correct: 384 } },
  });
});
