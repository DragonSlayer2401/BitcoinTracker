// Select one working timeframe for the whole path. Slower frames can supply levels
// and a contrary trend. All clocks are checked at issuance before reading a value.
const positive = (value) => Number.isFinite(value) && value > 0;
const timeBy = (value, cutoff) => Number.isSafeInteger(value) && value > 0 && value <= cutoff;
const sameSeries = (left, right) =>
  left &&
  right &&
  ['sourceId', 'instrument', 'currency', 'construction', 'recordingId', 'connectionId'].every(
    (key) => (left[key] ?? null) === (right[key] ?? null),
  );

const availableFrame = (frame, series, cutoff) => {
  const width = frame.intervalSeconds * 1000;
  const end = Math.floor(cutoff / width) * width;
  return (
    sameSeries(frame, series) &&
    frame.status === 'observed' &&
    timeBy(frame.availableAt, cutoff) &&
    timeBy(frame.endAt, frame.availableAt) &&
    (frame.endAt === end ||
      (frame.endAt === end - width && cutoff - end < Math.min(5000, width))) &&
    frame.consecutiveBars >= 7 &&
    frame.regime?.measurements &&
    frame.levels?.observedRange
  );
};

const readBoundaries = (frames, frame, observedRange, anchor, structure, cutoff) => {
  const sides = ['support', 'resistance'];
  return sides.map((role) => {
    const isSupport = role === 'support';
    const candidates = [];
    for (const parent of frames) {
      if (parent.intervalSeconds < frame.intervalSeconds) continue;
      for (const zone of parent.levels.zones) {
        if (
          zone.currentRole !== role ||
          !sameSeries(zone.source, parent) ||
          zone.source.provenance !== structure.provenance ||
          zone.source.intervalSeconds !== parent.intervalSeconds ||
          !timeBy(zone.versionIssuedAt, structure.decisionAt) ||
          !timeBy(zone.latestObservationAt, structure.decisionAt) ||
          zone.expiresAt <= cutoff ||
          !positive(zone.lower) ||
          !positive(zone.upper) ||
          zone.upper <= zone.lower ||
          (isSupport ? zone.lower > anchor : zone.upper < anchor)
        )
          continue;
        const distance = Math.max(0, isSupport ? anchor - zone.upper : zone.lower - anchor);
        candidates.push({ distance, zone, parent });
      }
    }
    candidates.sort(
      (left, right) =>
        left.distance - right.distance ||
        right.zone.touchCount - left.zone.touchCount ||
        left.parent.intervalSeconds - right.parent.intervalSeconds ||
        (left.zone.id < right.zone.id ? -1 : left.zone.id > right.zone.id ? 1 : 0),
    );
    const match = candidates[0];
    if (match) {
      const { zone, parent } = match;
      return {
        id: zone.id,
        version: zone.entityVersion,
        kind: 'zone',
        role,
        lower: zone.lower,
        upper: zone.upper,
        intervalSeconds: parent.intervalSeconds,
        availableAt: zone.versionIssuedAt,
        atr: zone.atr,
        strength: zone.strength.assessment,
        distinctTests: zone.touchCount,
        typicalRejectionAtr: zone.strength.typicalRejectionAtr,
        typicalTestSpacingMs: zone.strength.typicalTestSpacingMs,
        alignedHigherLevels: parent.levels.zoneConfluence
          .filter(
            (pair) =>
              pair.zoneId === zone.id &&
              pair.roleAgreement &&
              timeBy(pair.availableAt, structure.decisionAt),
          )
          .map((pair) => pair.higherZoneId),
        trendlineContact: Boolean(zone.context?.trendlineInteraction),
        evidence: [...zone.strength.strengthening, ...zone.strength.deterioration],
      };
    }
    const edge = isSupport ? observedRange.lower : observedRange.upper;
    return {
      id: JSON.stringify([
        'observed_range_edge',
        structure.provenance,
        frame.sourceId,
        frame.intervalSeconds,
        observedRange.startAt,
        observedRange.endAt,
        observedRange.availableAt,
        role,
      ]),
      version: 1,
      kind: 'observed_range_edge',
      role,
      lower: edge,
      upper: edge,
      intervalSeconds: frame.intervalSeconds,
      availableAt: observedRange.availableAt,
      atr: null,
      strength: 'unestablished',
      distinctTests: null,
      typicalRejectionAtr: null,
      typicalTestSpacingMs: null,
      alignedHigherLevels: [],
      trendlineContact: false,
      evidence: [],
    };
  });
};

const readFormation = (frame, cutoff, structure, anchor) => {
  const actionable = frame.formations.filter(
    (pattern) =>
      ['formed', 'confirmed'].includes(pattern.state) &&
      sameSeries(pattern.source, frame) &&
      pattern.source.provenance === structure.provenance &&
      pattern.intervalSeconds === frame.intervalSeconds &&
      timeBy(pattern.updatedAt, structure.decisionAt) &&
      timeBy(pattern.geometryIssuedAt, structure.decisionAt) &&
      pattern.expiresAt > cutoff,
  );
  actionable.sort(
    (a, b) =>
      Number(b.state === 'confirmed') - Number(a.state === 'confirmed') ||
      b.geometryQuality - a.geometryQuality ||
      b.updatedAt - a.updatedAt,
  );
  const relevant = actionable.filter((pattern) => {
    const side = pattern.breakDirection ?? pattern.bias;
    const objective = pattern.objectives[side];
    if (!positive(objective)) return false;
    const invalidation = pattern.state === 'confirmed' ? pattern.breakLevels : pattern.levels;
    if (side === 'bullish')
      return (
        objective > anchor &&
        anchor > (pattern.state === 'confirmed' ? invalidation.upper : invalidation.lower)
      );
    return (
      side === 'bearish' &&
      objective < anchor &&
      anchor < (pattern.state === 'confirmed' ? invalidation.lower : invalidation.upper)
    );
  });
  const winner = relevant[0];
  if (!winner) return null;
  const direction = winner.breakDirection ?? winner.bias;
  return {
    id: winner.id,
    version: winner.version,
    state: winner.state,
    type: winner.type,
    direction,
    objective: winner.objectives[direction],
    geometryQuality: winner.geometryQuality,
    lower: winner.levels.lower,
    upper: winner.levels.upper,
    availableAt: winner.updatedAt,
    competing: relevant.some(
      (pattern) =>
        pattern.state === winner.state &&
        (pattern.breakDirection ?? pattern.bias) ===
          (direction === 'bullish' ? 'bearish' : 'bullish'),
    ),
  };
};

export const getPricePathEvidence = (issue, structure) => {
  const cutoff = issue?.decisionAt;
  if (
    issue?.schemaVersion !== 'chart-price-forecast-v2' ||
    !timeBy(cutoff, cutoff) ||
    !['synthetic-fixture', 'original-recording'].includes(issue.provenance) ||
    !Array.isArray(issue.forecasts)
  )
    return { reason: 'invalid_price_issue' };
  const anchor = issue.anchor;
  if (
    !anchor ||
    !positive(anchor.price) ||
    !timeBy(anchor.availableAt, cutoff) ||
    !timeBy(anchor.eventAt, anchor.availableAt)
  )
    return { reason: 'missing_price_anchor' };
  const anchorWidth = issue.series?.construction === 'native-minutes' ? 60_000 : 1000;
  const expectedAnchor = Math.floor(cutoff / anchorWidth) * anchorWidth;
  const isCurrentAnchor =
    anchorWidth === 1000
      ? cutoff - anchor.eventAt <= 5000
      : anchor.eventAt === expectedAnchor ||
        (anchor.eventAt === expectedAnchor - anchorWidth && cutoff - expectedAnchor < 5000);
  if (!isCurrentAnchor) return { reason: 'stale_price_anchor' };
  if (
    structure?.schemaVersion !== 'technical-structure-v1' ||
    !sameSeries(issue.series, structure.series) ||
    issue.provenance !== structure.provenance ||
    !timeBy(structure.decisionAt, cutoff) ||
    !Array.isArray(structure.timeframes)
  )
    return { reason: 'missing_compatible_structure' };
  if (structure.priceInputReason) return { reason: structure.priceInputReason };
  const frames = structure.timeframes
    .filter(
      (frame) =>
        timeBy(frame.availableAt, structure.decisionAt) &&
        availableFrame(frame, issue.series, cutoff),
    )
    .sort((a, b) => a.intervalSeconds - b.intervalSeconds);
  // Prefer a one-minute regime to balance microstructure and round length. A
  // shorter warm series can issue during startup. A slow parent alone cannot.
  const frame =
    frames.findLast((entry) => entry.intervalSeconds <= 60) ??
    frames.find((entry) => entry.intervalSeconds <= 300);
  if (!frame) return { reason: 'insufficient_contiguous_price_history' };
  const { recent, prior } = frame.regime.measurements;
  const range = frame.levels.observedRange;
  if (
    !positive(range.lower) ||
    !positive(range.upper) ||
    range.upper < range.lower ||
    !timeBy(range.startAt, range.endAt) ||
    !timeBy(range.endAt, range.availableAt) ||
    !timeBy(range.availableAt, structure.decisionAt)
  )
    return { reason: 'invalid_observed_range' };
  const scale = recent.meanTrueRange / 2 + prior.meanTrueRange / 2;
  const observedRange = {
    lower: range.lower,
    upper: range.upper,
    startAt: range.startAt,
    endAt: range.endAt,
    availableAt: range.availableAt,
    barCount: range.barCount,
    intervalSeconds: frame.intervalSeconds,
  };
  const boundaries = readBoundaries(frames, frame, observedRange, anchor.price, structure, cutoff);
  const formation = readFormation(frame, cutoff, structure, anchor.price);
  // Existing terminal models estimate single-horizon returns. Only the underlying
  // chart assessment can inform this untrained, joint-path construction.
  const chart = issue.forecasts.find(
    (row) =>
      row.intervalSeconds === frame.intervalSeconds &&
      row.horizonSeconds >= 3 * frame.intervalSeconds,
  );
  const outlook = chart?.mode === 'trained' ? chart.modelEvidence?.chartOutlook : chart?.outlook;
  const parent = frames.find((entry) => entry.intervalSeconds > frame.intervalSeconds);
  return {
    reason: positive(scale) ? null : 'unavailable_movement_scale',
    observedRange,
    boundaries,
    formation,
    frameIntervalSeconds: frame.intervalSeconds,
    resolutionMs: frames[0].intervalSeconds * 1000,
    scale,
    frameEndAt: frame.endAt,
    frameAvailableAt: frame.availableAt,
    regime: frame.regime.direction,
    descriptors: [...frame.regime.descriptors],
    parentRegime: parent?.regime.direction ?? null,
    outlook: outlook ?? null,
    confirmation: chart?.confirmationStatus ?? null,
    projectionStrength: chart?.projectionStrength ?? null,
    recentMove: recent.move,
    chartEvidence: {
      horizonSeconds: chart?.horizonSeconds ?? null,
      marketRegime: chart?.marketRegime ?? null,
      relativeVolume: chart?.confirmations?.relativeVolume5To30 ?? null,
      supporting: [
        ...(chart?.modelEvidence?.chartEvidence?.supporting ?? chart?.supportingEvidence ?? []),
      ],
      contradicting: [
        ...(chart?.modelEvidence?.chartEvidence?.contradicting ??
          chart?.contradictoryEvidence ??
          []),
      ],
    },
  };
};
