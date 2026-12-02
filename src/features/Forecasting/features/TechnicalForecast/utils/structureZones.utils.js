// @ts-check
// Quote-currency units. The first bar in a contiguous run has no previous close.
export const getBarTrueRange = (bar, previousClose) =>
  Math.max(bar.high, previousClose ?? bar.high) - Math.min(bar.low, previousClose ?? bar.low);

const atrWindowBars = 14;
const minimumAtrBars = 3;
const zoneHalfWidthInAtr = 0.25;

export const getZoneScale = (bars, index) => {
  const firstIndex = Math.max(0, index - atrWindowBars + 1);
  const count = index - firstIndex + 1;
  if (count < minimumAtrBars) return null;
  let atr = 0;
  for (let i = firstIndex; i <= index; i += 1)
    atr += (getBarTrueRange(bars[i], bars[i - 1]?.close) - atr) / (i - firstIndex + 1);
  return atr > 0 ? { atr, atrBarCount: count, atrWindowStartAt: bars[firstIndex].startAt } : null;
};

export const registerZonePivot = (states, pivot, scale, bar, index) => {
  const side = pivot.kind === 'high' ? 'resistance' : 'support';
  // The band uses the trailing scale and the active cluster history as well as
  // the five pivot bars. All three inputs must be available in this vintage.
  const observedAt = Math.max(pivot.confirmedAt, bar.availableAt);
  // A clustered pivot reinforces the closest active band. Ties go to the oldest seed.
  let closest = null;
  for (const candidate of states) {
    const { zone } = candidate;
    if (
      zone.side === side &&
      zone.status === 'active' &&
      pivot.price >= zone.lower &&
      pivot.price <= zone.upper &&
      (!closest ||
        Math.abs(zone.center - pivot.price) < Math.abs(closest.zone.center - pivot.price))
    )
      closest = candidate;
  }
  if (closest) {
    closest.zone.pivotIds.push(pivot.id);
    closest.zone.lastReinforcedAt = observedAt;
    return closest;
  }
  if (!scale) return;
  const halfWidth = zoneHalfWidthInAtr * scale.atr;
  const lower = pivot.price - halfWidth;
  const upper = pivot.price + halfWidth;
  if (lower >= upper || !Number.isFinite(upper)) return;
  states.push({
    zone: {
      id: `zone:${pivot.id}`,
      side,
      center: pivot.price,
      lower,
      upper,
      ...scale,
      atrWindowEndAt: bar.endAt,
      pivotIds: [pivot.id],
      firstObservableAt: observedAt,
      lastReinforcedAt: null,
      status: 'active',
      touchCount: 0,
      rejectionCount: 0,
      retestCount: 0,
      breakCount: 0,
      ageBars: 0,
    },
    firstBarIndex: index,
    stateKnownAt: observedAt,
    touching: false,
    rejected: false,
    retested: false,
    breakId: null,
  });
  return states.at(-1);
};

const getZoneContact = (zone, bar, previousClose) => {
  // Positive distances point beyond resistance or below support. All distances use
  // the frozen scale so a large breakout bar cannot move its own threshold.
  const resistance = zone.side === 'resistance';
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
  if (state.stateKnownAt >= bar.availableAt || state.stateKnownAt > bar.endAt) return;
  const rangeEligible = state.stateKnownAt <= bar.startAt;
  const contact = getZoneContact(zone, bar, previousClose);
  const emit = (type, extra = {}) => {
    const scaled = (value) => {
      const ratio = value / zone.atr;
      return Number.isFinite(ratio) ? ratio : null;
    };
    const closeDistanceAtr = scaled(contact.closeDistance);
    const wickPenetrationAtr = rangeEligible ? scaled(contact.wickPenetration) : null;
    const retestDepthAtr = type === 'retest' ? scaled(contact.retestDepth) : null;
    const scaleOverflow =
      closeDistanceAtr === null ||
      (rangeEligible && wickPenetrationAtr === null) ||
      (type === 'retest' && retestDepthAtr === null);
    const event = {
      id: `${zone.id}:${type}:${bar.startAt}`,
      type,
      zoneId: zone.id,
      seedPivotId: zone.pivotIds[0],
      side: zone.side,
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
    state.retested = false;
  }

  const resistance = zone.side === 'resistance';
  if (zone.status === 'broken') {
    if (contact.closeDistance <= 0) {
      emit(resistance ? 'failed-breakout' : 'failed-breakdown', { breakId: state.breakId });
      zone.status = 'active';
      state.stateKnownAt = bar.availableAt;
      state.breakId = null;
      state.rejected = false;
      state.retested = false;
    } else if (rangeEligible && contact.overlaps && contact.openDistance > 0 && !state.retested) {
      zone.retestCount += 1;
      emit('retest', { breakId: state.breakId });
      state.retested = true;
    }
    return;
  }

  if (contact.priorDistance <= 0 && contact.closeDistance > 0) {
    state.breakId = emit(resistance ? 'breakout' : 'breakdown');
    state.stateKnownAt = bar.availableAt;
    state.retested = false;
    zone.status = 'broken';
    zone.breakCount += 1;
    return;
  }
  if (!rangeEligible || !contact.overlaps || contact.priorDistance > 0 || contact.openDistance > 0)
    return;
  if (contact.wickPenetration > 0 && contact.closeDistance < 0) emit('candidate-liquidity-sweep');
  if (contact.closesBeyondNearEdge && !state.rejected) {
    zone.rejectionCount += 1;
    state.rejected = true;
    emit('rejection');
    if (zone.rejectionCount >= 2) emit('repeated-rejection');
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
  if (!confirmations?.length) return;
  const scale = getZoneScale(bars, index);
  for (const pivot of confirmations) {
    const state = registerZonePivot(states, pivot, scale, bar, position);
    if (state && onPivot) onPivot(state, pivot, bar);
  }
};

/** Analyze one complete, chronological and contiguous run of market bars. */
export const analyzeStructureZones = (bars, pivots) => {
  const confirmedByBar = new Map();
  for (const pivot of pivots) {
    if (pivot.status !== 'confirmed') continue;
    if (!confirmedByBar.has(pivot.confirmedBarIndex))
      confirmedByBar.set(pivot.confirmedBarIndex, []);
    confirmedByBar.get(pivot.confirmedBarIndex).push(pivot);
  }
  const states = [];
  const zoneEvents = [];
  for (let index = 0; index < bars.length; index += 1) {
    advanceStructureZoneBar(states, bars, index, confirmedByBar.get(index), zoneEvents);
  }
  return { zones: states.map(({ zone }) => zone), zoneEvents };
};
