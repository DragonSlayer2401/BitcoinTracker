import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  fetchCoinbaseCandles,
  fetchCoinbaseStructureHistory,
} from '@/services/coinbase/coinbase.service';
import { fetchBenchmarkStructureHistory } from '@/services/kalshi/benchmarkHistory/benchmarkStructureHistory.service';
import { getStructureRefreshInterval } from '@/services/marketStructureHistory/marketStructureHistory.service';
import {
  fetchKalshiMarkets,
  fetchKalshiMarket,
  fetchKalshiBenchmark,
  getChartReferenceBatch,
} from '@/services/kalshi/kalshi.service';
import { getConfiguredChartModel } from '@/services/research/chartModel/chartModel.service';
import { openCollectorStructure } from '@/services/research/collectorStructure.service';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import {
  createOpeningRoundObserver,
  forecastNextFromFeeds,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { createNextRoundTechnical } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { createTechnicalStructureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils';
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
import { createChartTradingForecast } from '@/features/SimulatedTrading/utils/chartTradingForecast.utils';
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
  loadSpotHistory = fetchCoinbaseStructureHistory,
  loadIndexHistory = fetchBenchmarkStructureHistory,
  loadMarkets = fetchKalshiMarkets,
  loadMarket = fetchKalshiMarket,
  loadExitBook = null,
  loadBenchmark = fetchKalshiBenchmark,
  readReferenceBatch = getChartReferenceBatch,
  loadModel = getConfiguredChartModel,
  operationTimeoutMs = 30_000,
  shutdownTimeoutMs = 5000,
  structureStorage = undefined,
  paperTradingService = null,
  tradingAdvisorService = null,
}) => {
  const release = await acquireCollectorLock(statePath);
  const collectorId = randomUUID();
  const startedAt = now();
  const opening = repository.observeOpeningRound ? createOpeningRoundObserver(repository) : null;
  const session = createLiveChartSession({ captureTrendPrices: Boolean(opening) });
  const monitor = repository.appendRoundAssessment
    ? createRoundMonitor({ repository, loadBook: loadExitBook, loadMarket, now })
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
  const structure = openCollectorStructure({
    ...structureStorage,
    statePath,
    assertOwned: release.assertOwned,
    log,
    waitForRead: (read) => waitForCollectorTask(read, operationTimeoutMs),
  });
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
    const refreshAfter = getStructureRefreshInterval(batch?.status);
    if (batch?.availableAt > now() - refreshAfter) return;
    void refresh(
      `structure-${sourceId}`,
      60_000,
      async () => {
        const batch = await load();
        feeds = {
          ...feeds,
          structureHistory: {
            ...feeds.structureHistory,
            [sourceId]: { ...batch, availableAt: now() },
          },
        };
      },
      historyTasks,
    );
  };
  let starting = true;
  const captureStartupPrice = (source) => {
    if (!starting || !opening) return;
    const observedAt = now();
    const round = getOpeningRound(observedAt);
    if (round.expiresAt - observedAt > nextRoundLeadMs) return;
    const evidence = { marketData: feeds, model, modelAvailableAt };
    // Startup normally awaits all feeds. A delayed model or market request must
    // not consume the final opportunity when a price has already been received.
    refresh(
      'next-round-startup-' + source,
      0,
      () =>
        !openingClosed &&
        opening.predictNext(observedAt, (upcoming) =>
          forecastNextFromFeeds(upcoming, observedAt, evidence),
        ),
      openingTasks,
    );
  };
  const refreshFeeds = () => {
    const at = now();
    const retryPrice =
      opening &&
      getOpeningRound(at).expiresAt - at <= nextRoundLeadMs &&
      (!feeds.candles?.length || warnings.has('candles'));
    refreshHistory('coinbase-btc-usd', loadSpotHistory);
    return Promise.all([
      refresh('markets', 15_000, async () => {
        const { markets } = await loadMarkets();
        marketBatch = { markets, availableAt: now() };
      }),
      refresh('candles', retryPrice ? 1000 : 30_000, async () => {
        const candles = await loadCandles();
        feeds = { ...feeds, candles, candlesAvailableAt: now() };
        captureStartupPrice('spot');
      }),
      refresh('benchmark', 2000, async () => {
        const benchmark = await loadBenchmark();
        feeds = {
          ...feeds,
          presentationBenchmark: benchmark,
          benchmarkAvailableAt: now(),
          chartReferenceBatch: readReferenceBatch(benchmark),
        };
        captureStartupPrice('benchmark');
        if (['live', 'stale'].includes(benchmark.status))
          refreshHistory('cf-brti', loadIndexHistory);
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
        benchmarkAt: observed(feeds.presentationBenchmark?.current?.time),
        spotAt: observed(feeds.candles?.at(-1)?.time + 60_000),
        futuresAt: null,
        marketAt: observed(lastMarket?.receivedAt),
      },
      lastEvidenceAt,
      progress: { lastSuccessfulTickAt, lastFailureAt, failureCode },
    });
  };
  try {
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
    await waitForCollectorTask(refreshFeeds(), operationTimeoutMs).catch((error) => {
      if (error.code !== 'COLLECTOR_OPERATION_TIMEOUT') throw error;
      log('Some chart feeds are still pending. Available evidence will be used.');
    });
    starting = false;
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
            if (isSameKalshiContract(contract, result)) {
              outcomes.set(contract.ticker, result);
              await tradingAdvisorService?.observeOutcome?.(result);
            }
          }),
        );
        if (results.some((result) => result.status === 'rejected'))
          throw new Error('An official outcome update failed.');
      });
    if (once) await waitForCollectorTask(refreshOutcomes(), operationTimeoutMs);
    while (!signal?.aborted) {
      const observedAt = now();
      const activeMarket = (time) =>
        marketBatch.availableAt <= time &&
        marketBatch.markets.find(
          (item) =>
            isKalshiContract(item) &&
            ['open', 'active'].includes(item.status) &&
            Number.isSafeInteger(item.receivedAt) &&
            item.receivedAt <= time &&
            time - item.receivedAt <= 60_000 &&
            item.startsAt <= time &&
            time < item.expiresAt,
        );
      const market = activeMarket(observedAt) || null;
      const marketAvailableAt = marketBatch.availableAt;
      lastMarket = market;
      const openingMarkets = marketBatch.markets;
      const readSample = (time) =>
        session({ now: time, marketData: feeds, model, modelAvailableAt });
      const sample = readSample(observedAt);
      const observedPrices = session.getObservedPrices();
      const structureHistory = feeds.structureHistory;
      const settlement = projectLiveChartContract(sample, market, marketBatch.availableAt, false);
      const getForecast = (execution) => {
        const time = execution ? execution.now : observedAt;
        const contract = execution ? execution.contract : market;
        if (!Number.isSafeInteger(time) || time < observedAt || time > now() || signal?.aborted)
          return null;
        const active = time === observedAt ? market : activeMarket(time);
        if (!isSameKalshiContract(active, contract)) return null;
        const captured = time === observedAt ? sample : readSample(time);
        if (!captured) return null;
        const projected =
          time === observedAt
            ? settlement
            : projectLiveChartContract(captured, active, marketBatch.availableAt, false);
        return createChartTradingForecast({
          chartIssue: captured.issue,
          settlement: projected,
          contract: active,
        });
      };
      for (const [key, service] of [
        ['paper-trading', paperTradingService],
        ['trading-advisor', tradingAdvisorService],
      ])
        if (service) refresh(key, 0, () => service.advance({ market, getForecast }));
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
      let cutoffStructure = null;
      const publishObservation = (evidence) => {
        cutoffStructure = evidence;
        if (paths) emitPaths(evidence);
        if (!monitor || monitoringClosed || !sample) return;
        refresh(
          'round-monitoring',
          0,
          async () => {
            const result = await monitor.observe({
              sample,
              structure: evidence,
              observedPrices,
              market,
              marketAvailableAt,
            });
            if (!monitoringClosed)
              refresh(
                'round-exit-depth',
                0,
                () => monitor.refreshExitBook(result, market),
                monitoringTasks,
              );
          },
          monitoringTasks,
        );
      };
      structure.observe(observedPrices, structureHistory, publishObservation);
      if (monitor)
        refresh('round-settlement', 15_000, () => monitor.checkSettlement(), monitoringTasks);
      if (round) {
        const slot = Math.floor(round.startsAt / (round.expiresAt - round.startsAt)) % 2;
        if (round.expiresAt - observedAt <= nextRoundLeadMs)
          refresh(
            'next-round-' + slot,
            0,
            () =>
              !openingClosed &&
              opening.predictNext(observedAt, (upcoming) => {
                // The current price prefix remains available during a slow sidecar restore.
                const evidence =
                  cutoffStructure ??
                  createTechnicalStructureTracker().observe(observedPrices, structureHistory);
                return createNextRoundTechnical(upcoming, sample, evidence, observedPrices);
              }),
            openingTasks,
          );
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
            settlement,
            outcomes: observedOutcomes,
          });
          await waitForCollectorTask(pendingWrite, operationTimeoutMs);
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
          issuedHorizons:
            sample?.issue.forecasts.filter((forecast) => forecast.status === 'issued').length ?? 0,
          settlementStatus: settlement?.status ?? 'unavailable',
          reason: settlement?.reason ?? null,
        };
        log(JSON.stringify(report));
        return report;
      }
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
    let releaseSafely = true;
    // Drain optional structure concurrently with the ordinary final heartbeat
    // and service shutdown. Only a write already in flight needs the lock.
    const structureShutdown = waitForCollectorTask(structure.drain(), shutdownTimeoutMs)
      .catch(() => log('Technical structure checkpoint shutdown timed out.'))
      .then(() => structure.close());
    // Opening rows use their own idempotent database transaction, never the state file.
    const openingShutdown = waitForCollectorTask(
      Promise.allSettled(openingTasks.values()),
      shutdownTimeoutMs,
    ).catch(() => {
      openingClosed = true;
      log('Round opening storage shutdown timed out.');
    });
    try {
      await waitForCollectorTask(
        Promise.allSettled([...tasks.values(), ...(pendingWrite ? [pendingWrite] : [])]),
        shutdownTimeoutMs,
      );
      await waitForCollectorTask(
        Promise.all([
          paperTradingService?.stop(stopStatus),
          tradingAdvisorService?.stop(stopStatus),
        ]),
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
