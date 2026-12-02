// @ts-check
/** @typedef {{upper: number, lower: number}} PatternEdges */
/** A family nomination on one eligible closed bar. Prices are quote currency per BTC.
 * @typedef {{type: string, category: string, bias: string, stage: string, anchorAt: number,
 * geometryQuality: number, geometry: Record<string, number|string>, pivotIds: string[],
 * zoneIds?: string[], levels: PatternEdges, levelSlopes?: PatternEdges, objectiveDistance: number,
 * expiryBars: number, supportingEvidence: string[], conflictingEvidence: string[]}} PatternDescriptor */
const terminalStates = ['failed', 'invalidated', 'expired'];
export const isClosedPattern = (pattern) => terminalStates.includes(pattern.state);

const getObjectives = (pattern, { upper, lower }) => {
  const higher = upper + pattern.objectiveDistance;
  const lowerTarget = lower - pattern.objectiveDistance;
  return {
    bullish:
      pattern.bias !== 'bearish' && Number.isFinite(higher) && higher > upper ? higher : null,
    bearish:
      pattern.bias !== 'bullish' && lowerTarget > 0 && lowerTarget < lower ? lowerTarget : null,
  };
};

const hasObjectives = (pattern, objectives) =>
  (pattern.bias === 'bearish' || objectives.bullish !== null) &&
  (pattern.bias === 'bullish' || objectives.bearish !== null);

const addEvent = (pattern, state, reason, decisionAt, bar, levels = pattern.levels) => {
  const event = {
    state,
    reason,
    decisionAt,
    barEndAt: bar?.endAt ?? null,
    inputAvailableAt: bar?.availableAt ?? null,
    close: bar?.close ?? null,
    levels,
    objectives: getObjectives(pattern, levels),
    pivotIds: pattern.pivotIds,
  };
  return {
    ...pattern,
    state,
    updatedAt: decisionAt,
    transitions: [...pattern.transitions, event],
  };
};

/** @param {PatternDescriptor} descriptor */
export const openPattern = (
  descriptor,
  id,
  parentId,
  frame,
  bar,
  decisionAt,
  initialReason = 'geometry_detected',
) => {
  const pattern = {
    ...descriptor,
    id,
    parentId,
    intervalSeconds: frame.intervalSeconds,
    source: {
      provenance: bar.provenance,
      sourceId: frame.sourceId,
      instrument: frame.instrument,
      currency: frame.currency,
      construction: frame.construction,
      recordingId: frame.recordingId,
      connectionId: frame.connectionId,
    },
    firstDetectedAt: decisionAt,
    geometryEndAt: bar.endAt,
    geometryAvailableAt: bar.availableAt,
    geometryIssuedAt: decisionAt,
    expiresAt: bar.endAt + descriptor.expiryBars * frame.intervalSeconds * 1000,
    levelSlopes: descriptor.levelSlopes ?? { upper: 0, lower: 0 },
    zoneIds: descriptor.zoneIds ?? [],
    breakDirection: null,
    objectives: getObjectives(descriptor, descriptor.levels),
    transitions: [],
  };
  const reason = hasObjectives(pattern, pattern.objectives)
    ? initialReason
    : 'unrepresentable_objective';
  return addEvent(
    pattern,
    reason === 'geometry_detected' ? descriptor.stage : 'expired',
    reason,
    decisionAt,
    bar,
  );
};

export const getProjectedLevels = (pattern, endAt) => {
  const age = (endAt - pattern.geometryEndAt) / (pattern.intervalSeconds * 1000);
  const lower = pattern.levels.lower + pattern.levelSlopes.lower * age;
  const upper = pattern.levels.upper + pattern.levelSlopes.upper * age;
  return Number.isFinite(upper) && lower > 0 && lower < upper ? { upper, lower } : null;
};

const observeClose = (pattern, previousBar, bar, decisionAt, completesGeometry) => {
  if (bar.endAt > pattern.expiresAt)
    return addEvent(pattern, 'expired', 'exposure_elapsed', decisionAt, bar);
  const levels = getProjectedLevels(pattern, bar.endAt);
  const previousLevels = getProjectedLevels(pattern, bar.startAt);
  if (!levels || !previousLevels)
    return addEvent(pattern, 'expired', 'boundaries_converged', decisionAt, bar);
  const objectives = getObjectives(pattern, levels);
  if (pattern.state !== 'confirmed' && !hasObjectives(pattern, objectives))
    return addEvent(pattern, 'expired', 'unrepresentable_objective', decisionAt, bar, levels);
  // The issued geometry must precede the source close and its receipt. A return
  // after confirmation likewise needs a separately observable closing price.
  const knownAt = pattern.geometryIssuedAt;
  if (knownAt > bar.endAt || knownAt >= bar.barAvailableAt) return pattern;
  if (
    knownAt <= bar.startAt &&
    bar.open >= previousLevels.lower &&
    bar.open <= previousLevels.upper &&
    bar.low < Math.min(previousLevels.lower, levels.lower) &&
    bar.high > Math.max(previousLevels.upper, levels.upper)
  ) {
    pattern = addEvent(
      pattern,
      pattern.state,
      'both_edges_touched_order_unknown',
      decisionAt,
      bar,
      levels,
    );
  }
  if (pattern.state === 'confirmed') {
    const returned =
      pattern.breakDirection === 'bullish' ? bar.close <= levels.upper : bar.close >= levels.lower;
    return returned &&
      bar.barAvailableAt > pattern.breakAvailableAt &&
      bar.endAt >= pattern.breakAvailableAt
      ? addEvent(pattern, 'failed', 'close_returned_across_break', decisionAt, bar, levels)
      : pattern;
  }
  const side = bar.close > levels.upper ? 'bullish' : bar.close < levels.lower ? 'bearish' : null;
  if (!side) return pattern;
  if (pattern.bias !== 'neutral' && side !== pattern.bias)
    return addEvent(pattern, 'invalidated', 'adverse_close', decisionAt, bar, levels);
  if (previousBar.barAvailableAt > bar.endAt || previousBar.barAvailableAt >= bar.barAvailableAt)
    return pattern;
  const crossed =
    side === 'bullish'
      ? previousBar.close <= previousLevels.upper
      : previousBar.close >= previousLevels.lower;
  if (!crossed) return pattern;
  if (pattern.state !== 'formed' && completesGeometry) return pattern;
  if (pattern.state !== 'formed')
    return addEvent(pattern, 'invalidated', 'break_before_formation', decisionAt, bar, levels);
  return addEvent(
    {
      ...pattern,
      breakDirection: side,
      breakAvailableAt: bar.availableAt,
      breakEndAt: bar.endAt,
      breakLevels: levels,
      objectives,
    },
    'confirmed',
    'close_crossed_issued_boundary',
    decisionAt,
    bar,
    levels,
  );
};

const stageOrder = ['emerging', 'developing', 'formed'];

/** Evaluate frozen edges before considering geometry learned at this cutoff. */
export const advancePattern = (pattern, descriptor, context) => {
  const { bars, decisionAt, previousEndAt, revised, frame } = context;
  const latest = bars.at(-1);
  if (revised) return addEvent(pattern, 'invalidated', 'history_revised', decisionAt, latest);
  if (!latest || frame.startAt > previousEndAt)
    return addEvent(pattern, 'expired', 'history_interrupted', decisionAt, latest);
  // A rolling lookback may start exactly at the previous close.
  let previousBar = context.previousBar;
  for (const bar of bars) {
    if (bar.endAt <= previousEndAt) continue;
    pattern = observeClose(
      pattern,
      previousBar,
      bar,
      decisionAt,
      bar === latest && descriptor?.stage === 'formed',
    );
    if (isClosedPattern(pattern)) return pattern;
    previousBar = bar;
  }
  if (decisionAt >= pattern.expiresAt + frame.intervalSeconds * 1000)
    return addEvent(pattern, 'expired', 'exposure_elapsed', decisionAt, latest);
  if (pattern.state === 'confirmed' || latest.endAt <= previousEndAt) return pattern;
  if (!descriptor) {
    return stageOrder.indexOf(pattern.state) < 2
      ? addEvent(pattern, 'invalidated', 'incomplete_geometry_lost', decisionAt, latest)
      : pattern;
  }
  if (stageOrder.indexOf(descriptor.stage) < stageOrder.indexOf(pattern.state)) {
    // A disproved provisional swing cannot remain developing on an emerging seed.
    return pattern.state === 'formed'
      ? pattern
      : addEvent(pattern, 'invalidated', 'incomplete_geometry_lost', decisionAt, latest);
  }
  const extension = {
    ...pattern,
    ...descriptor,
    levelSlopes: descriptor.levelSlopes ?? { upper: 0, lower: 0 },
    geometryEndAt: latest.endAt,
    geometryAvailableAt: latest.availableAt,
    geometryIssuedAt: decisionAt,
    objectives: getObjectives(descriptor, descriptor.levels),
    updatedAt: decisionAt,
  };
  return descriptor.stage === pattern.state
    ? extension
    : addEvent(extension, descriptor.stage, 'geometry_advanced', decisionAt, latest);
};

export const describeFailedContinuation = (pattern) => {
  const failure = pattern.transitions.at(-1);
  const bias = pattern.breakDirection === 'bullish' ? 'bearish' : 'bullish';
  return {
    type: 'failed-continuation',
    category: 'reversal',
    bias,
    anchorAt: pattern.anchorAt,
    stage: 'formed',
    geometryQuality: pattern.geometryQuality,
    geometry: {
      originalType: pattern.type,
      failedBarEndAt: failure.barEndAt,
      returnClose: failure.close,
    },
    pivotIds: pattern.pivotIds,
    zoneIds: pattern.zoneIds,
    levels: failure.levels,
    objectiveDistance: failure.levels.upper - failure.levels.lower,
    expiryBars: pattern.expiryBars,
    supportingEvidence: ['confirmed_continuation_returned_across_break'],
    conflictingEvidence: ['original_continuation_break'],
  };
};
