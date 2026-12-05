import { ZONE_DETECTION as rules } from '../zoneDetection.config.js';
import { median } from './zoneGeometry.utils.js';

// Contact and reaction measurements describe the observed bars. No score here is a probability.
export const zoneEvidenceLimit = 24;
export const zoneInactivityBars = 180;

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
  keepId = false,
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
    const id = keepId
      ? zone.id
      : (superseded?.id ?? JSON.stringify(['structure-zone-v2', pivot.id, vintage]));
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
  zone.lastMeaningfulAt = bar.endAt;
  zone.totalAnchors++;
  appendZoneEvidence(zone.anchors, anchor);
  // The seed stays addressable after older reinforcing anchors leave the activity window.
  if (zone.pivotIds.length > zoneEvidenceLimit + 1) zone.pivotIds.splice(1, 1);
};

const clamp = (value, high = 1) => Math.max(0, Math.min(high, value));

// A pivot often confirms two bars AFTER the same touch already emitted a rejection.
// Coalesce those timestamps and contiguous candles before crediting either event.
const independentReactions = (zone) => {
  const duration = zone.source.intervalSeconds * 1000;
  const points = zone.pivotPoints.map((point) => ({
    start: point.time,
    end: point.time,
    reaction: point.reactionAtr,
    rejection: point.rejectionAtr,
  }));
  for (const test of zone.interactions.filter((episode) => episode.rejected)) {
    points.push({
      start: test.startAt,
      end: test.lastContactAt,
      reaction: test.reactionAtr,
      rejection: test.rejectionAtr ?? 0,
    });
  }
  for (const retest of zone.retestHistory) {
    points.push({
      start: retest.barStartAt,
      end: retest.barStartAt,
      reaction: retest.closeDistanceAtr ?? 0,
      rejection: retest.closeDistanceAtr ?? 0,
    });
  }
  const episodes = [];
  for (const point of points.sort((a, b) => a.start - b.start)) {
    const prior = episodes.at(-1);
    if (prior && point.start <= prior.end + duration) {
      prior.end = Math.max(prior.end, point.end);
      prior.reaction = Math.max(prior.reaction, point.reaction);
      prior.rejection = Math.max(prior.rejection, point.rejection);
    } else episodes.push({ ...point });
  }
  return episodes;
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
  if (
    older &&
    previous &&
    latest &&
    older.side === previous.side &&
    previous.side === latest.side
  ) {
    if (latest.elapsedSincePriorMs < previous.elapsedSincePriorMs)
      deterioration.push('shortening_test_intervals');
    const direction = latest.side === 'resistance' ? 1 : -1;
    if (
      direction * (latest.approachExtreme - previous.approachExtreme) > 0 &&
      direction * (previous.approachExtreme - older.approachExtreme) > 0
    )
      deterioration.push(
        latest.side === 'resistance' ? 'higher_lows_at_resistance' : 'lower_highs_at_support',
      );
  }
  if (zone.status === 'broken') deterioration.push('closing_break');
  if (zone.lifecycleState === 'role_reversed') strengthening.push('confirmed_role_reversal');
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
  const episodes = independentReactions(zone);
  const independentTouches = episodes.length;
  const prices = zone.pivotPoints.map((point) => point.price);
  const spread = Math.max(...prices) - Math.min(...prices);
  const width = zone.upper - zone.lower;
  const barsSinceEvidence = Math.max(
    0,
    (endAt - zone.lastMeaningfulAt) / (zone.source.intervalSeconds * 1000),
  );
  const components = {
    touches: Math.min(24, independentTouches * 6),
    reaction: Math.round(
      16 * clamp((median(episodes.map((episode) => episode.reaction)) ?? 0) / 2),
    ),
    rejection: Math.round(12 * clamp(median(episodes.map((episode) => episode.rejection)) ?? 0)),
    consistency:
      independentTouches > 1 ? Math.round(12 * clamp(1 - spread / zone.maximumWidth)) : 0,
    recency: Math.round(12 * clamp(1 - barsSinceEvidence / zoneInactivityBars)),
    retests: Math.min(8, 4 * zone.retestCount),
    roleReversal: zone.lifecycleState === 'role_reversed' ? 6 : 0,
    width: Math.round(10 * clamp(1 - width / zone.atr)),
    violations: -Math.min(28, zone.breakCount * 3 + zone.unrespectedBreaks * 5),
  };
  return {
    score: clamp(
      Object.values(components).reduce((sum, value) => sum + value, 0),
      100,
    ),
    components,
    independentTouches,
    assessment,
    strengthening,
    deterioration,
    typicalRejectionAtr: median(reactions),
    typicalTestSpacingMs: median(
      tests.map((test) => test.elapsedSincePriorMs).filter(Number.isFinite),
    ),
    barsSinceEvidence,
    retainedTests: tests.length,
    distinctTests: zone.touchCount,
    structuralSignificance: zone.totalAnchors > 1 ? 'clustered_anchors' : zone.originalAnchor.basis,
    rejectedTests: zone.rejectionCount,
    failedBreaks: zone.breakoutHistory.filter((event) => event.type.startsWith('failed-')).length,
  };
};

/** Observe the closes between distinct tests. An OHLC bar cannot order both intrabar extrema. */
const updateZoneInteractions = (zone, events, bar, relativeVolume, decisionAt) => {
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
        lastContactAt: bar.startAt,
        side: event.side,
        observedAt: event.observedAt,
        decisionAt,
        elapsedSincePriorMs: previous ? bar.startAt - previous.startAt : null,
        approachExtreme:
          (event.side === 'resistance' ? zone.interTestLow : zone.interTestHigh) ??
          (event.side === 'resistance' ? bar.low : bar.high),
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
      previous.rejectionAtr = Math.max(
        0,
        event.side === 'resistance'
          ? (event.upper - bar.close) / zone.atr
          : (bar.close - event.lower) / zone.atr,
      );
      zone.lastMeaningfulAt = bar.endAt;
      previous.rejectionRelativeVolume = relativeVolume;
      previous.closeDistanceAtr = event.closeDistanceAtr;
      previous.wickPenetrationAtr = event.wickPenetrationAtr;
    } else if (['breakout', 'breakdown'].includes(event.type)) {
      appendZoneEvidence(zone.breakoutHistory, interaction);
    } else if (event.type === 'retest') {
      zone.lastMeaningfulAt = bar.endAt;
      appendZoneEvidence(zone.retestHistory, interaction);
    } else if (['failed-breakout', 'failed-breakdown', 'acceptance'].includes(event.type)) {
      appendZoneEvidence(zone.breakoutHistory, interaction);
    }
    zone.lastEvidenceAt = bar.endAt;
    zone.expiresAt = bar.endAt + zoneInactivityBars * duration;
  }
  const current = zone.interactions.at(-1);
  if (current && !current.finished) {
    if (
      bar.high >= zone.lower &&
      bar.low <= zone.upper &&
      current.lastContactAt + duration >= bar.startAt
    )
      current.lastContactAt = bar.startAt;
    const away = current.side === 'resistance' ? zone.lower - bar.close : bar.close - zone.upper;
    const reaction = Math.max(current.reactionAtr, away / zone.atr);
    if (Number.isFinite(reaction)) current.reactionAtr = reaction;
    if (zone.status !== 'active' || zone.currentRole !== current.side) current.finished = true;
  }
  if (zone.firstObservableAt <= bar.startAt) {
    zone.interTestLow = Math.min(zone.interTestLow ?? bar.low, bar.low);
    zone.interTestHigh = Math.max(zone.interTestHigh ?? bar.high, bar.high);
  }
  zone.entityVersion++;
  zone.versionIssuedAt = decisionAt;
};

const volumeRelativeToHistory = (bars, index) => {
  const bar = bars[index];
  if (bar.volume == null || index < 5) return null;
  const previous = bars.slice(Math.max(0, index - 20), index);
  if (previous.some((row) => row.volumeUnit !== bar.volumeUnit || row.volume == null)) return null;
  const mean = previous.reduce((value, row, i) => value + (row.volume - value) / (i + 1), 0);
  return mean > 0 && Number.isFinite(bar.volume / mean) ? bar.volume / mean : null;
};

export const updateZoneEvidence = (states, events, bars, index, decisionAt) => {
  const byZone = new Map();
  for (const event of events) {
    if (!byZone.has(event.zoneId)) byZone.set(event.zoneId, []);
    byZone.get(event.zoneId).push(event);
  }
  const relativeVolume = volumeRelativeToHistory(bars, index);
  for (const { zone } of states)
    updateZoneInteractions(
      zone,
      byZone.get(zone.id) ?? [],
      bars[index],
      relativeVolume,
      decisionAt,
    );
};

const describeClassification = (zone, endAt) => {
  const strength = describeZoneStrength(zone, endAt);
  const confirmationStatus = strength.independentTouches >= 2 ? 'confirmed' : 'provisional';
  const classification = zone.currentRole ?? zone.status;
  let classificationReason;
  if (classification === 'invalidated')
    classificationReason =
      zone.invalidationReason ??
      'Price repeatedly closed through this band without a meaningful rejection.';
  else if (classification === 'broken')
    classificationReason =
      'A close breached the defended edge. A later acceptance or held retest can establish the opposite role.';
  else if (zone.lifecycleState === 'role_reversed')
    classificationReason = 'After a closing break, price accepted the opposite side of the band.';
  else if (confirmationStatus === 'confirmed')
    classificationReason = 'Independent price reactions respected this cluster of pivot prices.';
  else classificationReason = 'One meaningful reaction established a provisional level.';
  return { ...zone, strength, classification, confirmationStatus, classificationReason };
};

const intersects = (left, right) => left.lower <= right.upper && left.upper >= right.lower;

const contestedZone = (left, right) => {
  const lower = Math.max(left.lower, right.lower);
  const upper = Math.min(left.upper, right.upper);
  const members = [left, right].sort((a, b) => a.id.localeCompare(b.id));
  const latest = left.versionIssuedAt >= right.versionIssuedAt ? left : right;
  const geometryKnownAt = Math.max(left.geometryKnownAt, right.geometryKnownAt);
  const roleKnownAt = Math.max(left.roleKnownAt, right.roleKnownAt);
  const observedAt = Math.max(geometryKnownAt, roleKnownAt);
  // Only the intersection has evidence for BOTH roles. Keep the source intervals
  // and actual pivots so a chart can explain how the contested band was derived.
  return {
    ...latest,
    id: JSON.stringify(['contested', ...members.map((zone) => zone.id)]),
    memberZoneIds: members.map((zone) => zone.id),
    memberBounds: members.map(({ id, lower, upper, currentRole }) => ({
      id,
      lower,
      upper,
      role: currentRole,
    })),
    entityVersion: left.entityVersion + right.entityVersion,
    currentRole: null,
    lifecycleState: 'contested',
    classification: 'contested',
    lower,
    upper,
    center: lower / 2 + upper / 2,
    geometryKnownAt,
    roleKnownAt,
    firstObservableAt: observedAt,
    detectedAt: Math.max(observedAt, left.detectedAt, right.detectedAt),
    confirmationStatus: members.every((zone) => zone.confirmationStatus === 'confirmed')
      ? 'confirmed'
      : 'provisional',
    classificationReason:
      'Opposing price reactions overlap here and neither side dominates. The score and touch count describe the stronger participant.',
    anchors: members.flatMap((zone) => zone.anchors),
    pivotPoints: members.flatMap((zone) => zone.pivotPoints),
    pivotIds: members.flatMap((zone) => zone.pivotIds),
    totalAnchors: left.totalAnchors + right.totalAnchors,
    // The stronger participant describes this area; the two sides never add votes.
    strength: left.strength.score >= right.strength.score ? left.strength : right.strength,
  };
};

export const classifyStructureZones = (states, endAt) => {
  const zones = states.map(({ zone }) => describeClassification(zone, endAt));
  const directional = zones
    .filter((zone) => zone.currentRole)
    .sort((a, b) => b.strength.score - a.strength.score);
  const suppressed = new Set();
  const contested = [];
  // Suppress clearly weaker opposing evidence first. Equal-strength pairs, including
  // completely contained intervals, neutralize both sources at their common prices.
  for (const strong of directional) {
    if (suppressed.has(strong.id)) continue;
    for (const weak of directional) {
      if (
        strong.currentRole !== weak.currentRole &&
        intersects(strong, weak) &&
        strong.strength.score - weak.strength.score >= rules.dominancePoints
      )
        suppressed.add(weak.id);
    }
  }
  const remaining = directional.filter((zone) => !suppressed.has(zone.id));
  for (let i = 0; i < remaining.length; i++) {
    const left = remaining[i];
    for (const right of remaining.slice(i + 1)) {
      if (left.currentRole === right.currentRole || !intersects(left, right)) continue;
      suppressed.add(left.id);
      suppressed.add(right.id);
      contested.push(contestedZone(left, right));
    }
  }
  return [...zones.filter((zone) => !suppressed.has(zone.id)), ...contested];
};
