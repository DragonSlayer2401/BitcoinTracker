import 'server-only';
import { readRoundPressure } from '@/services/coinbase/roundPressure.service';
import { fetchCoinbaseCandles, fetchCoinbaseTicker } from '@/services/coinbase/coinbase.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';
import { fetchCoinbaseFallbackTrade } from '@/services/coinbase/coinbaseTradeForecast.service';
import { createCoinbaseRoundPriceReader } from '@/services/coinbase/coinbaseRoundPrice.service';
import { getStructureRefreshInterval } from '@/services/marketStructureHistory/marketStructureHistory.service';
import { fetchKalshiMarkets } from '@/services/kalshi/kalshi.service';
import { getConfiguredChartModel } from '../chartModel/chartModel.service';
import { observeOpeningRound, readOpeningRound } from '../research.repository';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createOpeningRoundObserver,
  needsRoundReference,
  readOpeningPriceInputs,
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
  readPressure = readRoundPressure,
  loadCandles = fetchCoinbaseCandles,
  loadTicker = fetchCoinbaseTicker,
  loadTrade = fetchCoinbaseFallbackTrade,
  loadMarkets = fetchKalshiMarkets,
  loadModel = getConfiguredChartModel,
  loadSpotHistory = fetchCoinbaseStructureHistory,
} = {}) => {
  const observer = createOpeningRoundObserver(repository, readPressure);
  const requests = new Map();
  const issueListeners = new Set();
  /** @type {import('@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils').LiveChartFeeds & {structureHistory: Record<string, object>}} */
  const marketData = { structureHistory: {} };
  const readTrade = createCoinbaseRoundPriceReader({ loadTicker, loadTrade, now });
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
    refresh(
      source,
      Math.min(
        300_000,
        getStructureRefreshInterval(marketData.structureHistory[source]?.status, source),
      ),
      async () => {
        const batch = await load();
        marketData.structureHistory[source] = { ...batch, availableAt: now() };
      },
    );
  const refreshMarkets = () =>
    refresh('markets', 3000, async () => {
      const batch = await loadMarkets();
      markets = batch.markets;
      marketAvailableAt = now();
    });
  const predictUpcoming = async () => {
    const { observedAt, evidence } = input();
    const record = await observer.predictNext(
      observedAt,
      () => readOpeningPriceInputs(observedAt, evidence),
      evidence,
    );
    if (record?.technical) for (const notify of issueListeners) notify(record);
    return record;
  };
  const refreshPrices = (includeHistory, onPrice = predictUpcoming, retryForOpening = false) => [
    readTrade(refresh, (trade) => {
      Object.assign(marketData, trade);
      return onPrice();
    }),
    refresh('spot', retryForOpening ? 1000 : 15_000, async () => {
      marketData.candles = await loadCandles();
      marketData.candlesAvailableAt = now();
      await onPrice();
    }),
    refresh('model', 300_000, async () => {
      model = (await loadModel()).model;
      modelAvailableAt = now();
    }),
    includeHistory && refreshHistory('coinbase-btc-usd', loadSpotHistory),
  ];
  const monitoringInputs = async (schedule) => {
    const feeds = Promise.all([...refreshPrices(false), refreshMarkets()]);
    schedule(() => feeds);
    // Capture whichever independent feeds have arrived while the round is still live.
    // A delayed request stays owned by the worker and retains its actual receipt time.
    let timer;
    try {
      const at = now();
      const wait = Math.min(250, Math.max(0, getOpeningRound(at).expiresAt - at - 100));
      await Promise.race([
        feeds,
        new Promise((resolve) => {
          timer = setTimeout(resolve, wait);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    // A long history page can support the next cutoff once it has arrived.
    schedule(() => refreshHistory('coinbase-btc-usd', loadSpotHistory));
    return { ...input(), latest: input };
  };
  const prepare = async ({ waitForFeeds = false, schedule } = {}) => {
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
      async () => {
        try {
          await predictUpcoming();
        } catch (error) {
          writeFailure = error;
        }
      },
      untilNext <= nextRoundLeadMs,
    );
    // Each feed can issue independently. Request-driven workers stay alive for
    // their own I/O and report a write that lost the deadline to the caller.
    if (!waitForFeeds) return null;
    const pending = Promise.all(refreshes);
    let notify;
    const firstIssue = new Promise((resolve) => {
      notify = (record) => {
        if (record.round.startsAt === round.expiresAt) resolve(record);
      };
      issueListeners.add(notify);
    });
    const early = await Promise.race([firstIssue, pending.then(() => null)]).finally(() =>
      issueListeners.delete(notify),
    );
    if (early) {
      schedule?.(() => pending);
      return early;
    }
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
  const drive = async (schedule) => {
    await prepare({ waitForFeeds: true, schedule });
    return capture();
  };
  const drain = () =>
    Promise.allSettled(Array.from(requests.values(), (request) => request.pending));
  return { prepare, capture, drive, monitoringInputs, drain };
};

const server = createOpeningRoundWebService();
export const prepareScheduledOpening = server.prepare;
export const captureScheduledOpening = server.capture;
export const drainScheduledOpeningFeeds = server.drain;
export const advanceWebOpeningRound = (schedule) => server.drive(schedule);
export const readWebMonitoringInputs = (schedule) => server.monitoringInputs(schedule);
