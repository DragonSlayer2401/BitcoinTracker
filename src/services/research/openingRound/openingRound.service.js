import 'server-only';
import { readRoundPressure } from '@/services/coinbase/roundPressure.service';
import { fetchCoinbaseCandles, fetchCoinbaseTicker } from '@/services/coinbase/coinbase.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';
import { fetchCoinbaseFallbackTrade } from '@/services/coinbase/coinbaseTradeForecast.service';
import { createCoinbaseRoundPriceReader } from '@/services/coinbase/coinbaseRoundPrice.service';
import { getStructureRefreshInterval } from '@/services/marketStructureHistory/marketStructureHistory.service';
import { fetchKalshiMarkets } from '@/services/kalshi/kalshi.service';
import { getConfiguredChartModel } from '../chartModel/chartModel.service';
import { observeOpeningRound, readOpeningRound, recordOpeningWait } from '../research.repository';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createOpeningRoundObserver,
  needsRoundReference,
  readOpeningPriceInputs,
} from './openingRoundObserver.service';
import { createOpeningCandleReader, openingPrefetchMs } from './openingRoundInputs.service';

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
  repository = { observeOpeningRound, readOpeningRound, recordOpeningWait },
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
  const readCandles = createOpeningCandleReader({ loadCandles, now });
  let model = null;
  let modelAvailableAt = null;
  let markets = [];
  let marketAvailableAt = null;
  const input = () => ({
    observedAt: now(),
    evidence: {
      markets,
      marketAvailableAt,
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
        await predictUpcoming();
      },
    );
  const refreshMarkets = () =>
    refresh('markets', 3000, async () => {
      const batch = await loadMarkets();
      markets = batch.markets;
      marketAvailableAt = now();
    });
  const predictUpcoming = async (poll = false) => {
    const { observedAt, evidence } = input();
    const record = await observer.predictNext(
      observedAt,
      () => readOpeningPriceInputs(observedAt, evidence),
      evidence,
      { poll },
    );
    if (record?.technical) for (const notify of issueListeners) notify(record);
    return record;
  };
  const refreshPrices = (includeHistory, onPrice = predictUpcoming, retryForOpening = false) => [
    readTrade(refresh, (trade) => {
      Object.assign(marketData, trade);
      return onPrice();
    }),
    readCandles(refresh, 15_000, retryForOpening, (batch) => {
      Object.assign(marketData, batch);
      return onPrice();
    }),
    refresh('model', 300_000, async () => {
      model = (await loadModel()).model;
      modelAvailableAt = now();
    }),
    includeHistory && refreshHistory('coinbase-btc-usd', loadSpotHistory),
  ];
  const monitoringInputs = async (schedule) => {
    const at = now();
    const inWindow = getOpeningRound(at).expiresAt - at <= nextRoundLeadMs;
    const feeds = Promise.all([
      ...refreshPrices(false, predictUpcoming, inWindow),
      refreshMarkets(),
    ]);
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
    // Start the feed requests while a missing-input check is being saved.
    // A ready snapshot is retained across retries, including a failed write.
    const checked = predictUpcoming(true);
    if (observer.hasSnapshot(round.expiresAt)) {
      // The active rule is resolved in storage. It can still require another
      // close even though the default rule could already propose a side.
      const saved = await checked;
      if (saved || observer.hasSnapshot(round.expiresAt) || now() >= round.expiresAt) return saved;
    }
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
    if (!waitForFeeds) return checked;
    const pending = Promise.all([checked, ...refreshes]);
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
  const contextInput = (schedule) => {
    // Reuse received data immediately. Polls run separately so a slow source
    // cannot move a checkpoint back in time or hold up the incumbent.
    const at = now();
    const afterOpen = at - getOpeningRound(at).startsAt < 45000;
    schedule(() =>
      Promise.all([
        refreshMarkets(),
        afterOpen && readTrade(refresh, (trade) => Object.assign(marketData, trade)),
        afterOpen &&
          readCandles(refresh, 15000, at % 900000 < 5000, (batch) =>
            Object.assign(marketData, batch),
          ),
      ]),
    );
    return input();
  };
  return { prepare, capture, drive, monitoringInputs, drain, contextInput };
};

const server = createOpeningRoundWebService();
export const prepareScheduledOpening = server.prepare;
export const captureScheduledOpening = server.capture;
export const readScheduledContext = server.contextInput;
export const drainScheduledOpeningFeeds = server.drain;
export const advanceWebOpeningRound = (schedule) => server.drive(schedule);
export const readWebMonitoringInputs = (schedule) => server.monitoringInputs(schedule);
