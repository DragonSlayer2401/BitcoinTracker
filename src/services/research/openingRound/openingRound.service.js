import 'server-only';
import {
  fetchCoinbaseCandles,
  fetchCoinbaseStructureHistory,
} from '@/services/coinbase/coinbase.service';
import {
  fetchKalshiBenchmark,
  fetchKalshiMarkets,
  getChartReferenceBatch,
} from '@/services/kalshi/kalshi.service';
import { fetchBenchmarkStructureHistory } from '@/services/kalshi/benchmarkHistory/benchmarkStructureHistory.service';
import { getConfiguredChartModel } from '../chartModel/chartModel.service';
import { observeOpeningRound, readOpeningRound } from '../research.repository';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createOpeningRoundObserver,
  needsRoundReference,
  forecastNextFromFeeds,
} from './openingRoundObserver.service';
import { openingPrefetchMs } from './openingRoundInputs.service';

export const readScheduledOpening = async (round, asOf, read = readOpeningRound) =>
  (await read(round, asOf)) ?? {
    round,
    technical: null,
    decision: null,
    technicalObservedAt: null,
    technicalIssuedAt: null,
    missedAt: null,
    status: asOf < round.startsAt ? 'awaiting-opening' : 'unrecorded-opening',
  };

/** Browser and local scheduler use server-owned receipt times and the same canonical prediction. */
export const createOpeningRoundWebService = ({
  repository = { observeOpeningRound, readOpeningRound },
  now = Date.now,
  loadCandles = fetchCoinbaseCandles,
  loadBenchmark = fetchKalshiBenchmark,
  loadMarkets = fetchKalshiMarkets,
  readReference = getChartReferenceBatch,
  loadModel = getConfiguredChartModel,
  loadSpotHistory = fetchCoinbaseStructureHistory,
  loadIndexHistory = fetchBenchmarkStructureHistory,
} = {}) => {
  const observer = createOpeningRoundObserver(repository);
  const requests = new Map();
  /** @type {import('@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils').LiveChartFeeds & {structureHistory: Record<string, object>}} */
  const marketData = { structureHistory: {} };
  let model = null;
  let modelAvailableAt = null;
  let markets = [];
  let marketAvailableAt = null;
  const input = () => ({
    observedAt: now(),
    evidence: {
      marketData: { ...marketData, structureHistory: { ...marketData.structureHistory } },
      model,
      modelAvailableAt,
    },
    markets,
    marketAvailableAt,
  });
  const refresh = (name, intervalMs, work) => {
    const at = now();
    const previous = requests.get(name);
    if (previous?.pending || (previous && at >= previous.at && at - previous.at < intervalMs))
      return previous.pending;
    const entry = { at, pending: null };
    requests.set(name, entry);
    // Other feeds can still support the opening when one source is unavailable.
    entry.pending = Promise.resolve()
      .then(work)
      .catch(() => {})
      .finally(() => {
        entry.pending = null;
      });
    return entry.pending;
  };
  const refreshHistory = (source, load) =>
    refresh(source, 300_000, async () => {
      const batch = await load();
      marketData.structureHistory[source] = { ...batch, availableAt: now() };
    });
  const refreshMarkets = () =>
    refresh('markets', 3000, async () => {
      const batch = await loadMarkets();
      markets = batch.markets;
      marketAvailableAt = now();
    });
  const predictUpcoming = () => {
    const { observedAt, evidence } = input();
    return observer.predictNext(observedAt, (round) =>
      forecastNextFromFeeds(round, observedAt, evidence),
    );
  };
  const refreshPrices = (includeHistory, onPrice = predictUpcoming, retryForOpening = false) => [
    refresh('spot', retryForOpening ? 1000 : 15_000, async () => {
      marketData.candles = await loadCandles();
      marketData.candlesAvailableAt = now();
      await onPrice();
    }),
    refresh('benchmark', 1000, async () => {
      const benchmark = await loadBenchmark();
      marketData.presentationBenchmark = benchmark;
      marketData.chartReferenceBatch = readReference(benchmark);
      marketData.benchmarkAvailableAt = now();
      await onPrice();
    }),
    refresh('model', 300_000, async () => {
      model = (await loadModel()).model;
      modelAvailableAt = now();
    }),
    includeHistory && refreshHistory('coinbase-btc-usd', loadSpotHistory),
    includeHistory &&
      ['live', 'stale'].includes(marketData.presentationBenchmark?.status) &&
      refreshHistory('cf-brti', loadIndexHistory),
  ];
  const monitoringInputs = async (schedule) => {
    await Promise.all([...refreshPrices(false), refreshMarkets()]);
    // A long history page can support the next cutoff once it has arrived.
    schedule(() =>
      Promise.all([
        refreshHistory('coinbase-btc-usd', loadSpotHistory),
        ['live', 'stale'].includes(marketData.presentationBenchmark?.status) &&
          refreshHistory('cf-brti', loadIndexHistory),
      ]),
    );
    return input();
  };
  const prepare = async ({ waitForFeeds = false } = {}) => {
    const at = now();
    const round = getOpeningRound(at);
    const untilNext = round.expiresAt - at;
    // The long pages can be fetched ahead of the final seconds. Only completed
    // responses enter the input cache, with their own local availability clocks.
    if (untilNext > openingPrefetchMs) return;
    const saved = await predictUpcoming();
    if (saved) return saved;
    let writeFailure;
    const refreshes = refreshPrices(
      untilNext > nextRoundLeadMs,
      () =>
        predictUpcoming().catch((error) => {
          writeFailure = error;
        }),
      untilNext <= nextRoundLeadMs,
    );
    // Each feed can issue independently. Request-driven workers stay alive for
    // their own I/O and report a write that lost the deadline to the caller.
    if (!waitForFeeds) return null;
    await Promise.all(refreshes);
    if (now() < round.expiresAt) return predictUpcoming();
    if (writeFailure) throw writeFailure;
    return null;
  };
  const capture = async () => {
    let record = await observer.observe(input());
    if (needsRoundReference(record)) {
      await refreshMarkets();
      record = await observer.observe(input());
    }
    return record;
  };
  const drive = async () => {
    await prepare({ waitForFeeds: true });
    return capture();
  };
  return { prepare, capture, drive, monitoringInputs };
};

const server = createOpeningRoundWebService();
export const prepareScheduledOpening = server.prepare;
export const captureScheduledOpening = server.capture;
export const advanceWebOpeningRound = () => server.drive();
export const readWebMonitoringInputs = (schedule) => server.monitoringInputs(schedule);
