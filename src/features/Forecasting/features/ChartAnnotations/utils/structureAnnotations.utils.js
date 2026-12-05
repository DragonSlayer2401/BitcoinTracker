import { matchesAnnotationSeries } from './chartAnnotationContract.utils';

const known = (time, cutoff) => Number.isSafeInteger(time) && time > 0 && time <= cutoff;
const positive = (price) => Number.isFinite(price) && price > 0;
const band = (from, to, lower, upper) => ({
  type: 'band',
  points: [
    { time: from, lower, upper },
    { time: to, lower, upper },
  ],
});
const point = (time, price) => ({ type: 'point', points: [{ time, price }] });
const validAnchor = (anchor, cutoff) =>
  anchor &&
  typeof anchor.id === 'string' &&
  positive(anchor.price) &&
  known(anchor.time, anchor.confirmedAt) &&
  known(anchor.confirmedAt, cutoff) &&
  (anchor.geometryAnchors ?? []).every(
    (row) =>
      positive(row.price) &&
      known(row.time, row.availableAt) &&
      known(row.availableAt, anchor.confirmedAt),
  );

const zoneLabels = {
  support: 'Support zone',
  resistance: 'Resistance zone',
  contested: 'Contested zone',
  broken: 'Broken zone',
  invalidated: 'Invalidated zone',
  expired: 'Expired zone',
};

const getZonePivots = (zone) => {
  const fitted =
    zone.pivotPoints ??
    [zone.originalAnchor, ...zone.anchors].flatMap((anchor) =>
      anchor.geometryAnchors?.length ? anchor.geometryAnchors : [anchor],
    );
  if (
    !Array.isArray(fitted) ||
    !fitted.length ||
    !fitted.every((p) => known(p?.time, zone.versionIssuedAt) && positive(p.price))
  )
    return null;
  const points = new Map(fitted.map(({ time, price }) => [time + '/' + price, { time, price }]));
  return [...points.values()].sort((a, b) => a.time - b.time);
};

const getZoneAnnotation = (zone, frame, provenance, cutoff, paths) => {
  const { source, detectedAt, originalAnchor, versionIssuedAt, retiredAt } = zone;
  const availableAt = retiredAt ?? versionIssuedAt;
  if (
    !matchesAnnotationSeries(source, frame) ||
    source.provenance !== provenance ||
    source.intervalSeconds !== frame.intervalSeconds ||
    !known(detectedAt, versionIssuedAt) ||
    !known(versionIssuedAt, availableAt) ||
    !known(availableAt, cutoff) ||
    !known(zone.latestObservationAt, versionIssuedAt) ||
    !validAnchor(originalAnchor, detectedAt) ||
    !Array.isArray(zone.anchors) ||
    !zone.anchors.every((anchor) => validAnchor(anchor, versionIssuedAt)) ||
    !positive(zone.lower) ||
    !positive(zone.upper) ||
    zone.lower > zone.upper ||
    (zone.lower === zone.upper && zone.classification !== 'contested')
  )
    return null;
  const classification =
    zone.classification ?? (retiredAt ? zone.lifecycleState : (zone.currentRole ?? zone.status));
  const label = zoneLabels[classification];
  const pivots = getZonePivots(zone);
  if (!label || !pivots) return null;
  const supporting =
    (classification === 'support' || classification === 'resistance') &&
    paths?.boundaries?.some(
      (boundary) =>
        boundary.kind === 'zone' &&
        boundary.id === zone.id &&
        boundary.version === zone.entityVersion &&
        boundary.role === zone.currentRole &&
        boundary.lower === zone.lower &&
        boundary.upper === zone.upper,
    );
  return {
    entityId: zone.id,
    entityVersion: zone.entityVersion,
    intervalSeconds: frame.intervalSeconds,
    kind: 'price-zone',
    basis: 'observed',
    state: zone.lifecycleState,
    detectedAt,
    availableAt,
    relevance: supporting ? 'supporting' : 'context',
    ...(supporting && {
      links: { forecastIssuedAt: paths.decisionAt, pricePathIssueId: paths.id },
    }),
    geometry: {
      // The rectangle spans the observed reactions. Its separate issue clock
      // gates the entire shape, including on the first batched history receipt.
      ...band(pivots[0].time, availableAt, zone.lower, zone.upper),
      pivots,
    },
    label,
    explanation:
      zone.classificationReason ?? 'The detector recorded this band from observed price reactions.',
    evidence: {
      originalAnchor,
      anchors: zone.anchors,
      classification,
      confirmationStatus: zone.confirmationStatus,
      originalRole: zone.side,
      currentRole: zone.currentRole,
      strength: zone.strength,
      totalAnchors: zone.totalAnchors,
      breakCount: zone.breakCount,
      retestCount: zone.retestCount,
      retirementReason: zone.reason ?? null,
    },
  };
};

const eventLabels = {
  touch: 'Zone test',
  breakout: 'Breakout',
  breakdown: 'Breakdown',
  'failed-breakout': 'Failed breakout',
  'failed-breakdown': 'Failed breakdown',
  retest: 'Successful retest',
  acceptance: 'Opposite role accepted',
  invalidation: 'Zone invalidated',
  'candidate-liquidity-sweep': 'Possible liquidity sweep',
  'ambiguous-order': 'Unknown intrabar order',
};

const getZoneEvent = (event, zone, frame, cutoff) => {
  if (
    !zone ||
    !known(event.barStartAt, event.barEndAt) ||
    !known(event.barEndAt, event.observedAt) ||
    !known(event.observedAt, cutoff) ||
    !positive(event.close) ||
    !positive(event.lower) ||
    !positive(event.upper) ||
    event.upper < event.lower
  )
    return null;
  const rejection = ['rejection', 'repeated-rejection'].includes(event.type);
  let label = eventLabels[event.type];
  if (rejection) {
    const action = event.side === 'support' ? 'Support bounce' : 'Resistance rejection';
    label = event.type === 'repeated-rejection' ? 'Repeated ' + action.toLowerCase() : action;
  }
  if (!label) return null;
  // Legacy checkpoint events may carry only a candle receipt. The enclosing
  // snapshot establishes they were issued by its own cutoff.
  const issuedAt = event.decisionAt;
  const availableAt = issuedAt ?? cutoff;
  if (
    !known(zone.detectedAt, availableAt) ||
    !known(event.observedAt, availableAt) ||
    !known(availableAt, cutoff)
  )
    return null;
  return {
    entityId: event.id,
    groupId: zone.entityId,
    intervalSeconds: frame.intervalSeconds,
    kind: 'event-marker',
    basis: 'observed',
    state: event.type,
    detectedAt: availableAt,
    availableAt,
    ...(issuedAt == null && { availabilityBasis: 'structure-snapshot' }),
    geometry: point(event.barEndAt, event.close),
    label,
    explanation:
      label + ' at the ' + event.side + ' band. The marker locates the close of the observed bar.',
    evidence: {
      barStartAt: event.barStartAt,
      barEndAt: event.barEndAt,
      observedAt: event.observedAt,
      lower: event.lower,
      upper: event.upper,
      close: event.close,
      closeDistanceAtr: event.closeDistanceAtr,
      wickPenetrationAtr: event.wickPenetrationAtr,
      retestDepthAtr: event.retestDepthAtr ?? null,
    },
    links: { zoneId: event.zoneId, seedPivotId: event.seedPivotId, breakId: event.breakId ?? null },
  };
};

const swingLabel = {
  HH: 'Higher high',
  LH: 'Lower high',
  HL: 'Higher low',
  LL: 'Lower low',
  EH: 'Equal high',
  EL: 'Equal low',
};
const getSwingAnnotation = (pivot, sequence, frame, cutoff) => {
  if (
    !positive(pivot.price) ||
    !known(pivot.pivotAt, pivot.barEndAt) ||
    !known(pivot.barEndAt, pivot.firstObservableAt) ||
    !known(pivot.firstObservableAt, cutoff)
  )
    return null;
  const statusAt = {
    confirmed: pivot.confirmedAt,
    invalidated: pivot.invalidatedAt,
    provisional: pivot.firstObservableAt,
  }[pivot.status];
  if (!known(pivot.firstObservableAt, statusAt) || !known(statusAt, cutoff)) return null;
  const step =
    pivot.status === 'confirmed' &&
    sequence?.kind === pivot.kind &&
    sequence.price === pivot.price &&
    known(pivot.confirmedAt, sequence.observedAt) &&
    known(sequence.observedAt, cutoff)
      ? sequence
      : null;
  const label = swingLabel[step?.label];
  return {
    entityId: pivot.id,
    intervalSeconds: frame.intervalSeconds,
    kind: 'swing-marker',
    availabilityBasis: 'structure-snapshot',
    detectedAt: cutoff,
    availableAt: cutoff,
    basis: 'observed',
    state: pivot.status,
    geometry: point(pivot.pivotAt, pivot.price),
    label: label ? step.label + ' · ' + label : pivot.status + ' swing ' + pivot.kind,
    explanation: label
      ? label + ' compared with the preceding confirmed ' + pivot.kind + '.'
      : 'This ' + pivot.kind + ' is ' + pivot.status + ' under the detector’s two-bar wing rule.',
    evidence: {
      kind: pivot.kind,
      firstObservableAt: pivot.firstObservableAt,
      sequenceObservedAt: step?.observedAt ?? null,
      barEndAt: pivot.barEndAt,
      withinBarOrder: pivot.withinBarOrder,
      confirmedAt: pivot.confirmedAt,
      invalidatedAt: pivot.invalidatedAt,
      sequence: step?.label ?? null,
      previousPrice: step?.previousPrice ?? null,
    },
    links: { previousPivotId: step?.previousPivotId ?? null },
  };
};

// The detector fitted each rail in bar-index space. Evaluate its own equation
// only across its observed pivot span; neither endpoint is an observed trade.
const getFittedLine = (fit, pivots, frame, cutoff) => {
  if (
    !fit ||
    !known(fit.observedAt, cutoff) ||
    !Number.isFinite(fit.slopePerBar) ||
    !Array.isArray(fit.pivotIds) ||
    fit.pivotIds.length < 2
  )
    return null;
  const anchors = fit.pivotIds.map((id) => pivots.get(id));
  if (
    anchors.some(
      (pivot) =>
        !pivot || pivot.status !== 'confirmed' || !known(pivot.confirmedAt, fit.observedAt),
    )
  )
    return null;
  const first = anchors[0],
    last = anchors.at(-1);
  if (
    last.barIndex !== fit.anchorBarIndex ||
    !positive(fit.anchorPrice) ||
    first.barIndex >= last.barIndex ||
    last.pivotAt - first.pivotAt !== (last.barIndex - first.barIndex) * frame.intervalSeconds * 1000
  )
    return null;
  const firstPrice = fit.anchorPrice + fit.slopePerBar * (first.barIndex - fit.anchorBarIndex);
  if (!positive(firstPrice)) return null;
  return {
    type: 'line',
    points: [
      { time: first.pivotAt, price: firstPrice },
      { time: last.pivotAt, price: fit.anchorPrice },
    ],
  };
};

const getSwingGeometry = (frame, cutoff) => {
  const swings = frame.swings;
  if (!swings) return [];
  const sequences = new Map(swings.sequences.map((step) => [step.pivotId, step]));
  const pivots = new Map();
  const annotations = [];
  for (const pivot of swings.pivots) {
    const annotation = getSwingAnnotation(pivot, sequences.get(pivot.id), frame, cutoff);
    if (!annotation) continue;
    annotations.push(annotation);
    pivots.set(pivot.id, pivot);
  }
  for (const event of swings.breaks) {
    const pivot = pivots.get(event.pivotId);
    if (
      pivot?.status !== 'confirmed' ||
      pivot.price !== event.level ||
      pivot.confirmedAt !== event.levelConfirmedAt ||
      !known(event.barEndAt, event.observedAt) ||
      !known(event.observedAt, cutoff) ||
      !positive(event.close)
    )
      continue;
    const change = event.kind === 'change-of-character';
    annotations.push({
      entityId: event.id,
      groupId: pivot.id,
      kind: 'event-marker',
      intervalSeconds: frame.intervalSeconds,
      basis: 'observed',
      state: event.kind,
      direction: event.direction,
      availabilityBasis: 'structure-snapshot',
      detectedAt: cutoff,
      availableAt: cutoff,
      label: change ? 'CHoCH · Change of character' : 'BOS · Break of structure',
      explanation:
        'The bar closed ' +
        (event.direction === 'bullish' ? 'above' : 'below') +
        ' the confirmed swing level' +
        (change ? ', reversing the previous structural direction.' : '.'),
      geometry: point(event.barEndAt, event.close),
      evidence: {
        level: event.level,
        observedAt: event.observedAt,
        levelConfirmedAt: event.levelConfirmedAt,
        barStartAt: event.barStartAt,
        previousDirection: event.previousDirection,
      },
      links: { pivotId: pivot.id },
    });
  }
  for (const role of ['support', 'resistance']) {
    for (const kind of ['trendline', 'channel']) {
      const fit = (kind === 'trendline' ? swings.trendlines : swings.channel)?.[role];
      const geometry = getFittedLine(fit, pivots, frame, cutoff);
      if (!geometry) continue;
      annotations.push({
        entityId: kind === 'channel' ? 'swing-channel' : 'swing-trendline-' + role,
        part: role,
        kind,
        intervalSeconds: frame.intervalSeconds,
        basis: 'observed',
        state: 'fitted',
        availabilityBasis: 'structure-snapshot',
        detectedAt: cutoff,
        availableAt: cutoff,
        geometry,
        label:
          (role === 'support' ? 'Support' : 'Resistance') +
          (kind === 'channel' ? ' channel rail' : ' trendline'),
        explanation:
          kind === 'channel'
            ? 'The detector fitted parallel rails to overlapping groups of confirmed highs and lows.'
            : 'The detector fitted this line to the recent confirmed ' +
              (role === 'support' ? 'lows.' : 'highs.'),
        evidence: {
          observedAt: fit.observedAt,
          slopePerBar: fit.slopePerBar,
          rootMeanSquareError: fit.rootMeanSquareError,
        },
        links: { pivotIds: fit.pivotIds },
      });
    }
  }
  return annotations;
};

export const getStructureAnnotations = ({
  issue,
  structure,
  pricePaths,
  asOf,
  series,
  provenance,
}) => {
  if (
    issue?.schemaVersion !== 'chart-price-forecast-v2' ||
    structure?.schemaVersion !== 'technical-structure-v1' ||
    !known(issue.decisionAt, asOf) ||
    !known(structure.decisionAt, issue.decisionAt) ||
    structure.provenance !== provenance ||
    issue.provenance !== provenance ||
    !matchesAnnotationSeries(series, structure.series) ||
    !matchesAnnotationSeries(series, issue.series)
  )
    return [];
  const cutoff = structure.decisionAt;
  const paths =
    pricePaths?.schemaVersion === 'technical-price-paths-v1' &&
    pricePaths.decisionAt === issue.decisionAt &&
    pricePaths.structureAt === cutoff &&
    pricePaths.provenance === provenance &&
    matchesAnnotationSeries(pricePaths.series, series)
      ? pricePaths
      : null;
  const annotations = [];
  for (const frame of structure.timeframes) {
    if (
      !matchesAnnotationSeries(frame, series) ||
      !frame.levels ||
      !Number.isSafeInteger(frame.intervalSeconds) ||
      frame.intervalSeconds <= 0
    )
      continue;
    // An amended seed may retain its ID. Snapshot the active replacement, or
    // the last retirement if the band has disappeared from the active set.
    const zones = new Map();
    const latestZones = new Map(
      [...frame.levels.retiredZones, ...frame.levels.zones].map((zone) => [zone.id, zone]),
    );
    const events = new Map(
      frame.levels.zoneEvents.map((event, index) => [
        event.id,
        { ...event, decisionAt: frame.levels.zoneEventIssuedAt?.[index] },
      ]),
    );
    for (const zone of latestZones.values()) {
      const annotation = getZoneAnnotation(zone, frame, provenance, cutoff, paths);
      if (!annotation) continue;
      zones.set(zone.id, annotation);
      // Per-zone retained breaks and retests can outlive the shared event buffer.
      for (const event of [...zone.breakoutHistory, ...zone.retestHistory]) {
        if (event.zoneId === zone.id) events.set(event.id, event);
      }
    }
    annotations.push(...zones.values());
    for (const event of events.values()) {
      const annotation = getZoneEvent(event, zones.get(event.zoneId), frame, cutoff);
      if (annotation) annotations.push(annotation);
    }
    if (
      frame.status !== 'observed' ||
      !known(frame.endAt, frame.availableAt) ||
      !known(frame.availableAt, cutoff)
    )
      continue;
    annotations.push(...getSwingGeometry(frame, cutoff));
    const range = frame.levels.observedRange;
    if (
      !range ||
      !known(range.startAt, range.endAt) ||
      !known(range.endAt, range.availableAt) ||
      !known(range.availableAt, cutoff) ||
      !positive(range.lower) ||
      !positive(range.upper) ||
      range.upper < range.lower
    )
      continue;
    const used = paths?.observedRange;
    const supporting =
      used?.intervalSeconds === frame.intervalSeconds &&
      used.startAt === range.startAt &&
      used.endAt === range.endAt &&
      used.lower === range.lower &&
      used.upper === range.upper;
    annotations.push({
      entityId: 'observed-range',
      kind: 'observed-range',
      intervalSeconds: frame.intervalSeconds,
      basis: 'observed',
      availabilityBasis: 'structure-snapshot',
      detectedAt: cutoff,
      availableAt: cutoff,
      state: 'observed',
      relevance: supporting ? 'supporting' : 'context',
      ...(supporting && {
        links: { forecastIssuedAt: paths.decisionAt, pricePathIssueId: paths.id },
      }),
      label: 'Observed trading range',
      explanation: 'Lowest low and highest high across ' + range.barCount + ' completed bars.',
      geometry: band(range.startAt, range.endAt, range.lower, range.upper),
      evidence: { barCount: range.barCount, pricesAvailableAt: range.availableAt },
    });
  }
  return annotations;
};
