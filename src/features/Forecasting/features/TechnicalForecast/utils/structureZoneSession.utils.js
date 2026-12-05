import {
  advanceStructureZoneBar,
  activeZoneLimit,
  expireZoneStates,
  limitZoneStates,
  getZoneScale,
  registerZonePivot,
} from './structureZones.utils.js';
import { analyzeStructureSwings } from './structureSwings.utils.js';
import { fitZoneGeometry, getPivotPoints, measureZonePivot } from './zoneGeometry.utils.js';
import { classifyStructureRegime } from './structureRegimes.utils.js';
import { describeZoneContext, discoverRangeBoundaries } from './zoneBoundaries.utils.js';
import {
  appendZoneEvidence,
  classifyStructureZones,
  describeZoneStrength,
  registerZoneEvidence,
  updateZoneEvidence,
  zoneEvidenceLimit,
  zoneInactivityBars,
} from './zoneEvidence.utils.js';

const schemaVersion = 'structure-zone-session-v2';
const retirementLimit = 12;
const eventLimit = 256;
const contextBars = 30;
const maximumFingerprints = 20_000;
const copy = (value) => JSON.parse(JSON.stringify(value));
const freeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const newFrame = () => ({
  states: [],
  retired: [],
  events: [],
  tail: [],
  fingerprints: [],
  firstAt: null,
  endAt: null,
  position: 0,
  vintage: null,
  totalRetired: 0,
});
const sourceOf = (snapshot, series, intervalSeconds) => ({
  ...series,
  provenance: snapshot.provenance,
  intervalSeconds,
});
const signature = (bar) => [
  bar.barAvailableAt,
  bar.open,
  bar.high,
  bar.low,
  bar.close,
  bar.volume,
  bar.volumeUnit,
];
const observedRange = (bars) => {
  if (!bars.length) return null;
  return {
    kind: 'observed',
    startAt: bars[0].startAt,
    endAt: bars.at(-1).endAt,
    availableAt: bars.at(-1).availableAt,
    barCount: bars.length,
    lower: bars.reduce((value, bar) => Math.min(value, bar.low), Infinity),
    upper: bars.reduce((value, bar) => Math.max(value, bar.high), -Infinity),
  };
};

const retire = (record, state, reason, at) => {
  const { zone } = state;
  const strength = describeZoneStrength(zone, record.endAt ?? zone.lastEvidenceAt);
  const classification =
    reason === 'history_revised' || zone.status === 'invalidated' ? 'invalidated' : 'expired';
  record.totalRetired++;
  appendZoneEvidence(
    record.retired,
    {
      ...zone,
      entityVersion: zone.entityVersion + 1,
      lifecycleState: classification,
      classification,
      classificationReason:
        reason === 'history_revised'
          ? 'A source revision replaced this evidence.'
          : 'The detector retired this price level.',
      confirmationStatus: strength.independentTouches >= 2 ? 'confirmed' : 'provisional',
      currentRole: null,
      reason,
      retiredAt: at,
      strength,
    },
    retirementLimit,
  );
};

const interruption = (record, bars, frame) => {
  if (record.endAt === null) return null;
  if (!bars.length || bars[0].startAt > record.endAt) return 'history_interrupted';
  if (
    bars.at(-1).endAt < record.endAt ||
    (bars[0].startAt > record.firstAt && frame.historyBoundary !== 'lookback_start')
  )
    return 'history_revised';
  const width = frame.intervalSeconds * 1000;
  for (const bar of bars) {
    if (bar.startAt < record.firstAt) continue;
    if (bar.startAt >= record.endAt) break;
    const prior = record.fingerprints[(bar.startAt - record.firstAt) / width];
    if (!prior || signature(bar).some((field, index) => field !== prior[index]))
      return 'history_revised';
  }
  return null;
};

// A later page of older prices can complete an anchor's left wing. Keep all previously
// observed episodes. Introduce only still-intact, newly supported bands at THIS receipt.
const admitEarlierAnchors = (record, frame, bars, decisionAt, source) => {
  const current = bars.at(-1);
  const currentScale = getZoneScale(bars, bars.length - 1);
  const width = frame.intervalSeconds * 1000;
  for (const pivot of frame.swings.pivots) {
    if (pivot.status !== 'confirmed' || pivot.pivotAt >= record.firstAt + 2 * width) continue;
    const confirmed = bars[pivot.confirmedBarIndex];
    if (current.endAt - confirmed.endAt >= zoneInactivityBars * width) continue;
    const scale = getZoneScale(bars, pivot.confirmedBarIndex);
    if (!scale || record.states.some(({ zone }) => zone.pivotIds.includes(pivot.id))) continue;
    scale.maximumWidth = Math.min(
      scale.maximumWidth,
      currentScale?.maximumWidth ?? scale.maximumWidth,
    );
    const measured = measureZonePivot(pivot, bars, pivot.confirmedBarIndex, scale);
    if (!measured) continue;
    const geometry = fitZoneGeometry(getPivotPoints(measured), scale);
    if (!geometry) continue;
    const brokenSince = bars
      .slice(pivot.confirmedBarIndex + 1)
      .some((bar) =>
        pivot.kind === 'high' ? bar.close > geometry.upper : bar.close < geometry.lower,
      );
    if (brokenSince || record.states.length >= activeZoneLimit) continue;
    const evidenceBar = { ...confirmed, availableAt: decisionAt };
    const state = registerZonePivot(
      record.states,
      measured,
      scale,
      evidenceBar,
      record.position - 1,
    );
    if (state) {
      const lastMeaningfulAt = state.zone.lastMeaningfulAt ?? confirmed.endAt;
      registerZoneEvidence(
        state,
        measured,
        { ...current, availableAt: decisionAt },
        decisionAt,
        source,
        record.vintage,
        null,
      );
      state.zone.lastMeaningfulAt = Math.max(lastMeaningfulAt, confirmed.endAt);
    }
  }
  // The new prefix can extend a short range while earlier published ranges stay frozen.
  const oldTail = record.tail.filter((bar) => bar.startAt < bars[0].startAt);
  record.tail = [...oldTail, ...bars.filter((bar) => bar.endAt <= record.endAt)].slice(
    -contextBars,
  );
};

const applyNewBars = (record, bars, frame, decisionAt, source, superseded) => {
  const firstNew = record.endAt === null ? 0 : bars.findIndex((bar) => bar.endAt > record.endAt);
  if (firstNew < 0 || !bars.length) return;
  const old = record.tail.filter((bar) => bar.endAt <= bars[firstNew].startAt);
  const history = [...old, ...bars.slice(firstNew)];
  // A short rolling window may no longer include both wings of a pivot. Keep enough
  // prior completed bars for the pivot, ATR, relative volume and observed range.
  const pivots =
    old.length > firstNew ? analyzeStructureSwings(history).pivots : frame.swings.pivots;
  const confirmations = new Map();
  for (const pivot of pivots) {
    if (pivot.status !== 'confirmed') continue;
    const index =
      old.length > firstNew
        ? pivot.confirmedBarIndex
        : pivot.confirmedBarIndex - firstNew + old.length;
    if (index < old.length) continue;
    if (!confirmations.has(index)) confirmations.set(index, []);
    confirmations.get(index).push(pivot);
  }
  for (let index = old.length; index < history.length; index++) {
    const bar = history[index];
    const onRetire = (state, reason) => retire(record, state, reason, decisionAt);
    record.states = expireZoneStates(record.states, bar.startAt, onRetire);
    const events = [];
    const pivotsAtBar = confirmations.get(index) ?? [];
    const candidates = discoverRangeBoundaries(history, index, record.states, pivotsAtBar);
    advanceStructureZoneBar(
      record.states,
      history,
      index,
      [...pivotsAtBar, ...candidates],
      events,
      record.position++,
      history[index - 1]?.close,
      (state, pivot, candle) =>
        registerZoneEvidence(
          state,
          pivot,
          candle,
          decisionAt,
          source,
          record.vintage,
          superseded.get(pivot.id),
        ),
    );
    // A batch of older bars can reveal a touch after its candle was received.
    for (const event of events)
      appendZoneEvidence(record.events, { ...event, decisionAt }, eventLimit);
    updateZoneEvidence(record.states, events, history, index, decisionAt);
    // Explicitly retire the least recently evidenced zone at capacity.
    limitZoneStates(record.states, onRetire);
    record.endAt = bar.endAt;
  }
  record.tail = history.slice(-contextBars);
};

const publish = (record, frame) => {
  const range = observedRange(record.tail);
  return freeze(
    copy({
      zones: classifyStructureZones(record.states, record.endAt).map((zone) => ({
        ...zone,
        context: describeZoneContext(zone, frame, range, record.tail.at(-1)),
      })),
      // Geometry has the same market meaning across per-bar and batched observations.
      zoneEvents: record.events.map(({ decisionAt: _issuedAt, ...event }) => event),
      // One publication clock per retained event, in the same order as its geometry.
      zoneEventIssuedAt: record.events.map((event) => event.decisionAt ?? null),
      observedRange: range,
      retiredZones: record.retired,
      totalRetiredZones: record.totalRetired,
    }),
  );
};

const withHigherTimeframes = (entry, frames) => {
  const { frame } = entry;
  const zoneConfluence = [];
  for (const zone of frame.levels.zones) {
    if (!zone.currentRole) continue;
    for (const { frame: parent } of frames) {
      if (parent.intervalSeconds <= frame.intervalSeconds) continue;
      const matches = parent.levels.zones.filter(
        (other) => other.currentRole && other.lower <= zone.upper && other.upper >= zone.lower,
      );
      if (!matches.length) continue;
      const closest = matches.reduce((a, b) =>
        Math.abs(a.center - zone.center) <= Math.abs(b.center - zone.center) ? a : b,
      );
      zoneConfluence.push({
        zoneId: zone.id,
        higherZoneId: closest.id,
        intervalSeconds: parent.intervalSeconds,
        roleAgreement: zone.currentRole === closest.currentRole,
        availableAt: Math.max(zone.versionIssuedAt, closest.versionIssuedAt),
      });
    }
  }
  return { ...entry, frame: { ...frame, levels: { ...frame.levels, zoneConfluence } } };
};

const time = (value) => Number.isSafeInteger(value) && value > 0;
const positivePrice = (value) => Number.isFinite(value) && value > 0;
const isBoundedList = (list, limit) => Array.isArray(list) && list.length <= limit;
const isValidZone = (zone, source, cutoff, retired) => {
  const observed = (value) => time(value) && value <= cutoff;
  const validAnchor = (anchor) =>
    typeof anchor?.id === 'string' &&
    observed(anchor.time) &&
    observed(anchor.confirmedAt) &&
    anchor.time <= anchor.confirmedAt &&
    positivePrice(anchor.price);
  return (
    typeof zone?.id === 'string' &&
    zone.id.length < 4096 &&
    Number.isSafeInteger(zone.entityVersion) &&
    zone.entityVersion > 0 &&
    validAnchor(zone.originalAnchor) &&
    isBoundedList(zone.anchors, zoneEvidenceLimit) &&
    zone.anchors.every(validAnchor) &&
    Object.keys(source).every((k) => zone.source?.[k] === source[k]) &&
    ['support', 'resistance'].includes(zone.side) &&
    ['active', 'broken', 'invalidated'].includes(zone.status) &&
    (retired || zone.status !== 'active'
      ? zone.currentRole === null
      : ['support', 'resistance'].includes(zone.currentRole)) &&
    (retired
      ? ['invalidated', 'expired']
      : ['active', 'reclaimed', 'role_reversed', 'broken', 'invalidated']
    ).includes(zone.lifecycleState) &&
    observed(zone.detectedAt) &&
    observed(zone.firstObservableAt) &&
    observed(zone.geometryKnownAt) &&
    observed(zone.roleKnownAt) &&
    observed(zone.versionIssuedAt) &&
    observed(zone.latestObservationAt) &&
    observed(zone.lastEvidenceAt) &&
    time(zone.expiresAt) &&
    Number.isFinite(zone.lower) &&
    positivePrice(zone.upper) &&
    zone.lower < zone.upper &&
    positivePrice(zone.atr) &&
    positivePrice(zone.maximumWidth) &&
    positivePrice(zone.localRange) &&
    Number.isFinite(zone.localVolatility) &&
    zone.localVolatility >= 0 &&
    isBoundedList(zone.pivotPoints, zoneEvidenceLimit) &&
    zone.pivotPoints.length > 0 &&
    zone.pivotPoints.every(
      (point) =>
        observed(point.time) &&
        positivePrice(point.price) &&
        [point.wick, point.reactionAtr, point.rejectionAtr].every(
          (value) => Number.isFinite(value) && value >= 0,
        ),
    ) &&
    observed(zone.lastMeaningfulAt) &&
    isBoundedList(zone.interactions, zoneEvidenceLimit) &&
    zone.interactions.every(
      (interaction) =>
        observed(interaction.startAt) &&
        observed(interaction.lastContactAt) &&
        interaction.lastContactAt >= interaction.startAt &&
        ['support', 'resistance'].includes(interaction.side) &&
        observed(interaction.observedAt) &&
        observed(interaction.decisionAt) &&
        Number.isFinite(interaction.reactionAtr) &&
        interaction.reactionAtr >= 0,
    ) &&
    [zone.breakoutHistory, zone.retestHistory].every(
      (events) =>
        isBoundedList(events, zoneEvidenceLimit) &&
        events.every(
          (event) =>
            event.zoneId === zone.id && observed(event.observedAt) && observed(event.decisionAt),
        ),
    ) &&
    isBoundedList(zone.pivotIds, zoneEvidenceLimit + 1) &&
    zone.pivotIds[0] === zone.originalAnchor.id &&
    [
      zone.touchCount,
      zone.rejectionCount,
      zone.breakCount,
      zone.retestCount,
      zone.reversalCount,
      zone.unrespectedBreaks,
    ].every((n) => Number.isSafeInteger(n) && n >= 0)
  );
};

const readCheckpoint = (checkpoint) => {
  if (!checkpoint) return { schemaVersion, identity: null, decisionAt: null, frames: {} };
  const saved = copy(checkpoint);
  if (
    saved.schemaVersion !== schemaVersion ||
    !(saved.identity === null || typeof saved.identity === 'string') ||
    !(saved.decisionAt === null || Number.isSafeInteger(saved.decisionAt)) ||
    !saved.frames ||
    typeof saved.frames !== 'object' ||
    Array.isArray(saved.frames) ||
    Object.keys(saved.frames).length > 8
  )
    throw new TypeError('Invalid zone session checkpoint.');
  if (saved.identity === null) {
    if (saved.decisionAt !== null || Object.keys(saved.frames).length)
      throw new TypeError('Invalid empty zone checkpoint.');
    return saved;
  }
  const [provenance, lookback, series] = JSON.parse(saved.identity);
  if (
    !time(saved.decisionAt) ||
    !time(lookback) ||
    !['original-recording', 'synthetic-fixture'].includes(provenance) ||
    !series ||
    !['sourceId', 'instrument', 'currency', 'construction'].every(
      (key) => typeof series[key] === 'string',
    )
  )
    throw new TypeError('Invalid zone checkpoint identity.');
  for (const [interval, record] of Object.entries(saved.frames)) {
    const source = { ...series, provenance, intervalSeconds: Number(interval) };
    const width = source.intervalSeconds * 1000;
    if (
      ![5, 15, 30, 60, 180, 300, 900, 3600].includes(Number(interval)) ||
      !Array.isArray(record.states) ||
      record.states.length > activeZoneLimit ||
      !Array.isArray(record.tail) ||
      record.tail.length > contextBars ||
      !Array.isArray(record.retired) ||
      record.retired.length > retirementLimit ||
      !Array.isArray(record.events) ||
      record.events.length > eventLimit ||
      record.events.some(
        (event) =>
          !event ||
          (event.decisionAt != null &&
            (!time(event.decisionAt) ||
              !time(event.observedAt) ||
              event.decisionAt < event.observedAt ||
              event.decisionAt > saved.decisionAt)),
      ) ||
      !Array.isArray(record.fingerprints) ||
      record.fingerprints.length > maximumFingerprints ||
      !Number.isSafeInteger(record.position) ||
      record.position < 0 ||
      !record.states.every(
        (state) =>
          isValidZone(state.zone, source, saved.decisionAt, false) &&
          (state.zone.status !== 'broken' ||
            (['support', 'resistance'].includes(state.brokenRole) &&
              typeof state.breakId === 'string')) &&
          (state.unobservedCloses === undefined ||
            (Number.isSafeInteger(state.unobservedCloses) && state.unobservedCloses >= 0)) &&
          time(state.stateKnownAt) &&
          state.stateKnownAt <= saved.decisionAt,
      ) ||
      !record.retired.every(
        (zone) =>
          isValidZone(zone, source, saved.decisionAt, true) &&
          time(zone.retiredAt) &&
          zone.retiredAt <= saved.decisionAt,
      ) ||
      new Set(record.states.map(({ zone }) => zone.id)).size !== record.states.length ||
      (record.firstAt === null
        ? record.endAt !== null || record.fingerprints.length !== 0 || record.tail.length !== 0
        : !time(record.firstAt) ||
          !time(record.endAt) ||
          record.endAt > saved.decisionAt ||
          (record.endAt - record.firstAt) / width !== record.fingerprints.length ||
          record.tail.at(-1)?.endAt !== record.endAt) ||
      record.fingerprints.some(
        (fields, index) =>
          !Array.isArray(fields) ||
          fields.length !== 7 ||
          !time(fields[0]) ||
          fields[0] < record.firstAt + (index + 1) * width ||
          fields[0] > saved.decisionAt ||
          !fields.slice(1, 5).every(positivePrice),
      ) ||
      record.tail.some(
        (bar, index) =>
          !Object.keys(source).every((k) => bar[k] === source[k]) ||
          !time(bar.availableAt) ||
          bar.availableAt > saved.decisionAt ||
          bar.availableAt < bar.endAt ||
          bar.endAt !== bar.startAt + width ||
          (index && bar.startAt !== record.tail[index - 1].endAt) ||
          ![bar.open, bar.high, bar.low, bar.close].every(positivePrice),
      )
    )
      throw new TypeError('Invalid zone timeframe checkpoint.');
  }
  return saved;
};

/** Observe the closed, contiguous frames from prepareStructureFrames. Checkpoints contain
 * only market evidence and are JSON-serializable. Use a fresh session when changing series. */
export const createStructureZoneSession = (checkpoint = null) => {
  const session = readCheckpoint(checkpoint);
  const published = new Map();
  const describe = (prepared) => {
    const frames = prepared.frames.map(({ frame, bars }) => {
      const interval = frame.intervalSeconds;
      if (!published.has(interval))
        published.set(interval, publish(session.frames[interval], frame));
      const levels = published.get(interval);
      const regime = frame.swings ? classifyStructureRegime(bars, frame.swings, levels) : null;
      return { bars, frame: { ...frame, levels, regime } };
    });
    return {
      series: prepared.series,
      frames: frames.map((entry) => withHigherTimeframes(entry, frames)),
    };
  };
  const observe = (snapshot, prepared) => {
    const { decisionAt, provenance, lookbackMs } = snapshot;
    const identity = JSON.stringify([provenance, lookbackMs, prepared.series]);
    if (session.identity !== null && session.identity !== identity)
      throw new TypeError('Zone checkpoint belongs to a different price series.');
    if (
      !Number.isSafeInteger(decisionAt) ||
      (session.decisionAt !== null && decisionAt <= session.decisionAt)
    )
      throw new RangeError('Observe strictly increasing zone cutoffs.');
    if (prepared.frames.some(({ bars }) => bars.length > maximumFingerprints))
      throw new RangeError('Zone history exceeds its supported receipt window.');
    for (const { frame, bars } of prepared.frames) {
      const interval = frame.intervalSeconds;
      let record = session.frames[interval] ?? newFrame();
      const reset = interruption(record, bars, frame);
      const advanced = (bars.at(-1)?.endAt ?? null) !== record.endAt;
      const prepended = !reset && record.firstAt != null && bars[0]?.startAt < record.firstAt;
      const source = sourceOf(snapshot, prepared.series, interval);
      const superseded = new Map();
      if (reset) {
        for (const state of record.states) {
          retire(record, state, reset, decisionAt);
          if (reset === 'history_revised') {
            const retired = record.retired.at(-1);
            superseded.set(retired.originalAnchor.id, retired);
          }
        }
        record = {
          ...newFrame(),
          retired: record.retired,
          totalRetired: record.totalRetired,
          vintage: decisionAt,
        };
      }
      if (prepended) admitEarlierAnchors(record, frame, bars, decisionAt, source);
      if (bars.length && (reset || advanced)) {
        applyNewBars(record, bars, frame, decisionAt, source, superseded);
      }
      record.firstAt = bars[0]?.startAt ?? null;
      record.fingerprints = bars.map(signature);
      session.frames[interval] = record;
      if (reset || advanced || prepended) published.delete(interval);
    }
    session.identity = identity;
    session.decisionAt = decisionAt;
    return describe(prepared);
  };
  return { observe, describe, checkpoint: () => copy(session) };
};
