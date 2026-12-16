export const openingWarmupMs = 20_000;
export const openingPrefetchMs = 75_000;
const source = 'coinbase-btc-usd';

// The normal history request may still be fetching the previous minute when
// the window starts. Give the new close its own in-flight request, shared by
// all callers in this worker, and ignore a late reply from the old request.
export const createOpeningCandleReader = ({ loadCandles, now }) => {
  let latestRequest;
  return (refresh, intervalMs, retryForOpening, publish) =>
    refresh(
      retryForOpening ? 'opening-candles' : 'candles',
      retryForOpening ? 1000 : intervalMs,
      async () => {
        const request = { at: now() };
        latestRequest = request;
        let candles;
        try {
          candles = await loadCandles();
        } catch (error) {
          if (latestRequest === request) await publish({ candlesFailedAt: request.at });
          throw error;
        }
        if (latestRequest === request)
          await publish({ candles, candlesAvailableAt: now(), candlesFailedAt: null });
      },
    );
};

// Keep an earlier source when a newer packet has no observation for that source.
// At identical availability times the first packet (the committed one in storage) wins.
const latestBy = (entries, clock, cutoff) =>
  entries.reduce((latest, item) => {
    const time = clock(item);
    return Number.isSafeInteger(time) &&
      time > 0 &&
      time <= cutoff &&
      (!latest || time > clock(latest))
      ? item
      : latest;
  }, null);

export const selectOpeningInputs = (bundles, cutoff) => {
  const entries = bundles.filter(Boolean);
  const tick = latestBy(
    entries,
    (entry) => entry.marketData?.spotTicker && entry.marketData.spotTickerAvailableAt,
    cutoff,
  )?.marketData;
  const spot = latestBy(
    entries,
    (entry) => Array.isArray(entry.marketData?.candles) && entry.marketData.candlesAvailableAt,
    cutoff,
  )?.marketData;
  const artifact = latestBy(entries, (entry) => entry.modelAvailableAt, cutoff);
  const history = latestBy(
    entries,
    (entry) => entry.marketData?.structureHistory?.[source]?.availableAt,
    cutoff,
  )?.marketData.structureHistory[source];
  const checkpoint = latestBy(
    entries,
    (entry) => {
      const saved = entry.structureCheckpoint;
      return saved?.version === 'technical-structure-checkpoint-v1' &&
        saved.provenance === 'original-recording' &&
        saved.sourceId === source
        ? saved.decisionAt
        : null;
    },
    cutoff,
  )?.structureCheckpoint;
  return {
    marketData: {
      ...(tick && {
        spotTicker: tick.spotTicker,
        spotTickerAvailableAt: tick.spotTickerAvailableAt,
        spotTrades: (tick.spotTrades ?? []).filter((row) => row.availableAt <= cutoff),
      }),
      ...(spot && { candles: spot.candles, candlesAvailableAt: spot.candlesAvailableAt }),
      structureHistory: history ? { [source]: history } : {},
    },
    model: artifact?.model ?? null,
    modelAvailableAt: artifact?.modelAvailableAt ?? null,
    ...(checkpoint && { structureCheckpoint: checkpoint }),
  };
};
