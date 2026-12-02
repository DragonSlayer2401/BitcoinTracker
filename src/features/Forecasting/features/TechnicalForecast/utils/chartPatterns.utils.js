// @ts-check
import { prepareStructureFrames } from './marketStructure.utils.js';
import { detectBoundaryPatterns } from './patternDetectors/boundaryPatterns.utils.js';
import { detectCandlePatterns } from './patternDetectors/candlePatterns.utils.js';
import { detectReversalPatterns } from './patternDetectors/reversalPatterns.utils.js';
import {
  advancePattern,
  describeFailedContinuation,
  isClosedPattern,
  openPattern,
} from './patternLifecycle.utils.js';

const version = 'chart-patterns-v1';
const detectors = [detectBoundaryPatterns, detectReversalPatterns, detectCandlePatterns];
export const freezeEvidence = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeEvidence(child);
  }
  return value;
};

const hasRevision = (previous, bars, frame) => {
  if (!previous?.bars.length || !bars.length) return false;
  const firstAt = previous.bars[0].startAt;
  if (
    frame.endAt < previous.bars.at(-1).endAt ||
    frame.startAt < firstAt ||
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
const groupOverlaps = (formations) => {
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

/** Internal session shared by the pattern and confirmation entry points. */
export const createPatternSession = () => {
  let priorFrames = new Map();
  let records = new Map();
  let lastCutoff = null;
  let sessionIdentity = null;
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
      const revised = hasRevision(previous, bars, frame);
      const vintage =
        revised || (bar && previous?.everObserved && !previous.bars.length)
          ? decisionAt
          : (previous?.vintage ?? null);
      const previousEndAt = previous?.bars.at(-1)?.endAt ?? null;
      const seeds = new Map();
      const getId = (seed, parentId = null) =>
        JSON.stringify([
          version,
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
          vintage,
          parentId,
        ]);
      if (bar) {
        for (const detect of detectors) {
          for (const seed of detect({ frame, bars })) seeds.set(getId(seed), seed);
        }
      }
      const active = [];
      const save = (record) => {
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
        });
        save(next);
        if (next.category === 'continuation' && next.state === 'failed') {
          const reversal = describeFailedContinuation(next);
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
      nextFrames.set(intervalSeconds, {
        bars,
        active,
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
      schemaVersion: version,
      structureVersion: 'market-structure-v1',
      decisionAt,
      provenance,
      lookbackMs,
      series,
      timeframes,
      formations,
      overlapGroups: groupOverlaps(formations),
    });
    // Commit only after every timeframe succeeds. Prior decisions remain immutable.
    records = nextRecords;
    priorFrames = nextFrames;
    lastCutoff = decisionAt;
    sessionIdentity = identity;
    return result;
  };
  return { observe, records: () => [...records.values()] };
};

/** Observe the active formations and those closed at each cutoff. records() also
 * retains previously closed formations from this bounded chronological session.
 * @param {import('./marketStructure.utils.js').StructureSeries} [selection] */
export const createChartPatternTracker = (selection) => {
  const selectedSeries = selection && { ...selection };
  const session = createPatternSession();
  return {
    observe: (snapshot) =>
      session.observe(snapshot, prepareStructureFrames(snapshot, selectedSeries)),
    records: session.records,
  };
};
