import { ZONE_DETECTION as rules } from '../zoneDetection.config.js';
import {
  fitZoneGeometry,
  getPivotPoints,
  getZoneScale,
  measureZonePivot,
} from './zoneGeometry.utils.js';
import { discoverRangeBoundaries } from './zoneBoundaries.utils.js';
import {
  classifyStructureZones,
  registerZoneEvidence,
  updateZoneEvidence,
  zoneEvidenceLimit,
} from './zoneEvidence.utils.js';
export { getBarTrueRange, getZoneScale } from './zoneGeometry.utils.js';

export const activeZoneLimit = 64;

export const expireZoneStates = (states, at, onRetire) =>
  states.filter((state) => {
    if (at < state.zone.expiresAt) return true;
    onRetire?.(state, 'no_recent_interaction');
    return false;
  });

export const limitZoneStates = (states, onRetire) => {
  while (states.length > activeZoneLimit) {
    const oldest = states.reduce((a, b) =>
      a.zone.lastEvidenceAt <= b.zone.lastEvidenceAt ? a : b,
    );
    onRetire?.(oldest, 'zone_capacity');
    states.splice(states.indexOf(oldest), 1);
  }
};

export const registerZonePivot = (states, pivot, scale, bar, index) => {
  if (!scale) return;
  const side = pivot.kind === 'high' ? 'resistance' : 'support';
  const observedAt = Math.max(pivot.confirmedAt, bar.availableAt);
  const points = getPivotPoints(pivot);
  const geometry = fitZoneGeometry(points, scale);
  if (!geometry) return;
  const nearby = states
    .filter(({ zone }) => zone.currentRole === side && zone.status === 'active')
    .sort(
      (a, b) =>
        Math.abs(a.zone.center - geometry.center) - Math.abs(b.zone.center - geometry.center),
    );
  for (const state of nearby) {
    const zone = state.zone;
    if (zone.pivotIds.includes(pivot.id)) return;
    if (Math.abs(zone.center - geometry.center) > Math.min(zone.maximumWidth, scale.maximumWidth))
      continue;
    const seen = new Set(zone.pivotPoints.map((point) => point.time));
    const fresh = points.filter((point) => !seen.has(point.time));
    if (!fresh.length) return;
    const combined = [
      zone.pivotPoints[0],
      ...[...zone.pivotPoints.slice(1), ...fresh].slice(1 - zoneEvidenceLimit),
    ];
    const fit = fitZoneGeometry(combined, {
      ...zone,
      maximumWidth: Math.min(zone.maximumWidth, scale.maximumWidth),
    });
    if (!fit) continue;
    if (fit.lower !== zone.lower || fit.upper !== zone.upper) {
      state.stateKnownAt = observedAt;
      zone.geometryKnownAt = observedAt;
    }
    Object.assign(zone, fit);
    zone.pivotPoints = combined;
    zone.pivotIds.push(pivot.id);
    zone.lastReinforcedAt = observedAt;
    return state;
  }
  const state = {
    zone: {
      id: 'zone:' + pivot.id,
      side,
      currentRole: side,
      ...geometry,
      ...scale,
      atrWindowEndAt: bar.endAt,
      pivotIds: [pivot.id],
      pivotPoints: points,
      firstObservableAt: observedAt,
      geometryKnownAt: observedAt,
      roleKnownAt: observedAt,
      lastReinforcedAt: null,
      status: 'active',
      lifecycleState: 'active',
      touchCount: 0,
      rejectionCount: 0,
      retestCount: 0,
      breakCount: 0,
      reversalCount: 0,
      unrespectedBreaks: 0,
      ageBars: 0,
    },
    firstBarIndex: index,
    stateKnownAt: observedAt,
    touching: false,
    rejected: false,
    breakId: null,
    brokenRole: null,
  };
  states.push(state);
  return state;
};

const getZoneContact = (zone, role, bar, previousClose) => {
  // Positive distances point beyond resistance or below support. All distances use
  // the frozen scale so a large breakout bar cannot move its own threshold.
  const resistance = role === 'resistance';
  const sign = resistance ? 1 : -1;
  const edge = resistance ? zone.upper : zone.lower;
  const distance = (price) => sign * (price - edge);
  return {
    overlaps: bar.high >= zone.lower && bar.low <= zone.upper,
    priorDistance: distance(previousClose),
    openDistance: distance(bar.open),
    closeDistance: distance(bar.close),
    wickPenetration: Math.max(
      0,
      distance(resistance ? bar.high : bar.low) -
        Math.max(0, distance(bar.open), distance(bar.close)),
    ),
    retestDepth: Math.max(0, -distance(resistance ? bar.low : bar.high)),
    closesBeyondNearEdge: resistance ? bar.close < zone.lower : bar.close > zone.upper,
  };
};

const observeZone = (state, bar, index, previousClose, zoneEvents, contacts) => {
  const { zone } = state;
  zone.ageBars = index - state.firstBarIndex;
  // A batch received together cannot establish a level/break first and subsequently
  // interact with it at the same receipt. A candle's range needs the level by its open.
  if (zone.status === 'invalidated') return;
  if (state.stateKnownAt >= bar.availableAt || state.stateKnownAt > bar.endAt) {
    // A historical page discloses many completed bars at once. They cannot emit
    // live interactions, but sustained later closes can disprove the old level.
    if (zone.currentRole && index > state.firstBarIndex) {
      const beyond =
        zone.currentRole === 'resistance' ? bar.close - zone.upper : zone.lower - bar.close;
      state.unobservedCloses =
        beyond >= rules.acceptanceAtr * zone.atr ? (state.unobservedCloses ?? 0) + 1 : 0;
      if (state.unobservedCloses >= 2) {
        zone.status = 'invalidated';
        zone.currentRole = null;
        zone.lifecycleState = 'invalidated';
        zone.roleKnownAt = bar.availableAt;
        zone.invalidationReason =
          'Later closes in the same historical receipt had already accepted prices beyond this level.';
      }
    }
    return;
  }
  state.unobservedCloses = 0;
  const role = zone.currentRole ?? state.brokenRole;
  const rangeEligible = state.stateKnownAt <= bar.startAt;
  const contact = getZoneContact(zone, role, bar, previousClose);
  const emit = (type, extra = {}, eventRole = role) => {
    const measured =
      eventRole === role ? contact : getZoneContact(zone, eventRole, bar, previousClose);
    const scaled = (value) => {
      const ratio = value / zone.atr;
      return Number.isFinite(ratio) ? ratio : null;
    };
    const closeDistanceAtr = scaled(measured.closeDistance);
    const wickPenetrationAtr = rangeEligible ? scaled(measured.wickPenetration) : null;
    const retestDepthAtr = type === 'retest' ? scaled(measured.retestDepth) : null;
    const scaleOverflow =
      closeDistanceAtr === null ||
      (rangeEligible && wickPenetrationAtr === null) ||
      (type === 'retest' && retestDepthAtr === null);
    const event = {
      id: `${zone.id}:${type}:${bar.startAt}`,
      type,
      zoneId: zone.id,
      seedPivotId: zone.pivotIds[0],
      side: eventRole,
      lower: zone.lower,
      upper: zone.upper,
      atr: zone.atr,
      barStartAt: bar.startAt,
      barEndAt: bar.endAt,
      observedAt: bar.availableAt,
      close: bar.close,
      closeDistanceAtr,
      wickPenetrationAtr,
      ...(type === 'retest' ? { retestDepthAtr } : {}),
      ...(scaleOverflow ? { scaleReason: 'unrepresentable_atr_distance' } : {}),
      closedInside: bar.close >= zone.lower && bar.close <= zone.upper,
      ...extra,
    };
    zoneEvents.push(event);
    return event.id;
  };
  if (rangeEligible && contact.overlaps) {
    contacts.push({ zone, emit });
    if (!state.touching) {
      zone.touchCount += 1;
      emit('touch');
    }
    state.touching = true;
  } else {
    state.touching = false;
    state.rejected = false;
  }

  const resistance = role === 'resistance';
  if (zone.status === 'broken') {
    if (contact.closeDistance <= 0) {
      emit(resistance ? 'failed-breakout' : 'failed-breakdown', { breakId: state.breakId });
      zone.status = 'active';
      zone.currentRole = role;
      zone.lifecycleState = 'reclaimed';
    } else if (contact.closeDistance >= rules.acceptanceAtr * zone.atr) {
      const retest =
        rangeEligible &&
        contact.overlaps &&
        contact.openDistance > 0 &&
        contact.retestDepth <= zone.upper - zone.lower + rules.acceptanceAtr * zone.atr;
      const type = retest ? 'retest' : 'acceptance';
      emit(type, { breakId: state.breakId });
      state.pendingRetestId = retest ? null : state.breakId;
      zone.status = 'active';
      zone.currentRole = resistance ? 'support' : 'resistance';
      zone.lifecycleState = 'role_reversed';
      zone.reversalCount++;
      if (retest) zone.retestCount++;
      state.touching = false;
    } else return;
    state.stateKnownAt = bar.availableAt;
    zone.roleKnownAt = bar.availableAt;
    state.breakId = null;
    state.brokenRole = null;
    state.rejected = false;
    return;
  }

  if (contact.priorDistance <= 0 && contact.closeDistance > 0) {
    state.breakId = emit(resistance ? 'breakout' : 'breakdown');
    state.pendingRetestId = null;
    state.stateKnownAt = bar.availableAt;
    zone.roleKnownAt = bar.availableAt;
    state.brokenRole = role;
    zone.status = 'broken';
    zone.lifecycleState = 'broken';
    zone.currentRole = null;
    zone.breakCount++;
    zone.unrespectedBreaks++;
    if (zone.unrespectedBreaks >= rules.maximumUnrespectedBreaks) {
      zone.status = 'invalidated';
      zone.lifecycleState = 'invalidated';
      emit('invalidation', { breakId: state.breakId });
    }
    return;
  }
  if (!rangeEligible || !contact.overlaps || contact.priorDistance > 0 || contact.openDistance > 0)
    return;
  if (contact.wickPenetration > 0 && contact.closeDistance < 0) emit('candidate-liquidity-sweep');
  const reaction = resistance ? zone.lower - bar.close : bar.close - zone.upper;
  if (
    contact.closesBeyondNearEdge &&
    reaction >= rules.minimumRejectionAtr * zone.atr &&
    !state.rejected
  ) {
    zone.rejectionCount += 1;
    zone.unrespectedBreaks = 0;
    state.rejected = true;
    emit('rejection');
    if (zone.rejectionCount >= 2) emit('repeated-rejection');
    if (state.pendingRetestId) {
      const previousRole = resistance ? 'support' : 'resistance';
      const retest = getZoneContact(zone, previousRole, bar, previousClose);
      if (
        retest.openDistance > 0 &&
        retest.retestDepth <= zone.upper - zone.lower + rules.acceptanceAtr * zone.atr
      ) {
        emit('retest', { breakId: state.pendingRetestId }, previousRole);
        zone.retestCount++;
        state.pendingRetestId = null;
      }
    }
  }
};

const recordUnknownOrder = (contacts, bar) => {
  // The close can revisit an extremum already touched earlier in the bar.
  // Opposite bands can therefore have unknown first-contact order even at a high/low close.
  for (const { zone, emit } of contacts) {
    const oppositeContacts = contacts.filter(
      ({ zone: other }) =>
        (zone.upper < bar.open && other.lower > bar.open) ||
        (zone.lower > bar.open && other.upper < bar.open),
    );
    const crossesBothEdges =
      bar.open >= zone.lower &&
      bar.open <= zone.upper &&
      bar.low < zone.lower &&
      bar.high > zone.upper;
    if (crossesBothEdges || oppositeContacts.length)
      emit('ambiguous-order', {
        intrabarOrder: 'unknown',
        reason: crossesBothEdges ? 'both_zone_edges' : 'zones_on_opposite_sides_of_open',
        relatedZoneIds: oppositeContacts.map(({ zone: other }) => other.id),
      });
  }
};

/** Advance one vetted closed bar. The persistent session supplies an absolute bar position
 * when the rolling input evicts its oldest bar. */
export const advanceStructureZoneBar = (
  states,
  bars,
  index,
  confirmations,
  zoneEvents,
  position = index,
  previousClose = bars[index - 1]?.close,
  onPivot = null,
) => {
  const bar = bars[index];
  const contacts = [];
  for (const state of states)
    observeZone(state, bar, position, previousClose, zoneEvents, contacts);
  recordUnknownOrder(contacts, bar);
  const scale = getZoneScale(bars, index);
  // A volatile seed can outlive that regime. Once the completed trailing range
  // rules out its old width, fit the actual pivots again or retire the whole fit.
  if (scale?.maximumWidth > 0) {
    for (const state of states) {
      const zone = state.zone;
      if (
        zone.status === 'invalidated' ||
        zone.upper - zone.lower <= scale.maximumWidth * (1 + 1e-10)
      )
        continue;
      const fit = fitZoneGeometry(zone.pivotPoints, scale);
      state.stateKnownAt = bar.availableAt;
      if (fit) Object.assign(zone, fit, { geometryKnownAt: bar.availableAt });
      else {
        zone.currentRole = null;
        zone.status = 'invalidated';
        zone.lifecycleState = 'invalidated';
        zone.roleKnownAt = bar.availableAt;
        zone.invalidationReason =
          'The pivot spread exceeded the current local volatility and trading range limits.';
      }
    }
  }
  for (const pivot of confirmations ?? []) {
    const measured = measureZonePivot(pivot, bars, index, scale);
    if (!measured) continue;
    const state = registerZonePivot(states, measured, scale, bar, position);
    if (state && onPivot) onPivot(state, measured, bar);
  }
};

/** Analyze one complete, chronological and contiguous run of market bars. */
export const analyzeStructureZones = (bars, pivots) => {
  const {
    sourceId,
    provenance,
    instrument,
    currency,
    construction,
    recordingId,
    connectionId,
    intervalSeconds,
  } = bars[0] ?? {};
  const source = {
    sourceId,
    provenance,
    instrument,
    currency,
    construction,
    recordingId,
    connectionId,
    intervalSeconds,
  };
  const confirmedByBar = new Map();
  for (const pivot of pivots) {
    if (pivot.status !== 'confirmed') continue;
    if (!confirmedByBar.has(pivot.confirmedBarIndex))
      confirmedByBar.set(pivot.confirmedBarIndex, []);
    confirmedByBar.get(pivot.confirmedBarIndex).push(pivot);
  }
  let states = [];
  const zoneEvents = [];
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    states = expireZoneStates(states, bar.startAt);
    const pivotsAtBar = confirmedByBar.get(index) ?? [];
    const boundaries = discoverRangeBoundaries(bars, index, states, pivotsAtBar);
    const events = [];
    advanceStructureZoneBar(
      states,
      bars,
      index,
      [...pivotsAtBar, ...boundaries],
      events,
      index,
      bars[index - 1]?.close,
      (state, pivot) =>
        registerZoneEvidence(state, pivot, bar, bar.availableAt, source, null, null, true),
    );
    updateZoneEvidence(states, events, bars, index, bar.availableAt);
    limitZoneStates(states);
    zoneEvents.push(...events);
  }
  return { zones: classifyStructureZones(states, bars.at(-1)?.endAt), zoneEvents };
};
