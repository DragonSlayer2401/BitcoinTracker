import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fetchCoinbaseCandles, fetchCoinbaseTicker } from '@/services/coinbase/coinbase.service';
import { readRoundPressure } from '@/services/coinbase/roundPressure.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';
import {
  fetchCoinbaseFallbackTrade,
  fetchCoinbaseTradeForecast,
} from '@/services/coinbase/coinbaseTradeForecast.service';
import { createCoinbaseRoundPriceReader } from '@/services/coinbase/coinbaseRoundPrice.service';
import {
  getHorizonForecasts,
  hasCurrentChartEvidence,
  tradeForecastHorizons,
} from '@/features/Forecasting/features/TechnicalForecast/utils/chartHorizonReport.utils';
import { getStructureRefreshInterval } from '@/services/marketStructureHistory/marketStructureHistory.service';
import { fetchKalshiMarkets, fetchKalshiMarket } from '@/services/kalshi/kalshi.service';
import { getConfiguredChartModel } from '@/services/research/chartModel/chartModel.service';
import { openCollectorStructure } from '@/services/research/collectorStructure.service';
import {
  createForecastJournalPriceChecker,
  createRoundReviewRecorder,
} from '@/services/research/forecastJournal/forecastJournalRecording.service';
import {
  createRoundMonitor,
  coinbaseMonitorArchive,
} from '@/services/research/roundMonitoring/roundMonitor.service';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { createOpeningCandleReader } from '@/services/research/openingRound/openingRoundInputs.service';
import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  acquireCollectorLock,
  createCollectorStateStore,
} from '@/services/research/collectorStorage.service';
import {
  isKalshiContract,
  isSameKalshiContract,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  assessLivePricePaths,
  createLiveChartSession,
  projectLiveChartContract,
} from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createResearchRecorder } from './utils/researchRecorder.utils';
import {
  COLLECTOR_HEARTBEAT_VERSION,
  COLLECTOR_HEALTH_POLICY,
  CURRENT_COLLECTOR_CODE_VERSION,
  CURRENT_COLLECTOR_RESEARCH_VERSION,
  getCollectorFailureCode,
} from './utils/collectorHealth.utils';

export const waitForCollectorTask = async (task, timeoutMs) => {
  let timeout;
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              Object.assign(new Error('Collector operation timed out.'), {
                code: 'COLLECTOR_OPERATION_TIMEOUT',
              }),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
};

export const runResearchCollector = async ({
  once = false,
  paths = false,
  statePath,
  repository,
  signal,
  now = Date.now,
  sleep = (ms) => delay(ms, undefined, { signal }),
  log = console.log,
  loadCandles = fetchCoinbaseCandles,
  loadTradeForecast = fetchCoinbaseTradeForecast,
  loadTicker = fetchCoinbaseTicker,
  loadTrade = fetchCoinbaseFallbackTrade,
  loadSpotHistory = fetchCoinbaseStructureHistory,
  loadMarkets = fetchKalshiMarkets,
  loadMarket = fetchKalshiMarket,
  loadJournalPrices,
  loadReviewMarket,
  recoveryArchive = coinbaseMonitorArchive,
  loadModel = getConfiguredChartModel,
  operationTimeoutMs = 30_000,
  shutdownTimeoutMs = 5000,
  structureStorage = undefined,
}) => {
  const release = await acquireCollectorLock(statePath);
  const collectorId = randomUUID();
  const startedAt = now();
  const opening = repository.observeOpeningRound
    ? createOpeningRoundObserver(repository, readRoundPressure)
    : null;
  const checkJournalPrices =
    !once && repository.nextForecastJournalPriceCheck && repository.recordForecastJournalPrices
      ? createForecastJournalPriceChecker({
          nextRound: repository.nextForecastJournalPriceCheck,
          loadPrices: loadJournalPrices,
          savePrices: repository.recordForecastJournalPrices,
          now,
        })
      : null;
  const reviewRounds =
    !once && repository.maintainRoundReviews
      ? createRoundReviewRecorder({
          maintain: repository.maintainRoundReviews,
          save: repository.persistChartEvidence,
          loadMarket: loadReviewMarket,
          now,
        })
      : null;
  const tasks = new Map();
  const historyTasks = new Map();
  const openingTasks = new Map();
  const monitoringTasks = new Map();
  let monitoringClosed = false;
  let openingClosed = false;
  const attempted = new Map();
  const warnings = new Set();
  const outcomes = new Map();
  const outcomeAttempts = new Map();
  let marketBatch = { availableAt: null, markets: [] };
  let feeds = {};
  const readTrade = createCoinbaseRoundPriceReader({ loadTicker, loadTrade, now });
  const readCandles = createOpeningCandleReader({ loadCandles, now });
  let model = null;
  let modelAvailableAt = null;
  let lastEvidenceAt = null;
  let lastSuccessfulTickAt = null;
  let lastFailureAt = null;
  let failureCode = null;
  let lastMarket = null;
  let stopStatus = 'stopped';
  let pendingWrite = null;
  let storageFailures = 0;
  let nextWriteAt = 0;
  let lastPathMinute = null;
  let needsTradeForecast = true;
  const structure = openCollectorStructure({
    ...structureStorage,
    statePath,
    assertOwned: release.assertOwned,
    log,
    waitForRead: (read) => waitForCollectorTask(read, operationTimeoutMs),
  });
  const session = createLiveChartSession({
    sourceId: 'coinbase-btc-usd',
    captureTrendPrices: Boolean(opening),
    observeStructure: structure.observe,
  });
  const monitor = repository.appendRoundAssessment
    ? createRoundMonitor({
        repository,
        loadMarket,
        now,
        recoveryArchive,
        observeStructure: structure.observe,
      })
    : null;
  const refresh = (name, interval, work, pendingTasks = tasks) => {
    if (pendingTasks.has(name)) return pendingTasks.get(name);
    const time = now();
    if (time - (attempted.get(name) ?? -Infinity) < interval) return Promise.resolve();
    attempted.set(name, time);
    const job = Promise.resolve()
      .then(work)
      .then(() => warnings.delete(name))
      .catch(() => {
        if (!warnings.has(name))
          log(
            `Collector ${name} update failed. Previously received records retain their original timestamps.`,
          );
        warnings.add(name);
      })
      .finally(() => pendingTasks.delete(name));
    pendingTasks.set(name, job);
    return job;
  };
  const refreshHistory = (sourceId, load) => {
    // Optional history must never delay a clock tick or the original startup inputs.
    const batch = feeds.structureHistory?.[sourceId];
    const refreshAfter = getStructureRefreshInterval(batch?.status, sourceId);
    if (batch?.availableAt > now() - refreshAfter) return;
    void refresh(
      `structure-${sourceId}`,
      Math.min(60_000, refreshAfter),
      async () => {
        const batch = await load();
        feeds = {
          ...feeds,
          structureHistory: {
            ...feeds.structureHistory,
            [sourceId]: { ...batch, availableAt: now() },
          },
        };
        captureOpeningPrice('history');
      },
      historyTasks,
    );
  };
  let finishedFor = null;
  const predictNext = async (observedAt, readPrices, evidence, poll) => {
    if (openingClosed) return;
    const record = await opening.predictNext(observedAt, readPrices, evidence, { poll });
    const startsAt = getOpeningRound(observedAt).expiresAt;
    if (record?.technical || opening.isFinished(startsAt)) finishedFor = startsAt;
  };
  const captureOpeningPrice = (source, poll = false) => {
    if (!opening || openingClosed || signal?.aborted) return;
    const observedAt = now();
    const round = getOpeningRound(observedAt);
    if (round.expiresAt - observedAt > nextRoundLeadMs || finishedFor === round.expiresAt) return;
    const evidence = {
      marketData: feeds,
      model,
      modelAvailableAt,
      markets: marketBatch.markets,
      marketAvailableAt: marketBatch.availableAt,
    };
    const readPrices = () => readOpeningPriceInputs(observedAt, evidence, session);
    // A delayed model, market request or chart write must not consume the
    // opportunity to issue as soon as the required price actually arrives.
    refresh(
      'next-round-receipt-' + source,
      0,
      () => predictNext(observedAt, readPrices, evidence, poll),
      openingTasks,
    );
  };
  const refreshFeeds = () => {
    const at = now();
    const round = getOpeningRound(at);
    const retryPrice =
      opening && round.expiresAt - at <= nextRoundLeadMs && finishedFor !== round.expiresAt;
    refreshHistory('coinbase-btc-usd', loadSpotHistory);
    return Promise.all([
      readTrade(refresh, (trade) => {
        feeds = { ...feeds, ...trade };
        captureOpeningPrice('spot-trades');
      }),
      needsTradeForecast &&
        refresh('trade-forecast', 5000, async () => {
          const tradeForecast = await loadTradeForecast();
          feeds = { ...feeds, tradeForecast, tradeForecastAvailableAt: now() };
        }),
      refresh('markets', 15_000, async () => {
        const { markets } = await loadMarkets();
        marketBatch = { markets, availableAt: now() };
      }),
      readCandles(refresh, 30_000, retryPrice, (batch) => {
        feeds = { ...feeds, ...batch };
        captureOpeningPrice('spot');
      }),
      refresh('chart-model', 300_000, async () => {
        try {
          const configured = await loadModel();
          model = configured.model;
        } catch (error) {
          // Preserve the chart scorer’s explicit unverified-model fallback after a failed reload.
          model = {};
          throw error;
        } finally {
          modelAvailableAt = now();
        }
      }),
    ]);
  };
  const retryOpening = () => {
    const at = now();
    const current = getOpeningRound(at);
    if (
      signal?.aborted ||
      current.expiresAt - at > nextRoundLeadMs ||
      finishedFor === current.expiresAt
    )
      return;
    captureOpeningPrice('poll', true);
    refreshFeeds();
  };
  const heartbeat = (status) => {
    if (!repository.writeCollectorHeartbeat) return Promise.resolve();
    const heartbeatAt = now();
    const observed = (time) =>
      Number.isSafeInteger(time) && time > 0 && time <= heartbeatAt ? time : null;
    return repository.writeCollectorHeartbeat({
      version: COLLECTOR_HEARTBEAT_VERSION,
      collectorId,
      codeVersion: CURRENT_COLLECTOR_CODE_VERSION,
      researchVersion: CURRENT_COLLECTOR_RESEARCH_VERSION,
      startedAt,
      heartbeatAt,
      status,
      feeds: {
        tradeAt: observed(feeds.spotTrades?.at(-1)?.time),
        spotAt: observed(feeds.candles?.at(-1)?.time + 60_000),
        futuresAt: null,
        marketAt: observed(lastMarket?.receivedAt),
      },
      lastEvidenceAt,
      progress: { lastSuccessfulTickAt, lastFailureAt, failureCode },
    });
  };
  try {
    monitor?.prepareHistory();
    const store = await createCollectorStateStore({
      statePath: `${statePath}.chart.json`,
      assertOwnership: release.assertOwned,
      createRecorder: createResearchRecorder,
      persistRows: async (rows) => {
        await repository.persistChartEvidence(rows);
        lastEvidenceAt = Math.max(lastEvidenceAt ?? 0, ...rows.map((row) => row.recordedAt));
      },
    });
    await waitForCollectorTask(
      refresh('startup-health', 0, () => heartbeat('starting')),
      operationTimeoutMs,
    );
    captureOpeningPrice('startup', true);
    await waitForCollectorTask(refreshFeeds(), Math.min(250, operationTimeoutMs)).catch((error) => {
      if (error.code !== 'COLLECTOR_OPERATION_TIMEOUT') throw error;
      log('Some chart feeds are still pending. Available evidence will be used.');
    });
    const refreshOutcomes = () =>
      refresh('outcomes', 5000, async () => {
        const pending = store.getState()?.markets ?? [];
        const pendingTickers = new Set(pending.map((row) => row.contract.ticker));
        for (const ticker of outcomeAttempts.keys())
          if (!pendingTickers.has(ticker)) outcomeAttempts.delete(ticker);
        const due = pending
          .filter(
            ({ contract }) =>
              contract.expiresAt <= now() &&
              now() - (outcomeAttempts.get(contract.ticker) ?? 0) >= 15_000,
          )
          .sort(
            (a, b) =>
              (outcomeAttempts.get(a.contract.ticker) ?? 0) -
              (outcomeAttempts.get(b.contract.ticker) ?? 0),
          )
          .slice(0, 8);
        const results = await Promise.allSettled(
          due.map(async ({ contract }) => {
            outcomeAttempts.set(contract.ticker, now());
            const result = await loadMarket(contract.ticker);
            if (isSameKalshiContract(contract, result)) outcomes.set(contract.ticker, result);
          }),
        );
        if (results.some((result) => result.status === 'rejected'))
          throw new Error('An official outcome update failed.');
      });
    if (once) await waitForCollectorTask(refreshOutcomes(), operationTimeoutMs);
    while (!signal?.aborted) {
      const observedAt = now();
      const market =
        (marketBatch.availableAt <= observedAt &&
          marketBatch.markets.find(
            (item) =>
              isKalshiContract(item) &&
              ['open', 'active'].includes(item.status) &&
              Number.isSafeInteger(item.receivedAt) &&
              item.receivedAt <= observedAt &&
              observedAt - item.receivedAt <= 60_000 &&
              item.startsAt <= observedAt &&
              observedAt < item.expiresAt,
          )) ||
        null;
      const marketAvailableAt = marketBatch.availableAt;
      lastMarket = market;
      const openingMarkets = marketBatch.markets;
      const marketData = opening || monitor ? getOpeningFeedsAtCutoff(feeds, observedAt) : feeds;
      const sample = session({ now: observedAt, marketData, model, modelAvailableAt });
      const observedPrices = session.getObservedPrices();
      const trade = feeds.tradeForecast,
        tradeAt = feeds.tradeForecastAvailableAt;
      let horizonForecasts;
      const readHorizons = () =>
        (horizonForecasts ??= getHorizonForecasts(sample?.issue, trade, tradeAt));
      needsTradeForecast =
        !sample ||
        tradeForecastHorizons.some((seconds) => {
          const forecast = sample.issue.forecasts.find((row) => row.horizonSeconds === seconds);
          if (hasCurrentChartEvidence(forecast)) return false;
          const selected = readHorizons().find((row) => row.horizonSeconds === seconds);
          return (
            !hasCurrentChartEvidence(selected) || selected.series?.construction === 'trade-history'
          );
        });
      const settlement = projectLiveChartContract(sample, market, marketBatch.availableAt, false);
      const emitPaths = (evidence) => {
        const minute = Math.floor(observedAt / 60_000);
        if (!sample || (lastPathMinute !== null && minute <= lastPathMinute)) return;
        try {
          const assessment = assessLivePricePaths(
            sample,
            evidence,
            market,
            marketAvailableAt,
            false,
          );
          log(
            JSON.stringify({
              type: 'price-path-assessment',
              decisionAt: observedAt,
              calculatedAt: now(),
              ...assessment,
            }),
          );
          lastPathMinute = minute;
        } catch {
          log('Could not produce the optional price path report at this cutoff.');
        }
      };
      const round = opening && getOpeningRound(observedAt);
      if (paths) emitPaths(sample?.structure);
      if (monitor && !monitoringClosed) {
        monitor.prepareHistory();
        const evidence = {
          marketData: feeds,
          model,
          modelAvailableAt,
          markets: marketBatch.markets,
          marketAvailableAt: marketBatch.availableAt,
        };
        refresh(
          'round-monitoring',
          0,
          () => monitor.observeFeeds({ observedAt, evidence, market, marketAvailableAt }),
          monitoringTasks,
        );
      }
      if (monitor)
        refresh('round-settlement', 15_000, () => monitor.checkSettlement(), monitoringTasks);
      if (round) {
        const slot = Math.floor(round.startsAt / (round.expiresAt - round.startsAt)) % 2;
        if (round.expiresAt - observedAt <= nextRoundLeadMs && finishedFor !== round.expiresAt) {
          const evidence = { marketData: feeds, model, modelAvailableAt };
          refresh(
            'next-round-' + slot,
            0,
            () => predictNext(observedAt, () => ({ sample, observedPrices }), evidence, true),
            openingTasks,
          );
          if (!once) refreshFeeds();
        }
        refresh(
          'round-reference-' + slot,
          0,
          () =>
            !openingClosed &&
            opening.observe({ observedAt, markets: openingMarkets, marketAvailableAt }),
          openingTasks,
        );
      }
      if (observedAt >= nextWriteAt) {
        // The archive commits at most 100 events. Reserve one slot for this minute’s forecast.
        const observedOutcomes = [...outcomes.values()].slice(0, 99);
        try {
          pendingWrite = store.advance({
            now: observedAt,
            market,
            chartIssue: sample?.issue,
            readHorizonForecasts: readHorizons,
            settlement,
            outcomes: observedOutcomes,
          });
          // Keep the same one-second checks during a slow chart archive write.
          // The shared feed readers suppress duplicate in-flight requests.
          const retryTimer = opening && !once ? setInterval(retryOpening, 1000) : null;
          await waitForCollectorTask(pendingWrite, operationTimeoutMs).finally(() =>
            clearInterval(retryTimer),
          );
          pendingWrite = null;
          lastSuccessfulTickAt = now();
          failureCode = null;
          storageFailures = 0;
          nextWriteAt = 0;
          for (const outcome of observedOutcomes) {
            if (outcomes.get(outcome.ticker) === outcome) outcomes.delete(outcome.ticker);
          }
        } catch (error) {
          if (error.code !== 'COLLECTOR_OPERATION_TIMEOUT') pendingWrite = null;
          lastFailureAt = now();
          failureCode = getCollectorFailureCode(error);
          if (
            once ||
            [
              'COLLECTOR_OPERATION_TIMEOUT',
              'COLLECTOR_LOCK_LOST',
              'COLLECTOR_STATE_INVALID',
            ].includes(error.code)
          )
            throw error;
          nextWriteAt = now() + Math.min(5000, 1000 * 2 ** Math.min(storageFailures++, 3));
          log(`Chart archive write failed (${failureCode}); the original outbox will retry.`);
        }
      }
      refresh('health', COLLECTOR_HEALTH_POLICY.heartbeatIntervalMs, () => heartbeat('running'));
      if (once) {
        const report = {
          decisionAt: observedAt,
          contractTicker: market?.ticker ?? null,
          sourceId: sample?.issue.series?.sourceId ?? null,
          horizonForecasts: readHorizons(),
          issuedHorizons: readHorizons().filter((forecast) => forecast.status === 'issued').length,
          settlementStatus: settlement?.status ?? 'unavailable',
          reason: settlement?.reason ?? null,
        };
        log(JSON.stringify(report));
        return report;
      }
      if (checkJournalPrices)
        refresh('journal-prices', 15_000, checkJournalPrices, monitoringTasks);
      if (reviewRounds && getOpeningRound(observedAt).expiresAt - observedAt > nextRoundLeadMs)
        refresh('round-reviews', 15_000, reviewRounds, monitoringTasks);
      refreshOutcomes();
      refreshFeeds();
      await sleep(1000);
    }
  } catch (error) {
    if (!signal?.aborted) {
      stopStatus = 'error';
      throw error;
    }
  } finally {
    // Stop accepting feed callbacks before taking the shutdown snapshot.
    openingClosed = true;
    let releaseSafely = true;
    // Drain structure writes alongside the final heartbeat. An active write still owns the lock.
    const structureShutdown = waitForCollectorTask(structure.drain(), shutdownTimeoutMs)
      .catch(() => log('Technical structure checkpoint shutdown timed out.'))
      .then(() => structure.close());
    // Opening rows use their own idempotent database transaction, never the state file.
    const openingShutdown = waitForCollectorTask(
      Promise.allSettled(openingTasks.values()),
      shutdownTimeoutMs,
    ).catch(() => {
      log('Round opening storage shutdown timed out.');
    });
    try {
      await waitForCollectorTask(
        Promise.allSettled([...tasks.values(), ...(pendingWrite ? [pendingWrite] : [])]),
        shutdownTimeoutMs,
      );
      await waitForCollectorTask(
        heartbeat(stopStatus).catch(() => {}),
        shutdownTimeoutMs,
      );
    } catch {
      releaseSafely = false;
      log('The collector retained its state lock while an operation is unfinished.');
    }
    const structuralWrites = await structureShutdown;
    if (releaseSafely && structuralWrites.length) {
      log('The collector will release its state lock after the active structural write finishes.');
      Promise.allSettled(structuralWrites)
        .then(release)
        .catch(() =>
          log('Could not release the collector state lock after checkpoint completion.'),
        );
    } else if (releaseSafely) await release();
    await openingShutdown;
    monitoringClosed = true;
    await waitForCollectorTask(
      Promise.allSettled(monitoringTasks.values()),
      shutdownTimeoutMs,
    ).catch(() => log('Round monitoring shutdown timed out.'));
  }
};
