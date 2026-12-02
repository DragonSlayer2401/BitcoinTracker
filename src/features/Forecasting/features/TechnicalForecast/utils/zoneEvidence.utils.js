// Contact and reaction measurements describe the observed bars. No score here is a probability.
export const zoneEvidenceLimit = 24;
export const zoneInactivityBars = 180;
const oppositeRole = (side) => (side === 'support' ? 'resistance' : 'support');

export const appendZoneEvidence = (list, item, limit = zoneEvidenceLimit) => {
  list.push(item);
  if (list.length > limit) list.shift();
};

export const registerZoneEvidence = (
  state,
  pivot,
  bar,
  decisionAt,
  source,
  vintage,
  superseded,
) => {
  const zone = state.zone;
  const anchor = {
    id: pivot.id,
    time: pivot.pivotAt,
    price: pivot.price,
    confirmedAt: pivot.confirmedAt,
    basis: pivot.basis ?? 'confirmed_pivot',
    ...(pivot.geometryAnchors ? { geometryAnchors: pivot.geometryAnchors } : {}),
  };
  if (!zone.originalAnchor) {
    const id = superseded?.id ?? JSON.stringify(['structure-zone-v1', pivot.id, vintage]);
    Object.assign(zone, {
      id,
      entityVersion: (superseded?.entityVersion ?? 0) + 1,
      source,
      originalAnchor: superseded?.originalAnchor ?? anchor,
      detectedAt: superseded?.detectedAt ?? decisionAt,
      evidenceVintage: vintage,
      versionIssuedAt: decisionAt,
      anchors: [],
      totalAnchors: 0,
      interactions: [],
      breakoutHistory: [],
      retestHistory: [],
      currentRole: zone.side,
      lifecycleState: 'active',
      latestInteraction: null,
      latestObservationAt: bar.availableAt,
      lastEvidenceAt: bar.endAt,
      expiresAt: bar.endAt + zoneInactivityBars * source.intervalSeconds * 1000,
    });
  } else {
    zone.entityVersion++;
    zone.versionIssuedAt = decisionAt;
    zone.lastEvidenceAt = bar.endAt;
    zone.expiresAt = bar.endAt + zoneInactivityBars * source.intervalSeconds * 1000;
  }
  zone.totalAnchors++;
  appendZoneEvidence(zone.anchors, anchor);
  // The seed stays addressable after older reinforcing anchors leave the activity window.
  if (zone.pivotIds.length > zoneEvidenceLimit + 1) zone.pivotIds.splice(1, 1);
};

const median = (values) => {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
};

export const describeZoneStrength = (zone, endAt) => {
  const tests = zone.interactions;
  const [older, previous, latest] = tests.slice(-3);
  const completed = tests.filter((test) => test.rejected && test.finished);
  const reactions = completed.map((test) => test.reactionAtr).filter(Number.isFinite);
  const prior = reactions.at(-2);
  const recent = reactions.at(-1);
  const strengthening = [];
  const deterioration = [];
  if (recent > prior && prior != null) strengthening.push('expanding_reactions');
  if (recent < prior && prior != null) deterioration.push('contracting_reactions');
  if (older && previous && latest) {
    if (latest.elapsedSincePriorMs < previous.elapsedSincePriorMs)
      deterioration.push('shortening_test_intervals');
    const direction = zone.side === 'resistance' ? 1 : -1;
    if (
      direction * (latest.approachExtreme - previous.approachExtreme) > 0 &&
      direction * (previous.approachExtreme - older.approachExtreme) > 0
    )
      deterioration.push(
        zone.side === 'resistance' ? 'higher_lows_at_resistance' : 'lower_highs_at_support',
      );
  }
  if (zone.status === 'broken') deterioration.push('closing_break');
  if (zone.lifecycleState === 'role_reversed') deterioration.push('reclaim_failed_on_retest');
  if (tests.at(-1)?.rejectionRelativeVolume > 1)
    strengthening.push('rejection_on_above_average_volume');
  if (zone.lifecycleState === 'reclaimed') strengthening.push('break_reclaimed');
  const assessment =
    deterioration.length && strengthening.length
      ? 'mixed'
      : deterioration.length
        ? 'deteriorating'
        : strengthening.length
          ? 'strengthening'
          : completed.length >= 2
            ? 'repeated_rejection'
            : 'unestablished';
  return {
    assessment,
    strengthening,
    deterioration,
    typicalRejectionAtr: median(reactions),
    typicalTestSpacingMs: median(
      tests.map((test) => test.elapsedSincePriorMs).filter(Number.isFinite),
    ),
    barsSinceEvidence: (endAt - zone.lastEvidenceAt) / (zone.source.intervalSeconds * 1000),
    retainedTests: tests.length,
    distinctTests: zone.touchCount,
    structuralSignificance: zone.totalAnchors > 1 ? 'clustered_anchors' : zone.originalAnchor.basis,
    rejectedTests: zone.rejectionCount,
    failedBreaks: zone.breakoutHistory.filter((event) => event.type.startsWith('failed-')).length,
  };
};

/** Observe the closes between distinct tests. An OHLC bar cannot order both intrabar extrema. */
export const updateZoneEvidence = (zone, events, bar, relativeVolume, decisionAt) => {
  const duration = zone.source.intervalSeconds * 1000;
  zone.latestObservationAt = bar.availableAt;
  for (const event of events) {
    const previous = zone.interactions.at(-1);
    const interaction = {
      ...event,
      decisionAt,
      volume: bar.volume,
      volumeUnit: bar.volumeUnit,
      relativeVolume,
    };
    zone.latestInteraction = interaction;
    if (event.type === 'touch') {
      if (previous) previous.finished = true;
      appendZoneEvidence(zone.interactions, {
        startAt: bar.startAt,
        observedAt: event.observedAt,
        decisionAt,
        elapsedSincePriorMs: previous ? bar.startAt - previous.startAt : null,
        approachExtreme:
          (zone.side === 'resistance' ? zone.interTestLow : zone.interTestHigh) ??
          (zone.side === 'resistance' ? bar.low : bar.high),
        volume: bar.volume,
        volumeUnit: bar.volumeUnit,
        relativeVolume,
        reactionAtr: 0,
        rejected: false,
        finished: false,
      });
      zone.interTestLow = bar.low;
      zone.interTestHigh = bar.high;
    } else if (event.type === 'rejection' && previous) {
      previous.rejected = true;
      previous.rejectionAt = event.observedAt;
      previous.rejectionRelativeVolume = relativeVolume;
      previous.closeDistanceAtr = event.closeDistanceAtr;
      previous.wickPenetrationAtr = event.wickPenetrationAtr;
    } else if (['breakout', 'breakdown'].includes(event.type)) {
      zone.currentRole = null;
      zone.lifecycleState = 'broken';
      appendZoneEvidence(zone.breakoutHistory, interaction);
    } else if (event.type === 'retest') {
      zone.currentRole = oppositeRole(zone.side);
      zone.lifecycleState = 'role_reversed';
      appendZoneEvidence(zone.retestHistory, interaction);
    } else if (event.type === 'failed-breakout' || event.type === 'failed-breakdown') {
      zone.currentRole = zone.side;
      zone.lifecycleState = 'reclaimed';
      appendZoneEvidence(zone.breakoutHistory, interaction);
    }
    zone.lastEvidenceAt = bar.endAt;
    zone.expiresAt = bar.endAt + zoneInactivityBars * duration;
  }
  const current = zone.interactions.at(-1);
  if (current && !current.finished) {
    const away = zone.side === 'resistance' ? zone.lower - bar.close : bar.close - zone.upper;
    const reaction = Math.max(current.reactionAtr, away / zone.atr);
    if (Number.isFinite(reaction)) current.reactionAtr = reaction;
    if (zone.status === 'broken') current.finished = true;
  }
  if (zone.firstObservableAt <= bar.startAt) {
    zone.interTestLow = Math.min(zone.interTestLow ?? bar.low, bar.low);
    zone.interTestHigh = Math.max(zone.interTestHigh ?? bar.high, bar.high);
  }
  zone.entityVersion++;
  zone.versionIssuedAt = decisionAt;
};
