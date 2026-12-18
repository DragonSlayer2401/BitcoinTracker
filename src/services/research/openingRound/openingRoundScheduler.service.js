import 'server-only';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { openingPrefetchMs } from './openingRoundInputs.service';
import { needsRoundReference } from './openingRoundObserver.service';
import {
  prepareScheduledOpening,
  captureScheduledOpening,
  readScheduledContext,
  drainScheduledOpeningFeeds,
} from './openingRound.service';
import {
  checkScheduledRoundSettlement,
  observeScheduledRound,
} from '../roundMonitoring/roundMonitoring.service';
import {
  checkForecastJournalPrices,
  recordScheduledReviews,
} from '../forecastJournal/forecastJournalRecording.service';
import { startRoundPressureCapture } from '@/services/coinbase/roundPressure.service';
import { startSettlementFeed } from '../roundMonitoring/settlementFeed.service';
import { recordTrainingFailure, recordContextCheckpoint } from '../research.repository';
import { createCheckpointObserver } from '../contextual/checkpointObserver.service';
import { reviewWindow, nextReview, nextRetry } from '../probabilistic/reviewSchedule.utils';
import { runTrainingWorker, trainingFailureStatus } from '../probabilistic/trainingWorker.service';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { researchFeatureVersion } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/contextMeasurements.utils';
import { startOwnedRoundRecorder } from './openingRoundOwnership.service';
import { refreshCoinbaseRecoveryHistory } from '@/services/coinbase/coinbaseRecoveryHistory.service';

export const startOpeningRoundScheduler = ({
  prepare = prepareScheduledOpening,
  capture = captureScheduledOpening,
  settle = checkScheduledRoundSettlement,
  checkPrices = checkForecastJournalPrices,
  monitor = observeScheduledRound,
  review = recordScheduledReviews,
  learn = runTrainingWorker,
  failure = recordTrainingFailure,
  startPressure = startRoundPressureCapture,
  drainFeeds = drainScheduledOpeningFeeds,
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
  report = console.error,
  checkpoint = process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID
    ? null
    : createCheckpointObserver({ read: readScheduledContext, write: recordContextCheckpoint, now }),
} = {}) => {
  const pending = new Map();
  const background = new Set();
  const stopPressure = startPressure();
  const stopSettlement = startSettlementFeed();
  const runInBackground = (work) => {
    const job = Promise.resolve()
      .then(work)
      .catch(() => {})
      .finally(() => background.delete(job));
    background.add(job);
  };
  let lastMonitorAt = null;
  let completedRound = null;
  let predictedRound = null;
  let historyRound = null;
  let reviewDue = 0;
  let learning = false;
  const reportedRounds = new Map();
  let timer;
  const run = (phase, round, work) => {
    const key = phase + '/' + round.key;
    if (pending.has(key)) return;
    const job = Promise.resolve()
      .then(work)
      .catch(() => {
        const task =
          {
            settlement: 'Round settlement check',
            prices: 'Journal price check',
            history: 'Recovery history refresh',
            monitor: 'Round monitoring',
            review: 'Round learning review',
            learning: 'Probabilistic model training',
            checkpoint: 'Contextual shadow checkpoint',
          }[phase] ?? 'Opening prediction recording';
        if (reportedRounds.get(task) === round.key) return;
        reportedRounds.set(task, round.key);
        report(task + ' failed at ' + new Date(now()).toISOString());
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  };
  const tick = (shadowOnly = false) => {
    const at = now();
    const round = getOpeningRound(at);
    const remaining = round.expiresAt - at;
    const nearOpen = remaining <= nextRoundLeadMs || at - round.startsAt < 5000;
    const scheduleNext = () => {
      if (checkpoint) run('checkpoint', round, () => checkpoint(runInBackground));
      const interval = nearOpen || (checkpoint && at - round.startsAt < 45000) ? 1000 : 10000;
      const delay = Math.min(
        interval - (at % interval),
        remaining > openingPrefetchMs ? remaining - openingPrefetchMs : remaining,
      );
      const offset = at + delay - round.startsAt;
      const extra = offset > 5000 && offset < 50000 && offset % 10000 !== 0;
      timer = schedule(() => tick(extra), delay);
      timer.unref?.();
    };
    if (shadowOnly && at - round.startsAt < 50000) return scheduleNext();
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
    if (lastMonitorAt == null || at - lastMonitorAt >= 10_000) {
      lastMonitorAt = at;
      run('monitor', round, () => monitor(runInBackground));
    }
    // Verify past outcomes even with the dashboard closed. The monitor shares its
    // rate limit and in-flight lookup with web heartbeats.
    if (!nearOpen) {
      run('settlement', round, settle);
      run('prices', round, checkPrices);
      run('review', round, review);
      if (!learning && at >= reviewDue && reviewWindow(at)) {
        learning = true;
        run('learning', round, async () => {
          try {
            await learn();
            reviewDue = nextReview(at, at);
          } catch (error) {
            const recordedAt = now();
            reviewDue = nextRetry(recordedAt);
            await failure({
              startedAt: at,
              recordedAt,
              retryAt: reviewDue,
              status: trainingFailureStatus(error),
            });
            throw error;
          } finally {
            learning = false;
          }
        });
      }
      // Keep the shared cache ready for a first visit while the recorder is running.
      if (historyRound !== round.key) {
        historyRound = round.key;
        run('history', round, () => refreshCoinbaseRecoveryHistory(12));
      }
    }
    scheduleNext();
  };
  tick();
  return async () => {
    cancel(timer);
    await stopPressure?.();
    stopSettlement();
    await Promise.allSettled(pending.values());
    while (background.size) await Promise.allSettled(background);
    await drainFeeds();
  };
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
  // A long-running dev server can own the timer even while the standalone recorder is open.
  const protocol =
    'owned-round-recorder-context-1.1-' + openingFeatureVersion + '-' + researchFeatureVersion;
  if (process[key]?.protocol === protocol) return;
  const previous = new Set(
    [globalThis[key], process[key]].filter((stop) => typeof stop === 'function'),
  );
  delete globalThis[key];
  let stopped = false;
  let stopOwner;
  // Older versions could still be draining in-flight writes when Next hot reloads.
  const ready = Promise.allSettled([...previous].map(async (stop) => stop()))
    .then(() => {
      if (!stopped) stopOwner = startOwnedRoundRecorder({ start: startOpeningRoundScheduler });
    })
    .catch(() => {
      console.error(
        'The local round recorder could not start. Check the research database configuration.',
      );
    });
  const stop = async () => {
    stopped = true;
    await ready;
    await stopOwner?.();
  };
  process[key] = Object.assign(stop, { protocol });
};
