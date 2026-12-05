// @ts-check
import { marketIntervals } from '../../../../MarketData/features/MarketSnapshots/utils/marketBars.utils.js';
import {
  isMarketTime,
  marketSources,
  matchesMarketIdentity,
} from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';
import { analyzeStructureSwings } from './structureSwings.utils.js';
import { analyzeStructureZones } from './structureZones.utils.js';
import { classifyStructureRegime, compareStructureTimeframes } from './structureRegimes.utils.js';

const spotSeries = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
// At a UTC boundary the final observation may still be in transit. Use at most one
// preceding closed bucket during this grace period, and expose exactly which one.
const publicationGraceMs = 5000;

/** @typedef {{sourceId: string, construction: string, recordingId?: string|null, connectionId?: number|null}} StructureSeries */
/** @typedef {{sourceId: string, instrument: string, currency: string, construction: string,
 * recordingId: string|null, connectionId: number|null, intervalSeconds: number, startAt: number,
 * endAt: number, revisionCutoff: number, boundary: string, state: string, reason: string|null,
 * sampleCount: number, expectedSampleCount: number|null, firstEventAt: number|null,
 * lastEventAt: number|null, availableAt: number|null, open: number|null, high: number|null,
 * low: number|null, close: number|null, volume?: number|null, volumeUnit?: string|null}} SnapshotBar */
/** @typedef {{schemaVersion: string, decisionAt: number, lookbackMs: number, provenance: string,
 * bars: Record<number, SnapshotBar[]>, historyBudgets?: Record<number, number>}} StructureSnapshot */
/** @param {StructureSeries} selection */
export const getStructureSeries = (selection) => {
  const { sourceId, construction, recordingId = null, connectionId = null } = selection;
  const isTape = construction === 'executions';
  const supported =
    sourceId === 'coinbase-btc-usd' &&
    (construction === 'native-minutes' || construction === 'trade-history' || isTape);
  const validStream = isTape
    ? typeof recordingId === 'string' &&
      recordingId.length > 0 &&
      Number.isSafeInteger(connectionId) &&
      connectionId >= 0
    : recordingId === null && connectionId === null;
  if (!supported || !validStream || !matchesMarketIdentity(selection, sourceId))
    throw new TypeError('Select a supported Phase 1 market bar series and stream.');
  const { instrument, currency } = marketSources[sourceId];
  return { sourceId, construction, instrument, currency, recordingId, connectionId };
};

const matchesSeries = (bar, series) =>
  bar?.sourceId === series.sourceId &&
  matchesMarketIdentity(bar, series.sourceId) &&
  bar.construction === series.construction &&
  bar.recordingId === series.recordingId &&
  bar.connectionId === series.connectionId;

/** @param {SnapshotBar|null|undefined} bar
 * @param {ReturnType<typeof getStructureSeries>} series
 * @param {number} intervalSeconds
 * @param {number} decisionAt */
const getBarReason = (bar, series, intervalSeconds, decisionAt) => {
  if (bar === undefined) return 'missing_bar';
  if (bar === null) return 'duplicate_bar';
  const isTape = series.construction === 'executions' || series.construction === 'trade-history';
  const expected = isTape ? null : intervalSeconds / 60;
  if (
    bar.instrument !== series.instrument ||
    bar.currency !== series.currency ||
    bar.intervalSeconds !== intervalSeconds ||
    bar.endAt !== bar.startAt + intervalSeconds * 1000 ||
    bar.revisionCutoff !== decisionAt ||
    bar.boundary !== '[start,end)'
  )
    return 'invalid_bar_metadata';
  if (bar.state !== 'complete') return bar.state === 'partial' ? 'partial_bar' : 'unclosed_bar';
  if (bar.reason === 'measured_zero_trades' && isTape) return 'measured_zero_trades';
  if (
    bar.reason !== null ||
    bar.expectedSampleCount !== expected ||
    !Number.isSafeInteger(bar.sampleCount) ||
    bar.sampleCount <= 0 ||
    (!isTape && bar.sampleCount !== expected)
  )
    return 'unverified_coverage';
  if (
    !isMarketTime(bar.availableAt) ||
    bar.availableAt > decisionAt ||
    !isMarketTime(bar.firstEventAt) ||
    !isMarketTime(bar.lastEventAt) ||
    bar.firstEventAt < bar.startAt ||
    bar.lastEventAt < bar.firstEventAt ||
    bar.lastEventAt > bar.endAt ||
    bar.availableAt < bar.lastEventAt
  )
    return 'invalid_bar_clock';
  const firstExpectedAt = bar.startAt + 60_000;
  if (
    isTape
      ? bar.lastEventAt >= bar.endAt
      : bar.firstEventAt !== firstExpectedAt || bar.lastEventAt !== bar.endAt
  )
    return 'invalid_bar_clock';
  if (
    ![bar.open, bar.high, bar.low, bar.close].every(
      (price) => Number.isFinite(price) && price > 0,
    ) ||
    bar.low > Math.min(bar.open, bar.close) ||
    bar.high < Math.max(bar.open, bar.close)
  )
    return 'invalid_ohlc';
  return null;
};

/** @typedef {(intervalSeconds: number, history: any[], pivots: any[]) => ReturnType<typeof analyzeStructureZones>} ReadLevels */
const analyzeFrameLevels = (_intervalSeconds, bars, pivots) => analyzeStructureZones(bars, pivots);

/** @param {StructureSnapshot} snapshot
 * @param {ReturnType<typeof getStructureSeries>} series
 * @param {number} intervalSeconds
 * @param {ReadLevels|null} readLevels */
const analyzeTimeframe = (snapshot, series, intervalSeconds, readLevels) => {
  const { decisionAt, provenance, lookbackMs } = snapshot;
  const width = intervalSeconds * 1000;
  const expectedEndAt = Math.floor(decisionAt / width) * width;
  const budget = snapshot.historyBudgets?.[intervalSeconds];
  const earliestStartAt =
    Number.isSafeInteger(budget) && budget > 0
      ? Math.max(decisionAt - lookbackMs, expectedEndAt - budget * width)
      : decisionAt - lookbackMs;
  const slots = new Map();
  for (const bar of snapshot.bars[intervalSeconds]) {
    if (
      !matchesSeries(bar, series) ||
      !Number.isSafeInteger(bar.startAt) ||
      bar.startAt % width ||
      bar.startAt < earliestStartAt ||
      bar.startAt >= expectedEndAt
    )
      continue;
    slots.set(bar.startAt, slots.has(bar.startAt) ? null : bar);
  }
  const reasonAt = (endAt) =>
    getBarReason(slots.get(endAt - width), series, intervalSeconds, decisionAt);
  let endAt = expectedEndAt;
  let reason = reasonAt(endAt);
  const awaitingPublication =
    ['missing_bar', 'partial_bar'].includes(reason) &&
    decisionAt - endAt < Math.min(publicationGraceMs, width) &&
    reasonAt(endAt - width) === null;
  if (awaitingPublication) {
    endAt -= width;
    reason = null;
  }
  const bars = [];
  let startAt = endAt;
  while (reason === null) {
    startAt -= width;
    bars.push(slots.get(startAt));
    reason = reasonAt(startAt);
  }
  bars.reverse();
  let maxAvailableAt = null;
  // A late receipt or amendment starts a new vintage. Chronological state that uses
  // its prefix cannot be issued before the last dependency became observable.
  const history = bars.map((bar) => {
    maxAvailableAt = Math.max(maxAvailableAt ?? 0, bar.endAt, bar.availableAt);
    return {
      ...series,
      provenance,
      intervalSeconds,
      startAt: bar.startAt,
      endAt: bar.endAt,
      barAvailableAt: Math.max(bar.endAt, bar.availableAt),
      availableAt: maxAvailableAt,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume:
        bar.volumeUnit === 'BTC' && Number.isFinite(bar.volume) && bar.volume >= 0
          ? bar.volume
          : null,
      volumeUnit: 'BTC',
    };
  });
  const swings = history.length ? analyzeStructureSwings(history) : null;
  const levels = swings && readLevels ? readLevels(intervalSeconds, history, swings.pivots) : null;
  const lastPriceEventAt = bars.at(-1)?.lastEventAt ?? null;
  const hasTapeProof = bars.length > 0 && series.construction === 'executions';
  const frame = {
    ...series,
    intervalSeconds,
    expectedEndAt,
    endAt: bars.at(-1)?.endAt ?? null,
    startAt: bars[0]?.startAt ?? null,
    lastPriceEventAt,
    maxInputEventAt: hasTapeProof ? null : lastPriceEventAt,
    inputEventTimeReason: hasTapeProof ? 'heartbeat_proof_event_time_unreported' : null,
    availableAt: maxAvailableAt,
    consecutiveBars: bars.length,
    status: bars.length ? 'observed' : 'unavailable',
    reason: bars.length
      ? null
      : series.construction === 'native-minutes' && intervalSeconds < 60
        ? 'below_native_resolution'
        : reason,
    historyBoundary: bars.length
      ? startAt - width < earliestStartAt
        ? 'lookback_start'
        : reason
      : null,
    awaitingPublication,
    swings,
    levels,
    regime: levels ? classifyStructureRegime(history, swings, levels) : null,
  };
  return { frame, bars: history };
};

/** Supply the same vetted contiguous bars and Phase 2 facts to both analyses.
 * @param {StructureSnapshot} snapshot
 * @param {StructureSeries} [selection]
 * @param {ReadLevels|null} [readLevels] The persistent observer supplies levels after preparing bars.
 */
export const prepareStructureFrames = (
  snapshot,
  selection = spotSeries,
  readLevels = analyzeFrameLevels,
) => {
  const series = getStructureSeries(selection);
  if (
    snapshot?.schemaVersion !== 'market-snapshot-v1' ||
    !matchesMarketIdentity(snapshot, selection.sourceId) ||
    !isMarketTime(snapshot.decisionAt) ||
    !isMarketTime(snapshot.lookbackMs) ||
    !['original-recording', 'synthetic-fixture'].includes(snapshot.provenance) ||
    !marketIntervals.every((interval) => Array.isArray(snapshot.bars?.[interval]))
  ) {
    throw new TypeError(
      'Provide a versioned market snapshot with a cutoff, lookback and interval arrays.',
    );
  }
  return {
    series,
    frames: marketIntervals.map((interval) =>
      analyzeTimeframe(snapshot, series, interval, readLevels),
    ),
  };
};

/** Describe one series of a receipt-vintage market-snapshot-v1. All eight UTC
 * intervals share its cutoff. Select an execution stream explicitly for tape bars.
 * @param {StructureSnapshot} snapshot
 * @param {StructureSeries} [selection]
 */
export const analyzeMarketStructure = (snapshot, selection = spotSeries) => {
  const { series, frames } = prepareStructureFrames(snapshot, selection);
  const timeframes = frames.map(({ frame }) => frame);
  return {
    schemaVersion: 'market-structure-v1',
    decisionAt: snapshot.decisionAt,
    lookbackMs: snapshot.lookbackMs,
    provenance: snapshot.provenance,
    series,
    timeframes,
    context: compareStructureTimeframes(timeframes),
  };
};
