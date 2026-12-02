// @ts-check
import { prepareStructureFrames } from './marketStructure.utils.js';
import { detectBoundaryPatterns } from './patternDetectors/boundaryPatterns.utils.js';
import { detectCandlePatterns } from './patternDetectors/candlePatterns.utils.js';
import { detectReversalPatterns } from './patternDetectors/reversalPatterns.utils.js';
import { readPatternCheckpoint, writePatternCheckpoint } from './patternCheckpoint.utils.js';
import {
  advancePattern,
  describeFailedContinuation,
  getProjectedLevels,
  isClosedPattern,
  openPattern,
} from './patternLifecycle.utils.js';

const version = 'chart-patterns-v1';
const persistentVersion = 'chart-patterns-v2';
const closedRecordsPerFrame = 32;
const detectors = [detectBoundaryPatterns, detectReversalPatterns, detectCandlePatterns];
export const freezeEvidence = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeEvidence(child);
  }
  return value;
};

const hasRevision = (previous, bars, frame, persistent) => {
  if (!previous?.bars.length || !bars.length) return false;
  const firstAt = previous.bars[0].startAt;
  if (
    frame.endAt < previous.bars.at(-1).endAt ||
    (!persistent && frame.startAt < firstAt) ||
    (frame.startAt > firstAt &&
      frame.startAt < previous.bars.at(-1).endAt &&
      frame.historyBoundary !== 'lookback_start')
  )
    return true;
  const width = bars[0].intervalSeconds * 1000;
  return bars.some((bar) => {
    const old = previous.bars[(bar.startAt - firstAt) / width];
    return (
      old &&
      (bar.barAvailableAt !== old.barAvailableAt ||
        bar.open !== old.open ||
        bar.high !== old.high ||
        bar.low !== old.low ||
        bar.close !== old.close)
    );
  });
};

const sharesGeometry = (left, right) =>
  left.parentId === right.id ||
  right.parentId === left.id ||
  left.pivotIds.some((id) => right.pivotIds.includes(id)) ||
  (left.anchorAt < right.geometryEndAt &&
    right.anchorAt < left.geometryEndAt &&
    left.levels.lower <= right.levels.upper &&
    right.levels.lower <= left.levels.upper);

// Membership describes dependence at this decision. A bridging formation may join two groups.
export const groupPatternOverlaps = (formations) => {
  const groups = [];
  for (const pattern of formations) {
    const joined = [pattern];
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      if (groups[i].some((other) => sharesGeometry(other, pattern)))
        joined.push(...groups.splice(i, 1)[0]);
    }
    groups.push(joined);
  }
  return groups.map((members) => {
    const formationIds = members.map(({ id }) => id).sort();
    const biases = new Set(members.map(({ bias }) => bias));
    return {
      id: formationIds[0],
      formationIds,
      opposingBiases: biases.has('bullish') && biases.has('bearish'),
    };
  });
};

const getAnchors = (seed, frame, bars) => {
  const anchors = (frame.swings?.pivots ?? [])
    .filter(
      (pivot) =>
        ['provisional', 'confirmed'].includes(pivot.status) && seed.pivotIds.includes(pivot.id),
    )
    .map((pivot) => ({
      id: pivot.id,
      kind: pivot.kind,
      status: pivot.status,
      time: pivot.pivotAt,
      price: pivot.price,
      availableAt: pivot.confirmedAt ?? pivot.firstObservableAt,
    }));
  if (seed.category === 'candlestick' || !anchors.length) {
    for (const bar of bars) {
      if (bar.startAt < seed.anchorAt) continue;
      anchors.push({
        id: 'bar:' + bar.startAt,
        kind: 'bar',
        status: 'closed',
        time: bar.startAt,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        availableAt: bar.barAvailableAt,
      });
    }
  }
  if (
    [
      'bull-flag',
      'bear-flag',
      'bullish-pennant',
      'bearish-pennant',
      'rectangle-continuation',
    ].includes(seed.type)
  ) {
    // The boundary detector measures the pole between two closes four bars apart.
    const tip = bars.findIndex((bar) => bar.startAt === seed.anchorAt);
    if (tip >= 4) {
      for (const [role, bar] of [
        ['pole-start', bars[tip - 4]],
        ['pole-end', bars[tip]],
      ]) {
        anchors.push({
          id: 'bar:' + bar.startAt,
          kind: 'bar',
          role,
          status: 'closed',
          time: bar.startAt,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          availableAt: bar.barAvailableAt,
        });
      }
    }
  }
  return anchors;
};

// A boundary detector drops an early swing when its left context rolls out.
// Match both price rails and shared defining pivots; coincident names and nearby
// prices alone are insufficient to merge two distinct or opposing formations.
const continuesBoundary = (record, seed, frame, prepended) => {
  if (
    record.type !== seed.type ||
    record.bias !== seed.bias ||
    record.category === 'candlestick' ||
    record.parentId ||
    record.state === 'confirmed' ||
    seed.anchorAt === record.anchorAt ||
    seed.anchorAt > record.geometryEndAt ||
    (!(prepended && seed.anchorAt < record.anchorAt) &&
      record.anchorAt >= frame.startAt + 2 * frame.intervalSeconds * 1000)
  )
    return false;
  const shared = record.anchors.filter((anchor) => seed.pivotIds.includes(anchor.id));
  if (!['high', 'low'].every((kind) => shared.some((anchor) => anchor.kind === kind))) return false;
  const rails = getProjectedLevels(record, frame.endAt);
  if (!rails) return false;
  const tolerance =
    0.12 * Math.min(rails.upper - rails.lower, seed.levels.upper - seed.levels.lower);
  return (
    Math.abs(seed.levels.lower - rails.lower) <= tolerance &&
    Math.abs(seed.levels.upper - rails.upper) <= tolerance
  );
};

/** Internal session shared by the pattern and confirmation entry points. */
export const createPatternSession = ({
  persistent = false,
  retainAnchors = false,
  checkpoint = null,
} = {}) => {
  const restored = readPatternCheckpoint(checkpoint, persistent);
  let priorFrames = restored.frames;
  let records = restored.records;
  let lastCutoff = restored.cutoff;
  let sessionIdentity = restored.identity;
  const schemaVersion = persistent ? persistentVersion : version;
  /** @param {import('./marketStructure.utils.js').StructureSnapshot} snapshot
   * @param {ReturnType<typeof prepareStructureFrames>} prepared */
  const observe = (snapshot, { series, frames }) => {
    const { decisionAt, provenance, lookbackMs } = snapshot;
    const identity = JSON.stringify([provenance, lookbackMs, series]);
    if (lastCutoff !== null && (decisionAt <= lastCutoff || sessionIdentity !== identity))
      throw new RangeError(
        'Observe strictly increasing cutoffs with the same provenance, series and lookback.',
      );
    const nextFrames = new Map();
    const nextRecords = new Map(records);
    const formations = [];
    const timeframes = [];
    for (const { frame, bars } of frames) {
      const { intervalSeconds } = frame;
      const bar = bars.at(-1);
      const previous = priorFrames.get(intervalSeconds);
      const prepended =
        persistent && bar && previous?.bars.length && frame.startAt < previous.bars[0].startAt;
      const revised = hasRevision(previous, bars, frame, persistent);
      const vintage =
        revised || (bar && previous?.everObserved && !previous.bars.length)
          ? decisionAt
          : (previous?.vintage ?? null);
      const previousEndAt = previous?.bars.at(-1)?.endAt ?? null;
      const continuous =
        bar &&
        previousEndAt !== null &&
        frame.startAt <= previousEndAt &&
        frame.endAt >= previousEndAt &&
        (frame.startAt <= previous.bars[0].startAt || frame.historyBoundary === 'lookback_start');
      const seeds = new Map();
      const aliases = new Map();
      const getId = (seed, parentId = null) =>
        JSON.stringify([
          schemaVersion,
          provenance,
          series.sourceId,
          series.instrument,
          series.currency,
          series.construction,
          series.recordingId,
          series.connectionId,
          intervalSeconds,
          seed.type,
          seed.bias,
          seed.anchorAt,
          // A corrected candle at the same structural anchor is the same occurrence.
          // The persistent record dates changes in its version and transition history.
          persistent ? null : vintage,
          parentId,
        ]);
      if (bar) {
        for (const detect of detectors) {
          for (const seed of detect({ frame, bars })) {
            if (!persistent) {
              seeds.set(
                getId(seed),
                retainAnchors ? { ...seed, anchors: getAnchors(seed, frame, bars) } : seed,
              );
              continue;
            }
            const detectedId = getId(seed);
            const alias = continuous && previous.aliases?.get(detectedId);
            const match =
              (alias && records.get(alias)) ||
              (!revised &&
                continuous &&
                !records.has(detectedId) &&
                previous.active.find(
                  (record) =>
                    !seeds.has(record.id) && continuesBoundary(record, seed, frame, prepended),
                ));
            const id = match ? match.id : detectedId;
            if (match) aliases.set(detectedId, id);
            seeds.set(id, {
              ...seed,
              anchorAt: match ? match.anchorAt : seed.anchorAt,
              anchors: getAnchors(seed, frame, bars),
            });
          }
        }
      }
      const active = [];
      const save = (record) => {
        if (persistent) {
          const prior = records.get(record.id);
          record = {
            ...record,
            version: prior ? prior.version + Number(record !== prior) : 1,
            original: prior?.original ?? {
              anchorAt: record.anchorAt,
              anchors: record.anchors,
              levels: record.levels,
              levelSlopes: record.levelSlopes,
              objectives: record.objectives,
              geometry: record.geometry,
              geometryEndAt: record.geometryEndAt,
            },
          };
        }
        const endAt =
          record.transitions.at(-1).decisionAt === decisionAt && isClosedPattern(record)
            ? record.transitions.at(-1).barEndAt
            : frame.endAt;
        record = {
          ...record,
          ageBars: endAt === null ? null : (endAt - record.anchorAt) / (intervalSeconds * 1000),
          sourceQuality: {
            status: frame.status,
            reason: frame.reason,
            contiguousBars: frame.consecutiveBars,
            historyBoundary: frame.historyBoundary,
            awaitingPublication: frame.awaitingPublication,
            latestBarEndAt: frame.endAt,
            availableAt: frame.availableAt,
          },
        };
        freezeEvidence(record);
        nextRecords.set(record.id, record);
        formations.push(record);
        if (!isClosedPattern(record)) active.push(record);
      };
      for (const pattern of previous?.active ?? []) {
        const next = advancePattern(pattern, seeds.get(pattern.id), {
          bars,
          frame,
          decisionAt,
          previousEndAt,
          previousBar: previous.bars.at(-1),
          revised,
          prepended,
          continuous,
          persistent,
        });
        save(next);
        if (next.category === 'continuation' && next.state === 'failed') {
          const reversal = describeFailedContinuation(next);
          if (persistent || retainAnchors) Object.assign(reversal, { anchors: next.anchors });
          const failure = next.transitions.at(-1);
          const failureBar = bars.find((item) => item.endAt === failure.barEndAt);
          const missed =
            failureBar !== bar ||
            failure.close < failure.levels.lower ||
            failure.close > failure.levels.upper;
          save(
            openPattern(
              reversal,
              getId(reversal, next.id),
              next.id,
              frame,
              failureBar,
              decisionAt,
              missed ? 'reversal_window_observed_late' : 'geometry_detected',
            ),
          );
        }
      }
      for (const [id, seed] of seeds) {
        if (!nextRecords.has(id)) save(openPattern(seed, id, null, frame, bar, decisionAt));
      }
      if (persistent) {
        const closed = [...nextRecords.values()]
          .filter(
            (record) =>
              record.intervalSeconds === intervalSeconds &&
              isClosedPattern(record) &&
              !seeds.has(record.id),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt || b.firstDetectedAt - a.firstDetectedAt);
        for (const record of closed.slice(closedRecordsPerFrame)) nextRecords.delete(record.id);
      }
      nextFrames.set(intervalSeconds, {
        bars,
        active,
        aliases,
        vintage,
        everObserved: Boolean(bar || previous?.everObserved),
      });
      timeframes.push({
        intervalSeconds,
        status: frame.status,
        reason: frame.reason,
        historyBoundary: frame.historyBoundary,
        startAt: frame.startAt,
        endAt: frame.endAt,
        availableAt: frame.availableAt,
        consecutiveBars: frame.consecutiveBars,
        awaitingPublication: frame.awaitingPublication,
        revised,
      });
    }
    const result = freezeEvidence({
      schemaVersion,
      structureVersion: 'market-structure-v1',
      decisionAt,
      provenance,
      lookbackMs,
      series,
      timeframes,
      formations,
      overlapGroups: groupPatternOverlaps(formations),
    });
    // Commit only after every timeframe succeeds. Prior decisions remain immutable.
    records = nextRecords;
    priorFrames = nextFrames;
    lastCutoff = decisionAt;
    sessionIdentity = identity;
    return result;
  };
  return {
    observe,
    records: () => [...records.values()],
    checkpoint: () =>
      persistent && lastCutoff !== null
        ? freezeEvidence(writePatternCheckpoint(lastCutoff, sessionIdentity, priorFrames, records))
        : null,
  };
};

/** Observe the active formations and those closed at each cutoff. records() also
 * retains previously closed formations from this bounded chronological session.
 * @param {import('./marketStructure.utils.js').StructureSeries} [selection]
 * @param {Parameters<typeof createPatternSession>[0]} [options] */
export const createChartPatternTracker = (selection, options) => {
  const selectedSeries = selection && { ...selection };
  const session = createPatternSession(options);
  return {
    observe: (snapshot) =>
      session.observe(snapshot, prepareStructureFrames(snapshot, selectedSeries)),
    records: session.records,
    checkpoint: session.checkpoint,
  };
};
