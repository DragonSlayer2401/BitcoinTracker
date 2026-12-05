import { useCallback, useEffect, useRef } from 'react';
import { createTechnicalStructureTracker } from '../utils/technicalStructure.utils';
import { openBrowserStructureStore } from '../utils/browserStructureStore.utils';

export const useTechnicalStructure = () => {
  const session = useRef(null);
  useEffect(() => {
    let closed = false;
    let store;
    const start = async () => {
      let tracker;
      try {
        if (globalThis.indexedDB) store = await openBrowserStructureStore();
        if (closed) {
          store?.close();
          return;
        }
        tracker = createTechnicalStructureTracker(store ? await store.read() : []);
      } catch {
        store?.close();
        store = null;
        tracker = createTechnicalStructureTracker();
        console.warn('Saved chart structure is unavailable. Tracking this session in memory.');
      }
      if (!closed) session.current = { tracker, store, previous: null, failedSources: new Set() };
    };
    start();
    return () => {
      closed = true;
      session.current = null;
      store?.close();
    };
  }, []);

  const observe = useCallback((prices, history) => {
    const active = session.current;
    const source = prices?.series?.sourceId;
    if (!active || !source || active.failedSources.has(source)) return null;
    let evidence;
    try {
      evidence = active.tracker.observe(prices, history);
    } catch {
      active.failedSources.add(source);
      console.warn(
        'Could not update ' + source + ' chart structure. Its last checkpoint was retained.',
      );
      return null;
    }
    if (active.store && evidence && evidence !== active.previous) {
      const checkpoint = active.tracker.checkpoint(evidence.series.sourceId, evidence.provenance);
      active.store.save(checkpoint).catch(() => {
        if (!active.store) return;
        active.store.close();
        active.store = null;
        console.warn('Chart structure could not be saved. Tracking continues in memory.');
      });
    }
    active.previous = evidence;
    return evidence;
  }, []);
  observe.readSavedPriceHistory = (sourceId, provenance, cutoff) =>
    session.current?.tracker.observe.readSavedPriceHistory(sourceId, provenance, cutoff);
  return observe;
};
