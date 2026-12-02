// @ts-check
import { buildMarketSnapshot } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import {
  isMarketTime,
  marketSources,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const lookbackMs = 3_600_000;
const referenceSource = 'cf-brti';
const referenceRecording = 'dashboard-kalshi-rest-values';

const hasArrived = (receivedAt, availableAt, asOf) =>
  isMarketTime(receivedAt) &&
  isMarketTime(availableAt) &&
  receivedAt <= availableAt &&
  availableAt <= asOf;

const observation = (sourceId, recordingId, fields) => ({
  sourceId,
  instrument: marketSources[sourceId].instrument,
  currency: marketSources[sourceId].currency,
  provenance: 'original-recording',
  recordingId,
  ...fields,
});

// The dashboard receives the Kalshi /values REST batch. A repoll of the same
// second must preserve its earliest local availability across chart snapshots.
// This endpoint strips original decimals and exchange amendment metadata. Its
// numeric prices support chart analysis only. Conflicting vintages stay excluded.
export const createPresentationMarket = () => {
  const seconds = new Map();
  let lastBatch = null;
  let lastBatchAt = null;
  let gap = null;
  const observe = ({
    asOf,
    benchmark,
    benchmarkAvailableAt,
    benchmarkErrorAt,
    ticker,
    tickerAvailableAt,
    derivatives,
  }) => {
    const cutoff = asOf - lookbackMs;
    for (const time of seconds.keys()) if (time < cutoff) seconds.delete(time);
    if (gap && gap.availableAt < cutoff) gap = null;
    if (
      benchmark &&
      (lastBatchAt === null || benchmarkAvailableAt > lastBatchAt) &&
      hasArrived(benchmark.receivedAt, benchmarkAvailableAt, asOf) &&
      benchmark.source === 'CF Benchmarks BRTI' &&
      !benchmark.transport &&
      ['live', 'stale', 'unauthorized', 'not-configured', 'unavailable'].includes(benchmark.status)
    ) {
      lastBatch = benchmark;
      lastBatchAt = benchmarkAvailableAt;
      if (
        ['live', 'stale'].includes(benchmark.status) &&
        Array.isArray(benchmark.samples) &&
        benchmark.samples.length <= 5000
      ) {
        for (const sample of benchmark.samples) {
          if (
            !isMarketTime(sample?.time) ||
            sample.time % 1000 ||
            sample.time < cutoff ||
            sample.time > benchmark.receivedAt ||
            !Number.isFinite(sample.price) ||
            sample.price <= 0
          )
            continue;
          const versions = seconds.get(sample.time) ?? [];
          // Two distinct values already establish an unresolved source conflict.
          if (versions.length === 2 || versions.some((value) => value.price === sample.price))
            continue;
          versions.push(
            observation(referenceSource, referenceRecording, {
              id: `reference-${sample.time}-${versions.length}`,
              kind: 'reference',
              price: sample.price,
              eventAt: sample.time,
              receivedAt: benchmark.receivedAt,
              availableAt: benchmarkAvailableAt,
              receiptKind: 'batch',
            }),
          );
          seconds.set(sample.time, versions);
        }
      } else if (benchmark.available === false) {
        gap = observation(referenceSource, referenceRecording, {
          kind: 'gap',
          id: 'gap-' + benchmarkAvailableAt,
          reason: 'feed_unavailable',
          eventAt: benchmark.receivedAt,
          receivedAt: benchmark.receivedAt,
          availableAt: benchmarkAvailableAt,
        });
      }
    }
    const observations = [...seconds.values()].flat();
    if (gap) observations.push(gap);
    if (ticker && hasArrived(ticker.receivedAt, tickerAvailableAt, asOf)) {
      observations.push(
        observation('coinbase-btc-usd', 'dashboard-coinbase-quote', {
          kind: 'quote',
          id: 'quote-' + ticker.receivedAt,
          price: ticker.price,
          bid: ticker.bid,
          ask: ticker.ask,
          eventAt: ticker.time,
          receivedAt: ticker.receivedAt,
          availableAt: tickerAvailableAt,
        }),
      );
    }
    // The futures snapshot has the capture clock of the poll, but omits the
    // ticker's individual receipt. Do not turn that poll into a source receipt.
    const market = buildMarketSnapshot({ decisionAt: asOf, lookbackMs, observations });
    const feeds = Object.values(market.sources).map((source) => ({
      sourceId: source.sourceId,
      available: source.available,
      sourceAgeMs: source.sourceAgeMs,
      receiptAgeMs: source.receiptAgeMs,
      reason: source.reason,
      eventAt: source.latest?.eventAt ?? null,
      receivedAt: source.latest?.receivedAt ?? null,
      transportStatus: null,
      transportObservedAt: null,
    }));
    const futures = feeds.find((source) => source.sourceId === 'bybit-btcusdt');
    const reference = feeds.find((source) => source.sourceId === referenceSource);
    const requestFailed =
      isMarketTime(benchmarkErrorAt) &&
      benchmarkErrorAt <= asOf &&
      (lastBatchAt === null || benchmarkErrorAt >= lastBatchAt);
    reference.transportStatus = requestFailed ? 'request_failed' : (lastBatch?.status ?? null);
    reference.transportObservedAt = requestFailed ? benchmarkErrorAt : lastBatchAt;
    if (
      !reference.available &&
      ['unauthorized', 'not-configured', 'unavailable', 'request_failed'].includes(
        reference.transportStatus,
      )
    )
      reference.reason = 'benchmark_' + reference.transportStatus.replaceAll('-', '_');
    if (
      derivatives?.source === 'bybit-linear' &&
      derivatives.symbol === 'BTCUSDT' &&
      isMarketTime(derivatives.asOf) &&
      derivatives.asOf <= asOf &&
      derivatives.ticker
    )
      futures.reason = 'missing_per_message_receipt';
    return { market, feeds };
  };
  return { observe };
};
