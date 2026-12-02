import { useEffect, useRef, useState } from 'react';
import { useGetKalshiBenchmarkQuery } from '@/services/kalshi/kalshi.api';
import { saveForecastSnapshot } from '@/services/research/forecastMonitor/forecastMonitor.client.service';
import { createForecastPresentationTracker } from '../utils/forecastPresentation.utils';
import { getForecastObservationChanges } from '../utils/forecastPresentationChanges.utils';

const sampleIntervalMs = 5000;

// A mounted comparison owns one chronological observer. Dashboard clock ticks sample
// whichever receipts are available; a market or model update cannot add extra issues.
const useForecastComparison = ({ now, marketData, estimates, recording }) => {
  const standalone = useGetKalshiBenchmarkQuery(undefined, {
    skip: Boolean(marketData.selectedMarket),
    pollingInterval: 2000,
    refetchOnReconnect: true,
    refetchOnFocus: true,
  });
  const session = useRef(null);
  const pendingWrite = useRef(false);
  const benchmarkErrorAt = useRef(null);
  const benchmarkRequestFailed = marketData.selectedMarket
    ? marketData.hasBenchmarkError
    : standalone.isError;
  const benchmarkDeadline = marketData.selectedMarket?.expiresAt;
  useEffect(() => {
    benchmarkErrorAt.current = benchmarkRequestFailed ? Date.now() : null;
  }, [benchmarkRequestFailed, benchmarkDeadline]);
  const mounted = useRef(false);
  const [record, setRecord] = useState(null);
  const [writeStatus, setWriteStatus] = useState(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const incumbentAt = estimates.forecast.researchExperiment?.capturedAt;
    const asOf = incumbentAt ?? now;
    if (!Number.isSafeInteger(now) || !Number.isSafeInteger(asOf)) return;
    if (!session.current) {
      session.current = { tracker: createForecastPresentationTracker(), lastTick: null };
    }
    const observer = session.current;
    const tick = Math.floor(now / sampleIntervalMs);
    if (tick === observer.lastTick || asOf <= (observer.previous?.asOf ?? 0)) return;
    // Keep pending writes ordered even when a response takes longer than a sample interval.
    if (recording && pendingWrite.current) return;
    observer.lastTick = tick;
    const started = performance.now();
    let snapshot = null;
    try {
      snapshot = observer.tracker.observe({
        asOf,
        benchmark: marketData.selectedMarket
          ? marketData.presentationBenchmark
          : standalone.currentData,
        benchmarkAvailableAt: marketData.selectedMarket
          ? marketData.benchmarkAvailableAt
          : standalone.fulfilledTimeStamp,
        benchmarkErrorAt: benchmarkErrorAt.current,
        ticker: marketData.ticker,
        tickerAvailableAt: marketData.tickerAvailableAt,
        stream: marketData.stream,
        derivatives: marketData.derivatives,
        contract: estimates.kalshiMarket,
        marketAvailableAt: marketData.marketAvailableAt,
        hasContractError: marketData.hasContractError,
        incumbent: estimates.forecast,
        incumbentAt,
      });
    } catch {
      // The next sample can recover independently after a rejected observation.
      observer.tracker = createForecastPresentationTracker();
    }
    const latencyMs = performance.now() - started;
    const ticker = snapshot ? snapshot.ticker : (estimates.kalshiMarket?.ticker ?? null);
    const previous = observer.previous?.ticker === ticker ? observer.previous : null;
    const issue = {
      asOf,
      ticker,
      latencyMs,
      snapshot,
      errorCode: snapshot ? null : 'projection_failed',
    };
    const current = {
      ...issue,
      ...getForecastObservationChanges(previous, issue),
      previousAsOf: previous?.asOf ?? null,
    };
    observer.previous = current;
    setRecord(current);
    if (!recording) return;

    if (!globalThis.crypto?.randomUUID) {
      setWriteStatus('Saving snapshots requires HTTPS or localhost.');
      return;
    }
    observer.streamId ??= globalThis.crypto.randomUUID();
    pendingWrite.current = true;
    setWriteStatus('Saving snapshot…');
    const body = snapshot ? { snapshot } : { ticker, asOf, errorCode: 'projection_failed' };
    saveForecastSnapshot({ ...body, streamId: observer.streamId, latencyMs })
      .then(({ record: saved }) => {
        if (!mounted.current) return;
        setWriteStatus('Snapshot saved.');
        setRecord((latest) => (latest?.asOf === asOf ? saved : latest));
      })
      .catch((error) => {
        if (mounted.current)
          setWriteStatus(`Could not confirm the snapshot save. ${error.message}`);
      })
      .finally(() => {
        pendingWrite.current = false;
      });
  }, [
    now,
    marketData,
    estimates,
    standalone.currentData,
    standalone.fulfilledTimeStamp,
    recording,
  ]);
  return { record, writeStatus };
};

export default useForecastComparison;
