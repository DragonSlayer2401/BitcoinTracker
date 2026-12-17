import {
  createPatternSession,
  freezeEvidence,
  groupPatternOverlaps,
} from './chartPatterns.utils.js';
import { isClosedPattern } from './patternLifecycle.utils.js';
import { getStructureSeries, prepareStructureFrames } from './marketStructure.utils.js';
import {
  isMarketTime,
  matchesMarketIdentity,
  isCoinbaseMinuteSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { createStructureHistory, structureHistoryLookbackMs } from './structureHistory.utils.js';
import { compareStructureTimeframes } from './structureRegimes.utils.js';
import { createStructureZoneSession } from './structureZoneSession.utils.js';

const checkpointVersion = 'technical-structure-checkpoint-v1';
const priceFields = ['startAt', 'endAt', 'availableAt', 'open', 'high', 'low', 'close', 'volume'];
const sameBars = (before, after) =>
  before.length === after.length &&
  before.every((bar, i) => priceFields.every((field) => bar[field] === after[i][field]));

// Reassess on a new closed bucket, revision, gap, publication grace boundary or expiry.
// Price ticks between structural observations can still update the independent forecast.
export const sameStructureInput = (before, after, expiresAt) => {
  if (!before || after.decisionAt >= expiresAt) return false;
  return Object.entries(after.bars).every(([interval, bars]) => {
    if (!sameBars(before.bars[interval], bars)) return false;
    if (!bars.length) return true;
    const width = Number(interval) * 1000;
    const grace = Math.min(width, 5000);
    const endAt = Math.floor(after.decisionAt / width) * width;
    return (
      Math.floor(before.decisionAt / width) * width === endAt &&
      (bars.at(-1).endAt === endAt ||
        before.decisionAt % width < grace === after.decisionAt % width < grace)
    );
  });
};

const streamKey = (sourceId, provenance) => JSON.stringify([sourceId, provenance]);
const createStream = (saved, rebuildLevels = false) => ({
  history: createStructureHistory(saved?.history),
  zones: createStructureZoneSession(rebuildLevels ? null : saved?.zones),
  patterns: createPatternSession({
    persistent: true,
    checkpoint: rebuildLevels ? null : saved?.patterns,
  }),
  lastInputAt: saved?.decisionAt ?? null,
  receivedThisSession: false,
  snapshot: null,
  evidence: null,
  expiresAt: Infinity,
});

const issueStructure = (stream, snapshot, tracked, priceInputReason) => {
  const retained = stream.patterns.records();
  const active = retained.filter((record) => !isClosedPattern(record));
  const atCutoff = retained.filter(
    (record) =>
      !isClosedPattern(record) || record.transitions.at(-1).decisionAt === snapshot.decisionAt,
  );
  const timeframes = tracked.frames.map(({ frame }) => ({
    ...frame,
    historyBudgetBars: snapshot.historyBudgets[frame.intervalSeconds],
    formations: retained.filter((record) => record.intervalSeconds === frame.intervalSeconds),
  }));
  stream.expiresAt = active.reduce(
    (nearest, record) =>
      record.expiresAt > snapshot.decisionAt ? Math.min(nearest, record.expiresAt) : nearest,
    Infinity,
  );
  stream.snapshot = snapshot;
  stream.evidence = freezeEvidence({
    schemaVersion: 'technical-structure-v1',
    decisionAt: snapshot.decisionAt,
    provenance: snapshot.provenance,
    priceInputReason,
    series: tracked.series,
    timeframes,
    context: compareStructureTimeframes(timeframes),
    overlapGroups: groupPatternOverlaps(atCutoff),
  });
};

/** Observe only the homogeneous price input already admitted by the price tracker.
 * Stored states belong to their own source and provenance across a source switch. */
export const createTechnicalStructureTracker = (savedStreams = []) => {
  if (!Array.isArray(savedStreams) || savedStreams.length > 4)
    throw new TypeError('Invalid technical structure checkpoint collection.');
  const streams = new Map();
  for (const saved of savedStreams) {
    if (
      saved?.version !== checkpointVersion ||
      !isMarketTime(saved.decisionAt) ||
      saved.sourceId !== 'coinbase-btc-usd' ||
      !['original-recording', 'synthetic-fixture'].includes(saved.provenance) ||
      saved.history?.series?.length !== 1 ||
      saved.history.series[0]?.cutoff !== saved.decisionAt ||
      saved.history.series[0]?.sourceId !== saved.sourceId ||
      saved.history.series[0]?.provenance !== saved.provenance ||
      !isMarketTime(saved.zones?.decisionAt) ||
      saved.zones.decisionAt > saved.decisionAt ||
      saved.patterns?.cutoff !== saved.zones.decisionAt ||
      saved.patterns.identity !== saved.zones.identity ||
      ![
        null,
        'missing_chart_bars',
        'stale_chart_price',
        'chart_reference_gap',
        'conflicting_chart_reference',
      ].includes(saved.priceInputReason)
    )
      throw new TypeError('Invalid technical structure checkpoint.');
    const series = getStructureSeries({
      sourceId: saved.sourceId,
      construction: 'native-minutes',
    });
    if (
      saved.zones.identity !==
      JSON.stringify([saved.provenance, structureHistoryLookbackMs, series])
    )
      throw new TypeError('Technical structure checkpoint belongs to another series.');
    const key = streamKey(saved.sourceId, saved.provenance);
    if (streams.has(key)) throw new TypeError('Duplicate technical structure checkpoint.');
    // A v1 band has no independent-reaction evidence. Rebuild it and its dependent
    // patterns from the recorded price vintages, within the last structural cutoff.
    const rebuildLevels = saved.zones.schemaVersion === 'structure-zone-session-v1';
    const stream = createStream(saved, rebuildLevels);
    const snapshot = stream.history.currentSnapshot(saved.sourceId, saved.provenance);
    // Price-only ticks may advance the history clock while reusing the last issued facts.
    const issuedAt = saved.zones.decisionAt;
    snapshot.decisionAt = issuedAt;
    for (const bars of Object.values(snapshot.bars)) {
      for (const bar of bars) {
        if (bar.availableAt > issuedAt)
          throw new TypeError('Structure checkpoint contains later prices.');
        bar.revisionCutoff = issuedAt;
      }
    }
    const prepared = prepareStructureFrames(snapshot, series, null);
    const tracked = rebuildLevels
      ? stream.zones.observe(snapshot, prepared)
      : stream.zones.describe(prepared);
    if (rebuildLevels) stream.patterns.observe(snapshot, tracked);
    issueStructure(stream, snapshot, tracked, saved.priceInputReason);
    streams.set(key, stream);
  }

  const observe = (priceInput, historyBatch) => {
    const { snapshot, series } = priceInput ?? {};
    if (!isCoinbaseMinuteSeries(series) || !matchesMarketIdentity(snapshot, series.sourceId))
      return null;
    const key = streamKey(series.sourceId, snapshot.provenance);
    const stream = streams.get(key) ?? createStream(null);
    if (stream.lastInputAt !== null && snapshot.decisionAt <= stream.lastInputAt)
      return snapshot.decisionAt === stream.lastInputAt ? stream.evidence : null;
    // A cold client may have a clock before either feed has returned. Its empty poll
    // cannot invalidate previously observed entities or replace their checkpoint.
    const emptyStartup =
      !stream.receivedThisSession &&
      !snapshot.disputedPriceEvents?.length &&
      !Object.values(snapshot.bars).some((bars) => bars.length);
    if (emptyStartup) {
      const batch = historyBatch?.[series.sourceId];
      if (
        snapshot.provenance !== 'original-recording' ||
        batch?.sourceId !== series.sourceId ||
        !batch.minutes?.length ||
        !isMarketTime(batch.receivedAt) ||
        !isMarketTime(batch.availableAt) ||
        batch.receivedAt > batch.availableAt ||
        batch.availableAt > snapshot.decisionAt
      )
        return null;
    }
    const extended = stream.history(snapshot, series, historyBatch);
    if (
      emptyStartup &&
      !stream.evidence &&
      !Object.values(extended.bars).some((bars) => bars.length)
    )
      return null;
    stream.receivedThisSession = true;
    stream.lastInputAt = snapshot.decisionAt;
    const priceInputReason = priceInput.reason ?? null;
    if (
      stream.evidence?.priceInputReason === priceInputReason &&
      sameStructureInput(stream.snapshot, extended, stream.expiresAt)
    )
      return stream.evidence;
    const prepared = prepareStructureFrames(extended, series, null);
    const tracked = stream.zones.observe(extended, prepared);
    stream.patterns.observe(extended, tracked);
    issueStructure(stream, extended, tracked, priceInputReason);
    streams.set(key, stream);
    return stream.evidence;
  };

  const checkpoint = (sourceId, provenance) => {
    const stream = streams.get(streamKey(sourceId, provenance));
    if (!stream) return null;
    return {
      version: checkpointVersion,
      sourceId,
      provenance,
      decisionAt: stream.lastInputAt,
      priceInputReason: stream.evidence.priceInputReason,
      history: stream.history.checkpoint(),
      zones: stream.zones.checkpoint(),
      patterns: stream.patterns.checkpoint(),
    };
  };
  // A restart may have a wider price history than this process's first REST
  // batch. Return only a validated source checkpoint already known at cutoff.
  observe.readSavedPriceHistory = (sourceId, provenance, cutoff) =>
    savedStreams.find(
      (saved) =>
        saved.sourceId === sourceId &&
        saved.provenance === provenance &&
        saved.decisionAt <= cutoff,
    )?.history ?? null;
  return { observe, checkpoint };
};
