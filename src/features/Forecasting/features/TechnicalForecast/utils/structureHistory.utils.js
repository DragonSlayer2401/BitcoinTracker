import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import {
  isMarketTime as positiveTime,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const minute = 60_000;
const hour = 60 * minute;
const version = 'structure-price-history-v1';
const sources = {
  'coinbase-btc-usd': { instrument: 'BTC-USD', currency: 'USD', construction: 'native-minutes' },
};
export const structureHistoryBudgets = Object.freeze({
  5: 120,
  15: 120,
  30: 120,
  60: 120,
  180: 120,
  300: 96,
  900: 48,
  3600: 12,
});
export const structureHistoryLookbackMs = 13 * hour;
const positivePrice = (value) => Number.isFinite(value) && value > 0;
const isProvenance = (value) => ['original-recording', 'synthetic-fixture'].includes(value);
const sameValues = (a, b) =>
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume;
const validPrices = (row) =>
  [row.open, row.high, row.low, row.close].every(positivePrice) &&
  row.low <= Math.min(row.open, row.close) &&
  row.high >= Math.max(row.open, row.close) &&
  Number.isFinite(row.volume) &&
  row.volume >= 0;

// Keep minute input for all larger UTC buckets. The exposed one-minute frame has
// its own smaller analysis budget. Each stored row remembers the first consumer
// availability of its current value and the most recent source vintage compared.
const firstBucket = (cutoff, interval, forStorage = false) => {
  const width = interval * 1000;
  const count =
    forStorage && interval === 60
      ? structureHistoryLookbackMs / minute
      : structureHistoryBudgets[interval];
  return (Math.floor(cutoff / width) - count) * width;
};
const newSeries = (sourceId, provenance, cutoff) => ({
  sourceId,
  provenance,
  cutoff,
  lastBatch: null,
  // Only disappearance within the current live observer is evidence. A restarted
  // observer can have a much shorter publication window than the saved archive.
  liveBars: new Map(),
  frames: new Map(marketIntervals.map((interval) => [interval, new Map()])),
});

const storeBar = (frame, startAt, values, availableAt, vintage = availableAt) => {
  const prior = frame.get(startAt);
  if (prior && vintage < prior.vintage) return;
  if (prior && sameValues(prior, values)) {
    prior.vintage = vintage;
  } else {
    if (prior?.vintage === vintage) {
      // Two different values with the same receipt have no justifiable ordering.
      values = missing;
      availableAt = Math.max(availableAt, prior.availableAt);
    }
    frame.set(startAt, {
      startAt,
      availableAt,
      vintage,
      open: values.open,
      high: values.high,
      low: values.low,
      close: values.close,
      volume: values.volume,
    });
  }
};
const missing = { open: null, high: null, low: null, close: null, volume: null };

const readBatch = (series, batch, cutoff) => {
  if (
    series.provenance !== 'original-recording' ||
    series.lastBatch === batch ||
    batch?.sourceId !== series.sourceId ||
    !matchesObservedPriceSeries(batch, series.sourceId, 'native-minutes', series.provenance) ||
    !Array.isArray(batch.minutes) ||
    batch.minutes.length > structureHistoryLookbackMs / minute ||
    !positiveTime(batch.receivedAt) ||
    !positiveTime(batch.availableAt) ||
    batch.receivedAt > batch.availableAt ||
    batch.availableAt > cutoff
  )
    return;
  series.lastBatch = batch;
  const floor = firstBucket(cutoff, 60, true);
  const frame = series.frames.get(60);
  const present = new Set();
  const validReceipt = (receipt, endAt) =>
    positiveTime(receipt) && endAt <= receipt && receipt <= batch.receivedAt;
  for (const item of batch.minutes) {
    if (
      !item ||
      !matchesObservedPriceSeries(item, series.sourceId, 'native-minutes', series.provenance) ||
      !positiveTime(item.time) ||
      item.time % minute ||
      item.time < floor ||
      item.time + minute > batch.receivedAt
    )
      continue;
    present.add(item.time);
    const receipt = item.receivedAt === undefined ? batch.receivedAt : item.receivedAt;
    if (
      !validReceipt(receipt, item.time + minute) ||
      (item.availableAt !== undefined &&
        (!positiveTime(item.availableAt) ||
          item.availableAt < receipt ||
          item.availableAt > batch.availableAt))
    )
      continue;
    const values = validPrices(item) ? item : missing;
    storeBar(frame, item.time, values, batch.availableAt, receipt);
  }
  // A newer, successfully queried time span can withdraw an old minute. An
  // unavailable page establishes no such fact about its previous observations.
  if (
    Array.isArray(batch.coverage) &&
    batch.coverage.length <= structureHistoryLookbackMs / minute
  ) {
    for (const range of batch.coverage) {
      if (!range) continue;
      const { startAt, endAt } = range;
      const receipt = range.receivedAt === undefined ? batch.receivedAt : range.receivedAt;
      if (
        !positiveTime(startAt) ||
        !positiveTime(endAt) ||
        startAt % minute ||
        endAt % minute ||
        endAt <= startAt ||
        !validReceipt(receipt, endAt) ||
        endAt - startAt > structureHistoryLookbackMs
      )
        continue;
      for (let bucket = Math.max(floor, startAt); bucket < endAt; bucket += minute) {
        if (!present.has(bucket)) {
          // Retain a successfully observed gap even when an older price happens
          // to arrive afterwards or in the first response after a restart.
          storeBar(frame, bucket, missing, batch.availableAt, receipt);
        }
      }
    }
  }
};

const readSnapshot = (series, snapshot) => {
  let liveStart = Infinity;
  let liveEnd = 0;
  for (const interval of marketIntervals) {
    const frame = series.frames.get(interval);
    const floor = firstBucket(snapshot.decisionAt, interval, true);
    for (const startAt of frame.keys()) if (startAt < floor) frame.delete(startAt);
    if (interval < 60) continue;
    const width = interval * 1000;
    const expected = interval / 60;
    const seen = new Set();
    for (const bar of snapshot.bars[interval]) {
      if (
        bar?.sourceId !== series.sourceId ||
        !matchesObservedPriceSeries(bar, series.sourceId, 'native-minutes', series.provenance) ||
        bar.construction !== sources[series.sourceId].construction ||
        bar.instrument !== sources[series.sourceId].instrument ||
        bar.currency !== 'USD' ||
        bar.recordingId !== null ||
        bar.connectionId !== null ||
        bar.intervalSeconds !== interval ||
        bar.revisionCutoff !== snapshot.decisionAt ||
        bar.boundary !== '[start,end)' ||
        !positiveTime(bar.startAt) ||
        bar.startAt % width ||
        bar.startAt < floor ||
        bar.endAt !== bar.startAt + width ||
        bar.state !== 'complete' ||
        bar.reason !== null ||
        bar.sampleCount !== expected ||
        bar.expectedSampleCount !== expected ||
        bar.firstEventAt !== bar.startAt + minute ||
        bar.lastEventAt !== bar.endAt ||
        !positiveTime(bar.availableAt) ||
        bar.availableAt < bar.endAt ||
        bar.availableAt > snapshot.decisionAt ||
        bar.volumeUnit !== 'BTC' ||
        !validPrices(bar)
      )
        continue;
      seen.add(bar.startAt);
      if (interval === 60) {
        liveStart = Math.min(liveStart, bar.startAt);
        liveEnd = Math.max(liveEnd, bar.endAt);
      }
      storeBar(frame, bar.startAt, bar, bar.availableAt);
    }
    // Each Coinbase minute is identified by its endpoint.
    // Store a real same-receipt dispute even on the first observation, regardless
    // of an overlapping historical page. Use its receipt vintage, never poll time.
    const disputed = new Set();
    for (const dispute of snapshot.disputedPriceEvents ?? []) {
      if (dispute?.sourceId !== series.sourceId) continue;
      const { eventAt, receivedAt, availableAt } = dispute;
      if (
        !positiveTime(eventAt) ||
        eventAt % minute ||
        !positiveTime(receivedAt) ||
        !positiveTime(availableAt) ||
        eventAt > receivedAt ||
        receivedAt > availableAt ||
        availableAt > snapshot.decisionAt
      )
        continue;
      const startAt = Math.floor((eventAt - 1) / width) * width;
      if (startAt >= floor && startAt + width <= receivedAt) {
        disputed.add(startAt);
        storeBar(frame, startAt, missing, availableAt, receivedAt);
      }
    }
    // Ambient missing coverage cannot withdraw an independently verified
    // historical minute. A previously published live bucket disappearing from
    // the same observer inside its horizon can establish a new missing vintage.
    const liveFloor = snapshot.decisionAt - snapshot.lookbackMs;
    for (const startAt of series.liveBars.get(interval) ?? []) {
      if (startAt < Math.max(liveFloor, floor) || disputed.has(startAt) || seen.has(startAt))
        continue;
      if (startAt < liveStart || startAt + width > liveEnd) {
        seen.add(startAt);
      } else if (frame.get(startAt)?.open != null) {
        storeBar(frame, startAt, missing, snapshot.decisionAt);
      }
    }
    series.liveBars.set(interval, seen);
  }
};

const getAggregate = (minutes, startAt, width) => {
  let result = null;
  let withdrawal = null;
  let complete = true;
  for (let time = startAt; time < startAt + width; time += minute) {
    const row = minutes.get(time);
    if (!row || row.open === null) {
      complete = false;
      // An older missing minute or an uncovered bucket cannot hide a more recent
      // explicit withdrawal elsewhere in this directly observed parent bucket.
      if (row && (!withdrawal || row.vintage > withdrawal.vintage)) withdrawal = row;
      continue;
    }
    if (!complete) continue;
    if (!result) result = { ...row };
    else {
      result.high = Math.max(result.high, row.high);
      result.low = Math.min(result.low, row.low);
      result.close = row.close;
      result.volume += row.volume;
      result.availableAt = Math.max(result.availableAt, row.availableAt);
      result.vintage = Math.max(result.vintage, row.vintage);
    }
  }
  return withdrawal ?? (complete ? result : null);
};

const getFrame = (series, interval, floor = firstBucket(series.cutoff, interval)) => {
  const width = interval * 1000;
  if (interval < 60) return [];
  const count = interval / 60;
  const frame = series.frames.get(interval);
  const result = [];
  const end = Math.floor(series.cutoff / width) * width;
  for (let start = floor; start < end; start += width) {
    const direct = frame.get(start);
    const aggregate = interval > 60 ? getAggregate(series.frames.get(60), start, width) : null;
    let row = direct ?? aggregate;
    if (direct && aggregate) {
      if (sameValues(direct, aggregate))
        row = aggregate.availableAt < direct.availableAt ? aggregate : direct;
      else if (aggregate.vintage === direct.vintage) row = null;
      else if (aggregate.vintage > direct.vintage) row = aggregate;
    }
    if (!row || row.open === null) continue;
    result.push({
      ...sources[series.sourceId],
      sourceId: series.sourceId,
      recordingId: null,
      connectionId: null,
      intervalSeconds: interval,
      startAt: start,
      endAt: start + width,
      firstEventAt: start + minute,
      lastEventAt: start + width,
      availableAt: row.availableAt,
      revisionCutoff: series.cutoff,
      boundary: '[start,end)',
      state: 'complete',
      reason: null,
      sampleCount: count,
      expectedSampleCount: count,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: row.volume,
      volumeUnit: 'BTC',
    });
  }
  return result;
};

// An independent view of the original receipts. A wider initialization window
// must not extend the chart's pattern scan, V2 snapshot or saved checkpoints.
export const getIndicatorSnapshot = (snapshot, feeds, historyMinutes, previous = null) => {
  if (
    !Number.isSafeInteger(historyMinutes) ||
    historyMinutes < 360 ||
    historyMinutes > structureHistoryLookbackMs / minute
  )
    throw new RangeError('Choose 360–780 completed indicator minutes.');
  const sourceId = 'coinbase-btc-usd';
  const { decisionAt, provenance } = snapshot;
  const floor = (Math.floor(decisionAt / minute) - historyMinutes) * minute;
  const series = newSeries(sourceId, provenance, decisionAt);
  const history = feeds?.structureHistory?.[sourceId];
  const native = {
    sourceId,
    minutes: feeds?.candles,
    receivedAt: feeds?.candlesReceivedAt ?? feeds?.candlesAvailableAt,
    availableAt: feeds?.candlesAvailableAt,
  };
  // Missing or withdrawn children cannot be bridged by a direct parent bar.
  // Build every longer interval from the same admitted native minutes.
  const empty = Object.fromEntries(marketIntervals.map((seconds) => [seconds, []]));
  if (previous && previous.provenance === provenance && previous.decisionAt < decisionAt) {
    readSnapshot(series, { ...previous, bars: { ...empty, 60: previous.bars[60] } });
    // A partial refresh does not withdraw ambient structural history.
    // Explicit coverage gaps and newer vintages are merged below.
    series.liveBars.clear();
  }
  for (const batch of [history, native]) {
    if (!Array.isArray(batch?.minutes)) continue;
    const conflicts = new Set(batch.conflicts ?? []);
    const minutes = batch.minutes
      .filter((bar) => bar?.time >= floor && bar.time + minute <= decisionAt)
      .map((bar) =>
        bar &&
        (bar.isComplete === false ||
          bar.isPartial ||
          bar.isForming ||
          (bar.state != null && bar.state !== 'complete') ||
          (bar.intervalSeconds != null && bar.intervalSeconds !== 60) ||
          conflicts.has(bar.time))
          ? { ...bar, ...missing }
          : bar,
      );
    readBatch(series, { ...batch, minutes }, decisionAt);
  }
  // The projected snapshot retains local availability but loses the
  // source's earlier receipt. It cannot re-admit a partial row from the
  // very batch that produced it, or overwrite a newer withdrawal.
  const priorMinutes = snapshot.bars[60].filter((bar) => {
    const original = series.frames.get(60).get(bar.startAt);
    return !original || (bar.availableAt < original.availableAt && sameValues(original, bar));
  });
  readSnapshot(series, { ...snapshot, bars: { ...empty, 60: priorMinutes } });
  const bars = { ...empty };
  for (const seconds of [60, 180, 300, 900, 3600]) {
    const width = seconds * 1000;
    bars[seconds] = getFrame(series, seconds, Math.ceil(floor / width) * width);
  }
  return {
    schemaVersion: snapshot.schemaVersion,
    provenance,
    decisionAt,
    lookbackMs: decisionAt - floor,
    bars,
  };
};

// A checkpoint contains bounded, source-specific bar vintages. It never holds
// contract data, probabilities, credentials, or the scoring tracker's input state.
const invalidCheckpoint = () => {
  throw new TypeError('Invalid structure price history checkpoint.');
};

const getSnapshot = (series) => ({
  schemaVersion: 'market-snapshot-v1',
  provenance: series.provenance,
  decisionAt: series.cutoff,
  lookbackMs: structureHistoryLookbackMs,
  historyBudgets: structureHistoryBudgets,
  bars: Object.fromEntries(
    marketIntervals.map((interval) => [interval, getFrame(series, interval)]),
  ),
});

export const createStructureHistory = (checkpoint = null) => {
  const histories = new Map();
  const restore = (checkpoint) => {
    if (
      checkpoint?.version !== version ||
      !Array.isArray(checkpoint.series) ||
      checkpoint.seriesCount !== checkpoint.series.length ||
      checkpoint.series.length > 4
    )
      invalidCheckpoint();
    const incoming = new Map();
    for (const saved of checkpoint.series) {
      if (
        !saved ||
        !Object.hasOwn(sources, saved.sourceId) ||
        !matchesObservedPriceSeries(saved, saved.sourceId, 'native-minutes', saved.provenance) ||
        !isProvenance(saved.provenance) ||
        !positiveTime(saved.cutoff) ||
        !Number.isSafeInteger(saved.barCount) ||
        saved.barCount < 0 ||
        !Array.isArray(saved.frames) ||
        saved.frames.length !== marketIntervals.length
      )
        invalidCheckpoint();
      const series = newSeries(saved.sourceId, saved.provenance, saved.cutoff);
      const key = series.provenance + ':' + series.sourceId;
      if (incoming.has(key)) invalidCheckpoint();
      let restored = 0;
      marketIntervals.forEach((interval, i) => {
        const rows = saved.frames[i];
        const floor = firstBucket(saved.cutoff, interval, true);
        if (
          !Array.isArray(rows) ||
          (saved.sourceId === 'coinbase-btc-usd' && interval < 60 && rows.length) ||
          rows.length >
            (interval === 60
              ? structureHistoryLookbackMs / minute
              : structureHistoryBudgets[interval])
        )
          invalidCheckpoint();
        const frame = series.frames.get(interval);
        for (const row of rows) {
          if (!Array.isArray(row) || row.length !== 8) invalidCheckpoint();
          const [startAt, availableAt, vintage, open, high, low, close, volume] = row;
          const values = { open, high, low, close, volume };
          if (
            !positiveTime(startAt) ||
            frame.has(startAt) ||
            startAt % (interval * 1000) ||
            startAt < floor ||
            !positiveTime(availableAt) ||
            !positiveTime(vintage) ||
            availableAt < startAt + interval * 1000 ||
            vintage < startAt + interval * 1000 ||
            availableAt > saved.cutoff ||
            vintage > saved.cutoff ||
            (!sameValues(values, missing) && !validPrices(values))
          )
            invalidCheckpoint();
          storeBar(frame, startAt, values, availableAt, vintage);
          restored += 1;
        }
      });
      if (restored !== saved.barCount) invalidCheckpoint();
      incoming.set(key, series);
    }
    for (const [key, saved] of incoming) {
      const live = histories.get(key);
      if (!live) {
        histories.set(key, saved);
        continue;
      }
      // Storage can finish after live or HTTP history arrives. A saved row
      // competes using its recorded receipt vintage, even when loading it late.
      for (const [interval, frame] of saved.frames) {
        for (const row of frame.values())
          storeBar(live.frames.get(interval), row.startAt, row, row.availableAt, row.vintage);
      }
    }
  };
  if (checkpoint !== null) restore(checkpoint);
  const observe = (snapshot, selection, batches) => {
    const sourceId = selection?.sourceId;
    if (
      !snapshot ||
      !Object.hasOwn(sources, sourceId) ||
      !matchesObservedPriceSeries(selection, sourceId, 'native-minutes', snapshot.provenance) ||
      !matchesObservedPriceSeries(snapshot, sourceId, 'native-minutes', snapshot.provenance) ||
      !isProvenance(snapshot.provenance) ||
      selection.construction !== sources[sourceId].construction ||
      !positiveTime(snapshot.decisionAt)
    )
      return snapshot;
    const key = snapshot.provenance + ':' + sourceId;
    let series = histories.get(key);
    if (!series || snapshot.decisionAt < series.cutoff) {
      series = newSeries(sourceId, snapshot.provenance, snapshot.decisionAt);
      histories.set(key, series);
    }
    series.cutoff = snapshot.decisionAt;
    readBatch(series, batches?.[sourceId], series.cutoff);
    readSnapshot(series, snapshot);
    return getSnapshot(series);
  };
  observe.currentSnapshot = (sourceId, provenance) => {
    const series = histories.get(provenance + ':' + sourceId);
    return series ? getSnapshot(series) : null;
  };
  observe.restore = restore;
  observe.checkpoint = () => ({
    version,
    seriesCount: histories.size,
    series: [...histories.values()].map(({ sourceId, provenance, cutoff, frames }) => ({
      sourceId,
      provenance,
      cutoff,
      barCount: [...frames.values()].reduce((count, frame) => count + frame.size, 0),
      frames: marketIntervals.map((interval) =>
        [...frames.get(interval).values()].map((bar) => [
          bar.startAt,
          bar.availableAt,
          bar.vintage,
          bar.open,
          bar.high,
          bar.low,
          bar.close,
          bar.volume,
        ]),
      ),
    })),
  });
  return observe;
};
