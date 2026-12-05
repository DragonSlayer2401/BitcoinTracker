import { createTechnicalStructureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils';
import { readCollectorState, writeCollectorState } from './collectorStorage.service';

// Read each sidecar on first use. A slow source never blocks a different
// source, forecast storage, trading callbacks or the collector heartbeat.
export const openCollectorStructure = ({
  statePath,
  assertOwned,
  log,
  waitForRead,
  read = readCollectorState,
  write = writeCollectorState,
  createTracker = createTechnicalStructureTracker,
}) => {
  const sources = new Map();
  let closed = false;
  let cancelReads;
  const closing = new Promise((resolve) => {
    cancelReads = resolve;
  });

  const save = (state, evidence) => {
    if (
      !state.writable ||
      state.recordedAt === evidence.decisionAt ||
      state.inFlightAt === evidence.decisionAt
    )
      return;
    state.pending = evidence;
    if (state.writing) return;
    // One writer per file. Keep observing every subsequent tick while the
    // filesystem is busy. The newest full checkpoint includes those changes.
    state.writing = Promise.resolve()
      .then(async () => {
        while (!closed && state.pending) {
          const latest = state.pending;
          state.pending = null;
          state.inFlightAt = latest.decisionAt;
          const checkpoint = state.tracker.checkpoint(latest.series.sourceId, latest.provenance);
          await assertOwned();
          if (closed) return;
          state.committing = Promise.resolve(write(state.filename, checkpoint, true));
          await state.committing;
          state.committing = null;
          state.recordedAt = latest.decisionAt;
          state.writeFailed = false;
        }
      })
      .catch((error) => {
        state.pending = null;
        if (error.code === 'COLLECTOR_LOCK_LOST') state.writable = false;
        if (!state.writeFailed)
          log(
            'Could not save technical structure. The next observation will retry while the collector owns the lock.',
          );
        state.writeFailed = true;
      })
      .finally(() => {
        state.writing = null;
        state.committing = null;
        state.inFlightAt = null;
      });
  };

  const update = (state, prices, history) => {
    let evidence = null;
    try {
      evidence = state.tracker.observe(prices, history);
      if (evidence) save(state, evidence);
    } catch {
      // A partially advanced tracker cannot safely overwrite its last good
      // checkpoint. The next process can resume that version independently.
      state.failed = true;
      state.pending = null;
      log(
        'Could not analyze ' +
          prices.series.sourceId +
          ' structure. Tracking paused for this source; the collector continues.',
      );
    }
    return evidence;
  };

  const restore = async (state, sourceId) => {
    try {
      const saved = await waitForRead(Promise.race([read(state.filename, true), closing]));
      if (closed) return;
      if (saved && (saved.sourceId !== sourceId || saved.provenance !== 'original-recording'))
        throw new Error('Mismatched technical structure source.');
      state.tracker = createTracker(saved ? [saved] : []);
    } catch {
      if (closed) return;
      state.writable = false;
      log('Saved ' + sourceId + ' structure could not be restored. Existing file retained.');
      state.tracker = createTracker();
    }
    if (state.latest) {
      const { prices, history } = state.latest;
      state.latest = null;
      update(state, prices, history);
    }
  };

  const openSource = (sourceId) => {
    let state = sources.get(sourceId);
    if (!state) {
      state = {
        filename: statePath + '.structure.' + sourceId + '.json.gz',
        tracker: null,
        opening: null,
        writing: null,
        committing: null,
        inFlightAt: null,
        latest: null,
        pending: null,
        recordedAt: null,
        writable: true,
        failed: false,
        writeFailed: false,
      };
      sources.set(sourceId, state);
    }
    if (!state.failed && !state.tracker)
      state.opening ??= restore(state, sourceId)
        .catch(() => {
          state.failed = true;
          log('Could not initialize ' + sourceId + ' structure. The collector continues.');
        })
        .finally(() => {
          state.opening = null;
        });
    return state;
  };
  const observe = (prices, history) => {
    const sourceId = prices?.series?.sourceId;
    if (closed || sourceId !== 'coinbase-btc-usd') return null;
    const state = openSource(sourceId);
    if (state.failed) return null;
    if (state.tracker) return update(state, prices, history);
    state.latest = { prices, history };
  };
  observe.readSavedPriceHistory = (sourceId, provenance, cutoff) =>
    !closed && provenance === 'original-recording' && sourceId === 'coinbase-btc-usd'
      ? openSource(sourceId).tracker?.observe.readSavedPriceHistory?.(sourceId, provenance, cutoff)
      : null;

  const drain = () =>
    Promise.all(
      [...sources.values()].map(async (state) => {
        await state.opening;
        await state.writing;
      }),
    );
  const close = () => {
    closed = true;
    cancelReads();
    // No deferred read or queued observation can start a write after this point.
    return [...sources.values()].map((state) => state.committing).filter(Boolean);
  };
  return { observe, drain, close };
};
