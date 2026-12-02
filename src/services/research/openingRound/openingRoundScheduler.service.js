import 'server-only';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { openingPrefetchMs } from './openingRoundInputs.service';
import { needsRoundReference } from './openingRoundObserver.service';
import { prepareScheduledOpening, captureScheduledOpening } from './openingRound.service';

export const startOpeningRoundScheduler = ({
  prepare = prepareScheduledOpening,
  capture = captureScheduledOpening,
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
  report = console.error,
} = {}) => {
  const pending = new Map();
  let completedRound = null;
  let predictedRound = null;
  let reportedRound = null;
  let timer;
  const run = (phase, round, work) => {
    if (pending.get(phase) === round.key) return;
    pending.set(phase, round.key);
    Promise.resolve()
      .then(work)
      .catch(() => {
        if (reportedRound === round.key) return;
        reportedRound = round.key;
        report('Opening prediction recording failed for ' + new Date(round.startsAt).toISOString());
      })
      .finally(() => {
        if (pending.get(phase) === round.key) pending.delete(phase);
      });
  };
  const tick = () => {
    const at = now();
    const round = getOpeningRound(at);
    const remaining = round.expiresAt - at;
    const nearOpen = remaining <= nextRoundLeadMs || at - round.startsAt < 5000;
    // Slow history and storage from the previous round cannot consume the opening tick.
    if (remaining <= openingPrefetchMs && predictedRound !== round.expiresAt)
      run(remaining <= nextRoundLeadMs ? 'prediction' : 'prefetch', round, async () => {
        const upcoming = await prepare();
        if (upcoming?.technical && upcoming.round.startsAt === round.expiresAt)
          predictedRound = round.expiresAt;
      });
    if (completedRound !== round.key)
      run('capture', round, async () => {
        const record = await capture();
        if (
          record.round.key === round.key &&
          record.status === 'issued' &&
          !needsRoundReference(record)
        )
          completedRound = round.key;
      });
    const interval = nearOpen ? 1000 : 10_000;
    const delay = interval - (at % interval);
    timer = schedule(
      tick,
      Math.min(delay, remaining > openingPrefetchMs ? remaining - openingPrefetchMs : remaining),
    );
    timer.unref?.();
  };
  tick();
  return () => cancel(timer);
};

export const startLocalOpeningRecorder = () => {
  if (
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.NODE_ENV === 'test' ||
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NETLIFY
  )
    return;
  // Next can load this hook more than once during local development.
  const key = Symbol.for('bitcointracker.openingRoundScheduler');
  if (typeof globalThis[key] === 'function') {
    globalThis[key]();
    delete globalThis[key];
  }
  if (process[key]?.protocol === 'next-round-v2') return;
  // A running dev worker may still own the earlier at-open timer after a hot reload.
  process[key]?.();
  const stop = startOpeningRoundScheduler();
  process[key] = Object.assign(stop, { protocol: 'next-round-v2' });
};
