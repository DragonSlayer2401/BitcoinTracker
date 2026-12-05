import { assessChartConfirmation } from './chartConfirmation.utils.js';
import { ZONE_PREDICTION } from '../zoneDetection.config.js';
import { getProjectedLevels } from './patternLifecycle.utils.js';
import {
  getZoneReaction,
  getPatternZone,
  hasRejectionZone,
  isDirectionalZone,
  isZoneRejection,
  isNearContestedZone,
  zoneRelevance,
} from './zonePrediction.utils.js';

const stages = ['emerging', 'developing', 'formed', 'confirmed'];
const directional = (side) => side === 'bullish' || side === 'bearish';
const signOf = (side) => (side === 'bullish' ? 1 : side === 'bearish' ? -1 : 0);
const isPrice = (price) => Number.isFinite(price) && price > 0;
const sameChart = (left, right) =>
  ['sourceId', 'instrument', 'currency', 'construction', 'recordingId', 'connectionId'].every(
    (key) => left[key] === right[key],
  );
const biasOf = (pattern) => pattern.breakDirection ?? pattern.bias;
const sortedPrices = (prices, anchor) =>
  [...new Set(prices.filter(isPrice))].sort(
    (a, b) => Math.abs(a - anchor) - Math.abs(b - anchor) || a - b,
  );

// A structural setup owns the thesis. Single candles describe its latest bar.
// An unbroken compression only supplies a range even if its last candle has a side.
const patternPriority = (pattern) => {
  if (pattern.type === 'failed-continuation') return 5;
  if (pattern.category === 'candlestick') return directional(biasOf(pattern)) ? 1 : 0;
  if (pattern.state === 'confirmed') return 4;
  return directional(biasOf(pattern)) ? 3 : 2;
};

const selectPatterns = (formations, frame, cutoff) => {
  const active = formations.filter(
    (item) =>
      item.intervalSeconds === frame.intervalSeconds &&
      sameChart(item.source, frame) &&
      hasRejectionZone(item, frame.levels) &&
      stages.includes(item.state) &&
      item.geometryIssuedAt <= cutoff &&
      item.expiresAt > cutoff,
  );
  // A flag detector describes its pullback as a channel over the very same
  // boundary pivots. The prior pole distinguishes the full formation.
  const flags = active.filter((item) => item.type === 'bull-flag' || item.type === 'bear-flag');
  const independent = active.filter((item) => {
    if (!['rising-channel', 'falling-channel'].includes(item.type) || item.state === 'confirmed')
      return true;
    return !flags.some(
      (flag) =>
        flag.anchorAt === item.anchorAt &&
        flag.pivotIds.length === item.pivotIds.length &&
        flag.pivotIds.every((id, index) => id === item.pivotIds[index]),
    );
  });
  const patterns = independent.toSorted(
    (a, b) =>
      patternPriority(b) - patternPriority(a) ||
      stages.indexOf(b.state) - stages.indexOf(a.state) ||
      b.geometryQuality - a.geometryQuality ||
      b.updatedAt - a.updatedAt ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const primary = patterns[0] ?? null;
  // Shared boundaries often nominate several names. Only an equally advanced
  // opposite thesis can contest this selection; overlapping names never add weight.
  const rival =
    primary && directional(biasOf(primary))
      ? patterns.find(
          (other) =>
            directional(biasOf(other)) &&
            biasOf(other) !== biasOf(primary) &&
            other.state === primary.state &&
            patternPriority(other) === patternPriority(primary),
        )
      : null;
  return { primary, rival };
};

const getPriceAction = (frame, price, decisionAt) => {
  const events = (frame.levels?.zoneEvents ?? []).filter((event) => event.barEndAt === frame.endAt);
  const reactions = (frame.levels?.zones ?? [])
    .map((zone) => getZoneReaction(zone, events, frame.endAt, price, decisionAt))
    .filter(Boolean)
    .sort((left, right) => right.weight - left.weight);
  const strongest = reactions[0];
  // Repeated events at one boundary and overlapping correlated levels cannot add votes.
  const zone = strongest && {
    ...strongest,
    side: reactions.some((reaction) => reaction.side !== strongest.side)
      ? 'uncertain'
      : strongest.side,
  };
  const swingBreak = frame.swings?.breaks.findLast(
    (event) => event.barIndex === frame.consecutiveBars - 1 && event.kind === 'change-of-character',
  );
  if (!swingBreak || zone?.side === swingBreak.direction || zone?.event.type.startsWith('failed-'))
    return zone;
  const event = {
    type: swingBreak.kind,
    side: 'swing',
  };
  return {
    event,
    lower: swingBreak.level,
    upper: swingBreak.level,
    side: zone && zone.side !== swingBreak.direction ? 'uncertain' : swingBreak.direction,
  };
};

const collectLevels = (frames, anchor) => {
  const support = [];
  const resistance = [];
  for (const frame of frames) {
    const boundary = frame.regime?.retracementBoundary;
    if (boundary && !boundary.breach && isPrice(boundary.price)) {
      if (frame.regime.direction === 'bullish' && boundary.price <= anchor)
        support.push(boundary.price);
      if (frame.regime.direction === 'bearish' && boundary.price >= anchor)
        resistance.push(boundary.price);
    }
    for (const zone of frame.levels?.zones ?? []) {
      if (!isDirectionalZone(zone)) continue;
      const floor = zone.currentRole === 'support';
      if (floor && zone.lower <= anchor)
        support.push(zone.upper <= anchor ? zone.upper : zone.lower);
      if (!floor && zone.upper >= anchor)
        resistance.push(zone.lower >= anchor ? zone.lower : zone.upper);
    }
  }
  return { support: sortedPrices(support, anchor), resistance: sortedPrices(resistance, anchor) };
};

const regimeName = (regime) => {
  const descriptors = regime?.descriptors ?? [];
  return (
    [
      'possible-reversal',
      'exhaustion',
      'conflicting',
      'strong-bullish',
      'strong-bearish',
      'compression',
      'consolidation',
      'weak-bullish',
      'weak-bearish',
    ].find((item) => descriptors.includes(item)) ??
    regime?.direction ??
    'uncertain'
  );
};

const getParentViews = (charts, cutoff, anchor) =>
  charts.flatMap(({ frame, formations }) => {
    const { regime, intervalSeconds } = frame;
    const views = [];
    const protectedLevel = regime?.retracementBoundary?.price;
    if (
      directional(regime?.direction) &&
      !regime.retracementBoundary?.breach &&
      (!isPrice(protectedLevel) || (anchor - protectedLevel) * signOf(regime.direction) > 0)
    )
      views.push({ intervalSeconds, direction: regime.direction, basis: 'trend' });
    for (const pattern of formations) {
      if (
        pattern.category === 'candlestick' ||
        pattern.state !== 'confirmed' ||
        !sameChart(pattern.source, frame) ||
        pattern.intervalSeconds !== intervalSeconds ||
        pattern.geometryIssuedAt > cutoff ||
        pattern.expiresAt <= cutoff
      )
        continue;
      const direction = pattern.breakDirection;
      const sign = signOf(direction);
      const edges = getProjectedLevels(pattern, frame.endAt);
      const invalidation = sign > 0 ? edges?.upper : edges?.lower;
      // Confirmed geometry can outlive its objective or be breached by a fresh
      // anchor before the next higher-timeframe candle publishes.
      if (
        sign &&
        isPrice(invalidation) &&
        (anchor - invalidation) * sign > 0 &&
        isPrice(pattern.objectives[direction]) &&
        (pattern.objectives[direction] - anchor) * sign > 0
      )
        views.push({ intervalSeconds, direction, basis: 'confirmed ' + pattern.type });
    }
    return views;
  });

/** Review a single source's issue-time chart and its vetted, nearest-first higher timeframes. */
export const analyzeChartHypothesis = ({
  frame,
  bars,
  formations,
  indicators,
  parents = [],
  anchorPrice,
  horizonSeconds,
  observeConfirmation = null,
  decisionAt = frame.availableAt ?? frame.endAt,
}) => {
  const { regime } = frame;
  const { primary, rival } = selectPatterns(formations, frame, decisionAt);
  const parentCharts = parents.filter(
    ({ frame: parent }) =>
      parent.intervalSeconds > frame.intervalSeconds && sameChart(parent, frame),
  );
  const parentFrames = parentCharts.map((chart) => chart.frame);
  const levels = collectLevels([frame, ...parentFrames], anchorPrice);
  const parentLevels = collectLevels(parentFrames, anchorPrice);
  const supportingEvidence = [];
  const contradictoryEvidence = [];
  const action = getPriceAction(frame, anchorPrice, decisionAt);
  const canLeadAgainstTrend =
    action?.event.side === 'swing' ||
    (action?.confirmed && action.weight >= ZONE_PREDICTION.minimumReversalWeight);
  const failedBreak = canLeadAgainstTrend && action?.event.type.startsWith('failed-');
  const smallIndecision =
    primary?.category === 'candlestick' &&
    !directional(biasOf(primary)) &&
    directional(regime?.direction);
  const patternLeads =
    primary && !smallIndecision && (!failedBreak || biasOf(primary) === action.side);
  const pattern = patternLeads ? primary : null;
  const primaryPattern = pattern && {
    id: pattern.id,
    type: pattern.type,
    category: pattern.category,
    state: pattern.state,
    bias: biasOf(pattern),
    geometryQuality: pattern.geometryQuality,
  };
  const structuralBreak =
    action && ['acceptance', 'retest', 'change-of-character'].includes(action.event.type);
  const zoneLeads =
    action &&
    (canLeadAgainstTrend ||
      !directional(regime?.direction) ||
      !directional(action.side) ||
      regime.direction === action.side) &&
    (!pattern ||
      (structuralBreak &&
        (canLeadAgainstTrend || !directional(biasOf(pattern)) || biasOf(pattern) === action.side) &&
        (pattern.category === 'candlestick' ||
          (pattern.bias === 'neutral' && pattern.state !== 'confirmed'))));
  const side = zoneLeads
    ? action.side
    : pattern
      ? biasOf(pattern)
      : (regime?.direction ?? 'uncertain');
  let outlook = side;
  const sign = signOf(side);
  let invalidation = null;
  let objective = null;
  let contested = action?.side === 'uncertain';
  let hypothesis = 'price-structure';
  const bounds = pattern && getProjectedLevels(pattern, frame.endAt);
  const support = sortedPrices(
    [...levels.support, bounds?.lower].filter((n) => n <= anchorPrice),
    anchorPrice,
  );
  const resistance = sortedPrices(
    [...levels.resistance, bounds?.upper].filter((n) => n >= anchorPrice),
    anchorPrice,
  );
  if (contested)
    contradictoryEvidence.push(
      'The latest bar tested structural levels with opposing implications.',
    );
  if (
    [frame, ...parentFrames].some((entry) =>
      entry.levels?.zones.some((zone) => isNearContestedZone(zone, anchorPrice)),
    )
  ) {
    contested = true;
    contradictoryEvidence.push('Price is at a contested level with reactions on both sides.');
  }
  if (zoneLeads) {
    hypothesis = action.event.type;
    if (directional(action.side))
      supportingEvidence.push(
        'The latest close recorded a ' +
          hypothesis +
          ' at the issued ' +
          action.event.side +
          ' zone.',
      );
    invalidation = sign > 0 ? action.lower : sign < 0 ? action.upper : null;
    if (primary && directional(biasOf(primary)) && biasOf(primary) !== side)
      contradictoryEvidence.push(
        'The ' + primary.type + ' still points against this structural transition.',
      );
  } else if (pattern) {
    hypothesis = pattern.type;
    supportingEvidence.push(
      'The ' +
        pattern.type +
        ' is ' +
        pattern.state +
        ' on the ' +
        frame.intervalSeconds +
        '-second chart.',
    );
    if (pattern.state === 'confirmed' && directional(pattern.breakDirection))
      supportingEvidence.push(
        'A closing ' +
          (pattern.breakDirection === 'bullish' ? 'breakout' : 'breakdown') +
          ' confirmed the ' +
          pattern.type +
          '.',
      );
    if (pattern.category === 'reversal' && pattern.state !== 'confirmed') {
      supportingEvidence.push('The reversal geometry is visible before a confirmed closing break.');
      if (regime?.direction !== side && directional(regime?.direction))
        contradictoryEvidence.push(
          'The prior ' + regime.direction + ' trend still holds on the decision chart.',
        );
    }
    if (sign) {
      const edge =
        pattern.state === 'confirmed'
          ? sign > 0
            ? 'upper'
            : 'lower'
          : sign > 0
            ? 'lower'
            : 'upper';
      invalidation = bounds?.[edge] ?? null;
      objective = pattern.objectives[side];
      if (!bounds || !isPrice(invalidation) || !isPrice(objective)) {
        contested = true;
        contradictoryEvidence.push(
          'The current geometry lacks a usable objective or invalidation level.',
        );
      }
    } else if (bounds && (anchorPrice > bounds.upper || anchorPrice < bounds.lower)) {
      contested = true;
      contradictoryEvidence.push(
        'The observed price is outside the issued range while its confirming close is pending.',
      );
    }
    if (rival) {
      contested = true;
      contradictoryEvidence.push(
        'The ' +
          rival.type +
          ' has reached the same stage with the opposite directional hypothesis.',
      );
    }
  } else if (regime?.measurements) {
    hypothesis = directional(side) ? 'trend-continuation' : 'range-or-conflict';
    supportingEvidence.push(
      'The closed price path and swing structure indicate a ' + regimeName(regime) + ' regime.',
    );
    if (sign) {
      invalidation = regime.retracementBoundary?.price ?? null;
      if (regime.retracementBoundary?.breach) {
        contested = true;
        contradictoryEvidence.push('A close already breached the pivot protecting the trend.');
      }
    }
    if (regime.descriptors.includes('conflicting'))
      contradictoryEvidence.push(
        'Confirmed swing structure and the recent close path point in different directions.',
      );
  }
  if (
    action &&
    !zoneLeads &&
    directional(action.side) &&
    (pattern || action.side !== side) &&
    (action.side !== side || !pattern?.zoneIds?.includes(action.event.zoneId))
  ) {
    const evidence = action.side === side ? supportingEvidence : contradictoryEvidence;
    evidence.push(
      'The latest ' +
        action.event.type +
        ' at ' +
        action.event.side +
        ' favors a ' +
        action.side +
        ' move.',
    );
    if (directional(side) && side !== action.side && structuralBreak && canLeadAgainstTrend)
      contested = true;
  }
  if (sign && !zoneLeads && !pattern && regime?.descriptors.includes('exhaustion')) {
    contested = true;
    contradictoryEvidence.push(
      'The latest leg exhausted the trend that the continuation hypothesis needs.',
    );
  }
  if (sign && isPrice(invalidation) && (anchorPrice - invalidation) * sign <= 0) {
    contested = true;
    contradictoryEvidence.push(
      'The observed price has reached or crossed the thesis invalidation.',
    );
  }
  if (sign && isPrice(objective) && (objective - anchorPrice) * sign <= 0) {
    contested = true;
    contradictoryEvidence.push('The observed price has already reached the measured objective.');
  }

  const confirmation = assessChartConfirmation(
    bars,
    indicators,
    side,
    regime,
    Boolean(observeConfirmation),
  );
  observeConfirmation?.(confirmation.signals);
  supportingEvidence.push(...confirmation.supporting);
  contradictoryEvidence.push(...confirmation.contradicting);
  if (confirmation.opposingTrend) {
    contested = true;
    contradictoryEvidence.push(
      'Strengthening MACD and directional movement confirm the opposing trend.',
    );
  }
  const parentViews = sign ? getParentViews(parentCharts, decisionAt, anchorPrice) : [];
  const alignedParent = parentViews.find((view) => view.direction === side);
  const opposingParent = parentViews.find((view) => view.direction !== side);
  if (alignedParent)
    supportingEvidence.push(
      'The ' +
        alignedParent.intervalSeconds +
        '-second ' +
        alignedParent.basis +
        ' agrees with the chart hypothesis.',
    );
  if (opposingParent) {
    contradictoryEvidence.push(
      'The ' +
        opposingParent.intervalSeconds +
        '-second ' +
        opposingParent.direction +
        ' ' +
        opposingParent.basis +
        ' opposes the chart hypothesis.',
    );
    // All supplied frames are nearest first. The nearest intact opposition
    // controls the veto even when a nearer, different timeframe agrees.
    if (horizonSeconds >= opposingParent.intervalSeconds) contested = true;
  }
  const barriers = sign > 0 ? resistance : sign < 0 ? support : [];
  const parentBarrier = (sign > 0 ? parentLevels.resistance : parentLevels.support)[0];
  const positiveDistance = (price) => isPrice(price) && (price - anchorPrice) * sign > 0;
  const covered = (price) => !isPrice(parentBarrier) || (price - parentBarrier) * sign <= 0;
  let objectives = sortedPrices([objective, barriers[0]].filter(positiveDistance), anchorPrice);
  if (sign && isPrice(parentBarrier) && objectives.some((price) => !covered(price))) {
    objectives = sortedPrices(
      [...objectives.filter(covered), parentBarrier].filter(positiveDistance),
      anchorPrice,
    );
    contradictoryEvidence.push(
      'An unbroken higher-timeframe ' +
        (sign > 0 ? 'resistance' : 'support') +
        ' limits the projected move.',
    );
  }
  const range = indicators.features.atr.value ?? regime?.measurements?.recent.meanTrueRange;
  const nearInvalidation =
    isPrice(invalidation) &&
    (anchorPrice - invalidation) * sign > 0 &&
    (anchorPrice - invalidation) * sign <= 0.25 * range;
  if (nearInvalidation)
    contradictoryEvidence.push('Price is within a quarter of a recent true range of invalidation.');
  if (contested) outlook = 'uncertain';
  const fragile =
    confirmation.weakens ||
    nearInvalidation ||
    (opposingParent && opposingParent.intervalSeconds === parentViews[0]?.intervalSeconds) ||
    (action && directional(action.side) && side !== action.side);
  const projectionStrength =
    contested || fragile ? 'contested' : confirmation.followsThrough ? 'supported' : 'provisional';
  const confirmationStatus = contested
    ? 'contradicted'
    : sign && contradictoryEvidence.length
      ? 'mixed'
      : confirmation.followsThrough
        ? 'supported'
        : 'unconfirmed';
  const zoneReactionWeight =
    zoneLeads && directional(action.side)
      ? action.weight
      : isZoneRejection(pattern)
        ? zoneRelevance(getPatternZone(pattern, frame.levels), anchorPrice)
        : null;
  return /** @type {const} */ ({
    outlook,
    hypothesis,
    primaryPattern: zoneLeads ? null : primaryPattern,
    marketRegime: regimeName(regime),
    support,
    resistance,
    objectives: directional(outlook) ? objectives : [],
    invalidations:
      isPrice(invalidation) && (anchorPrice - invalidation) * sign > 0 ? [invalidation] : [],
    confirmationStatus,
    projectionStrength,
    zoneReactionWeight: zoneReactionWeight ?? null,
    confirmations: confirmation.measurements,
    supportingEvidence,
    contradictoryEvidence,
  });
};
