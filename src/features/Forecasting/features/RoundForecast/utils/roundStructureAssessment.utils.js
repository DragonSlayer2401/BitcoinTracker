import { isKnownBoundary } from '../../TechnicalForecast/utils/boundaryCloseEvents.utils';
import { hasCurrentClose } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { evaluatePricePathEvents } from '../../TechnicalForecast/utils/pricePathEvents.utils';
import { getPricePathHorizon } from '../../TechnicalForecast/utils/pricePaths.utils';
import { hasRejectionZone } from '../../TechnicalForecast/utils/zonePrediction.utils';

export const monitoringSeriesFields = [
  'sourceId',
  'instrument',
  'currency',
  'construction',
  'recordingId',
  'connectionId',
];

export const sameMonitoringSeries = (left, right) =>
  Boolean(
    left &&
    right &&
    monitoringSeriesFields.every((key) => (left[key] ?? null) === (right[key] ?? null)),
  );

// Inspect completed, consecutive closes at the issued boundary's own resolution.
// A gap resets the episode. An unobserved interval cannot confirm a sustained break.
export const readCloses = (
  prices,
  issue,
  start,
  intervalSeconds,
  { includeStale = false } = {},
) => {
  const width = intervalSeconds * 1000;
  if (
    prices?.decisionAt !== issue.decisionAt ||
    prices.snapshot?.decisionAt !== issue.decisionAt ||
    prices.snapshot.provenance !== issue.provenance ||
    !sameMonitoringSeries(prices.series, issue.series)
  )
    return [];
  const bars = prices.snapshot.bars?.[intervalSeconds] ?? [];
  let nextEnd = bars.at(-1)?.endAt;
  if (
    !Number.isSafeInteger(nextEnd) ||
    nextEnd % width ||
    nextEnd > issue.decisionAt ||
    (!includeStale && !hasCurrentClose(issue.decisionAt, nextEnd, width))
  )
    return [];
  let index = bars.length - 1;
  const tail = [];
  for (; index >= 0; index--) {
    const bar = bars[index];
    if (
      bar.intervalSeconds !== intervalSeconds ||
      bar.startAt < start ||
      bar.endAt !== nextEnd ||
      bar.startAt + width !== nextEnd ||
      ![bar.open, bar.high, bar.low, bar.close].every(
        (price) => Number.isFinite(price) && price > 0,
      ) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close) ||
      bar.state !== 'complete' ||
      bar.reason !== null ||
      bar.revisionCutoff !== issue.decisionAt ||
      bar.availableAt < bar.endAt ||
      bar.availableAt > issue.decisionAt ||
      !Number.isSafeInteger(bar.availableAt) ||
      !sameMonitoringSeries(bar, issue.series)
    )
      break;
    tail.push(bar);
    nextEnd -= width;
  }
  return tail.reverse();
};

const assessLevel = (level, bars, currentPrice, buffer = 0) => {
  const support = level.role === 'support';
  const distance = (value) => (support ? value - level.lower : level.upper - value);
  let consecutive = 0;
  let breakBar = null,
    reclaimBar = null,
    failedReclaimBar = null;
  for (const bar of bars) {
    if (distance(bar.close) >= 0) {
      if (consecutive) reclaimBar = bar;
      consecutive = 0;
      continue;
    }
    if (!consecutive) breakBar = bar;
    if (consecutive && distance(bar.open) < 0 && bar.low <= level.upper && bar.high >= level.lower)
      failedReclaimBar = bar;
    consecutive++;
  }
  const breached = consecutive > 0 && distance(currentPrice) < -buffer;
  return {
    closeCount: bars.length,
    consecutiveOutside: consecutive,
    lastCloseAt: bars.at(-1)?.endAt ?? null,
    lastCloseAvailableAt: bars.at(-1)?.availableAt ?? null,
    distance: distance(currentPrice),
    ...(buffer > 0 && { invalidationBuffer: buffer }),
    brokeAt: breakBar?.endAt ?? null,
    breakAvailableAt: breakBar?.availableAt ?? null,
    reclaimedAt: reclaimBar?.endAt ?? null,
    reclaimAvailableAt: reclaimBar?.availableAt ?? null,
    failedReclaimAt: failedReclaimBar?.endAt ?? null,
    failedReclaimAvailableAt: failedReclaimBar?.availableAt ?? null,
    breached,
    sustained: breached && consecutive >= 2,
    failedReclaim: Boolean(
      breached && failedReclaimBar && failedReclaimBar.endAt >= breakBar.endAt,
    ),
  };
};

const onCurrentGrid = (frame, at) => {
  const width = frame.intervalSeconds * 1000;
  const end = Math.floor(at / width) * width;
  return frame.endAt === end || (frame.endAt === end - width && at - end < Math.min(width, 5000));
};
const eligiblePatterns = (structure, issue, interval) =>
  structure.timeframes
    .filter(
      (frame) =>
        frame.intervalSeconds >= interval &&
        frame.status === 'observed' &&
        onCurrentGrid(frame, issue.decisionAt) &&
        sameMonitoringSeries(frame, issue.series) &&
        frame.endAt <= frame.availableAt &&
        frame.availableAt <= structure.decisionAt,
    )
    .flatMap((frame) =>
      frame.formations.filter(
        (pattern) =>
          hasRejectionZone(pattern, frame.levels) &&
          sameMonitoringSeries(pattern.source, issue.series) &&
          pattern.source.provenance === issue.provenance &&
          Number.isSafeInteger(pattern.geometryIssuedAt) &&
          pattern.geometryIssuedAt <= pattern.updatedAt &&
          pattern.updatedAt <= structure.decisionAt &&
          pattern.intervalSeconds === frame.intervalSeconds,
      ),
    );

// The chart detector and the persistent structure tracker maintain separate
// lifecycles. Match a frozen chart pattern to the same detector and timeframe.
const followOpeningChartFormations = (original, issue) => {
  const result = { activeAtOpen: 0, observed: 0, primary: null, changes: [] };
  for (const originalFrame of original.chart?.timeframes ?? []) {
    const interval = originalFrame.intervalSeconds;
    const frame = issue.timeframes?.find((row) => row.intervalSeconds === interval);
    const sameFrame =
      frame &&
      frame.consecutiveBars >= 7 &&
      frame.endAt <= frame.availableAt &&
      frame.availableAt <= issue.decisionAt &&
      onCurrentGrid(frame, issue.decisionAt);
    for (const pattern of originalFrame.formations) {
      if (
        !['emerging', 'developing', 'formed', 'confirmed'].includes(pattern.state) ||
        pattern.firstDetectedAt > pattern.updatedAt ||
        pattern.updatedAt > original.decisionAt ||
        pattern.expiresAt <= original.decisionAt
      )
        continue;
      result.activeAtOpen++;
      const observed =
        sameFrame &&
        frame.formations.find(
          (row) =>
            row.id === pattern.id &&
            row.firstDetectedAt === pattern.firstDetectedAt &&
            row.updatedAt >= pattern.updatedAt &&
            row.updatedAt <= issue.decisionAt,
        );
      if (observed) result.observed++;
      const isPrimary =
        original.chart.roundHorizon?.primaryPattern?.id === pattern.id &&
        original.chart.roundHorizon.intervalSeconds === interval;
      if (!isPrimary && (!observed || observed.state === pattern.state)) continue;
      const followup = {
        id: pattern.id,
        intervalSeconds: interval,
        openingState: pattern.state,
        currentState: observed?.state ?? null,
        updatedAt: observed?.updatedAt ?? null,
      };
      if (isPrimary) result.primary = followup;
      if (observed && observed.state !== pattern.state) result.changes.push(followup);
    }
  }
  return result;
};

const projectBoundary = (paths, boundary, originalRange, remainingMs) => {
  const events = evaluatePricePathEvents(
    { ...paths, boundaries: [boundary], observedRange: originalRange },
    { horizonMs: remainingMs },
  ).boundaries[0];
  if (!events) return null;
  const primary = events.paths.find((row) => row.pathId === paths.primaryPathId);
  return {
    pathId: primary?.pathId ?? null,
    firstTouchMs: primary?.firstTouchMs ?? null,
    closingBreakMs: primary?.closingBreakMs ?? null,
    sustainedBreakMs: primary?.sustainedBreakMs ?? null,
    reclaimMs: primary?.reclaimMs ?? null,
    returnToRangeMs: primary?.returnToRangeMs ?? null,
    pathCount: events.paths.length,
    breakingPathCount: events.paths.filter((row) => row.closingBreakMs !== null).length,
    sustainedPathCount: events.paths.filter((row) => row.sustainedBreakMs !== null).length,
    reclaimingPathCount: events.paths.filter((row) => row.reclaimMs !== null).length,
    returningToRangePathCount: events.paths.filter((row) => row.returnToRangeMs !== null).length,
    timing: events.timing,
    probability: null,
  };
};

const observedZone = (boundary, structure, issue, start) => {
  const frame = structure.timeframes.find(
    (entry) =>
      entry.intervalSeconds === boundary.intervalSeconds &&
      entry.status === 'observed' &&
      onCurrentGrid(entry, issue.decisionAt) &&
      entry.availableAt <= structure.decisionAt &&
      sameMonitoringSeries(entry, issue.series),
  );
  const zone = frame?.levels?.zones.find(
    (entry) =>
      entry.id === boundary.id &&
      entry.entityVersion >= boundary.version &&
      entry.versionIssuedAt <= issue.decisionAt &&
      entry.versionIssuedAt <= structure.decisionAt &&
      entry.latestObservationAt <= structure.decisionAt &&
      entry.expiresAt > issue.decisionAt &&
      sameMonitoringSeries(entry.source, issue.series) &&
      entry.source.provenance === issue.provenance,
  );
  if (!zone) return null;
  const events = [...zone.breakoutHistory, ...zone.retestHistory]
    .filter(
      (event) =>
        event.barStartAt >= start &&
        event.barEndAt <= event.observedAt &&
        event.observedAt <= event.decisionAt &&
        event.decisionAt <= structure.decisionAt &&
        event.lower === boundary.lower &&
        event.upper === boundary.upper,
    )
    .sort((a, b) => a.barEndAt - b.barEndAt);
  return {
    version: zone.entityVersion,
    role: zone.currentRole,
    lifecycle: zone.lifecycleState,
    distinctTests: zone.strength.independentTouches ?? zone.touchCount,
    failedBreaks: zone.strength.failedBreaks,
    strength: zone.strength.assessment,
    latestChange: events.at(-1)?.type ?? null,
    changedAt: events.at(-1)?.barEndAt ?? null,
  };
};

export const assessOriginalStructure = ({
  opening,
  issue,
  structure,
  pricePaths,
  observedPrices,
  current,
  marketRegime,
}) => {
  const original = opening.technical;
  const seed = original.pricePaths?.evidence ?? original.observedStructure;
  const start = opening.round.startsAt;
  const remainingMs = opening.round.expiresAt - issue.decisionAt;
  const followsChart = original.trend?.weighting && original.trend.method !== 'primary_path_trend';
  const selectedChart = followsChart ? original.chart.roundHorizon : null;
  const primary = followsChart
    ? null
    : original.pricePaths?.paths?.find((path) => path.id === original.pricePaths.primaryPathId);
  const direction = original.thesis.outlook;
  const sign = direction === 'bullish' ? 1 : direction === 'bearish' ? -1 : 0;
  const adverseRole = sign > 0 ? 'support' : 'resistance';
  const opposite = sign > 0 ? 'bearish' : 'bullish';
  const price = issue.anchor.price;
  const buffer = marketRegime?.invalidationBuffer ?? 0;
  const levels = seed.boundaries
    .filter((level) => isKnownBoundary(level, start))
    .map((level) => {
      const bars = readCloses(observedPrices, issue, start, level.intervalSeconds);
      return {
        id: level.id,
        openingVersion: level.version,
        openingStrength: level.strength,
        openingDistinctTests: level.distinctTests,
        role: level.role,
        lower: level.lower,
        upper: level.upper,
        intervalSeconds: level.intervalSeconds,
        ...assessLevel(level, bars, price, buffer),
        tracked: observedZone(level, structure, issue, start),
        projection: projectBoundary(pricePaths, level, seed.observedRange, remainingMs),
      };
    });
  const guarding = levels.find((level) => level.role === adverseRole);
  const invalidation = selectedChart?.invalidations?.[0] ?? primary?.invalidation;
  const validInvalidation =
    sign && Number.isFinite(invalidation) && (original.anchor.price - invalidation) * sign >= 0;
  const bars = readCloses(
    observedPrices,
    issue,
    start,
    selectedChart?.intervalSeconds ?? seed.frameIntervalSeconds,
  );
  const invalid = validInvalidation
    ? assessLevel(
        { role: adverseRole, lower: invalidation, upper: invalidation },
        bars,
        price,
        buffer,
      )
    : null;
  const patterns = eligiblePatterns(structure, issue, seed.frameIntervalSeconds);
  const originalPattern =
    followsChart && original.trend.pattern?.id !== seed.formation?.id ? null : seed.formation;
  const tracked =
    originalPattern &&
    patterns.find(
      (pattern) => pattern.id === originalPattern.id && pattern.version >= originalPattern.version,
    );
  const opposes = patterns.filter(
    (pattern) =>
      (pattern.breakDirection ?? pattern.bias) === opposite &&
      pattern.updatedAt > start &&
      pattern.expiresAt > issue.decisionAt &&
      ['emerging', 'developing', 'formed', 'confirmed'].includes(pattern.state),
  );
  const confirmed = opposes.find(
    (pattern) =>
      pattern.state === 'confirmed' &&
      pattern.breakEndAt > start &&
      pattern.geometryIssuedAt <= pattern.breakEndAt &&
      pattern.geometryIssuedAt < pattern.breakAvailableAt &&
      pattern.breakEndAt <= pattern.breakAvailableAt &&
      pattern.breakAvailableAt <= structure.decisionAt,
  );
  const emerging = opposes.find((pattern) => pattern.state !== 'confirmed');
  const originalFailure = Boolean(
    primary?.evidenceIds.includes(originalPattern?.id) &&
    tracked?.updatedAt > start &&
    ['failed', 'invalidated'].includes(tracked.state) &&
    tracked.transitions.at(-1)?.barEndAt > start,
  );
  const adverseRegime = current.regime === opposite;
  const defended = guarding?.tracked;
  const roleLost = guardedRoleLost(guarding) && guarding.distance < -buffer;
  const requireFollowThrough = marketRegime?.patternReliability === 'low';
  const material = Boolean(originalFailure || invalid?.breached || guarding?.breached || roleLost);
  const pendingReclaim = Boolean(invalid?.consecutiveOutside || guarding?.consecutiveOutside);
  const sustained = Boolean(invalid?.sustained || guarding?.sustained || roleLost);
  const failedRetest = Boolean(
    guarding?.failedReclaim || (roleLost && defended.latestChange === 'retest'),
  );
  const invalidated = Boolean(
    sign &&
    material &&
    ((!requireFollowThrough && confirmed) || (sustained && (adverseRegime || failedRetest))),
  );
  const objective =
    selectedChart?.objectives?.find((level) => (level - original.anchor.price) * sign > 0) ??
    primary?.objective ??
    null;
  const delta = objective === null ? 0 : objective - original.anchor.price;
  const progress = delta ? (price - original.anchor.price) / delta : null;
  const regained = Boolean(guarding?.reclaimedAt && !guarding.breached && guarding.distance >= 0);
  let status = 'viable',
    reason = 'opening_structure_holds';
  if (!sign) {
    status = 'unavailable';
    reason = 'no_directional_opening_thesis';
  } else if (invalidated) {
    status = 'invalidated';
    reason = failedRetest
      ? 'failed_reclaim_with_structural_break'
      : 'corroborated_structural_failure';
  } else if (material || confirmed) {
    status = 'at-risk';
    reason = material
      ? 'original_invalidation_or_boundary_breached'
      : 'confirmed_opposing_formation';
  } else if (pendingReclaim) {
    status = 'at-risk';
    reason = 'awaiting_confirmed_reclaim';
  } else if (regained) {
    reason = 'opening_boundary_reclaimed';
  } else if (adverseRegime || defended?.strength === 'deteriorating' || emerging) {
    status = 'deteriorating';
    reason = adverseRegime
      ? 'opposing_regime'
      : emerging
        ? 'developing_opposing_formation'
        : 'boundary_deterioration';
  } else if (progress > 0 && current.regime === direction) {
    status = 'strengthening';
    reason = 'aligned_regime_and_objective_progress';
  }
  const openingZone = seed.observedRange;
  const expectedRange = original.pricePaths?.horizons?.find(
    (horizon) => horizon.elapsedMs === opening.round.expiresAt - original.decisionAt,
  )?.range;
  const remaining =
    pricePaths.remaining?.elapsedMs === remainingMs
      ? pricePaths.remaining
      : getPricePathHorizon(pricePaths, remainingMs);
  return {
    status,
    reason,
    regime: current.regime,
    technicalDirection: direction,
    invalidated,
    evidence: {
      workingFrameSeconds: seed.frameIntervalSeconds,
      liveFrameSeconds: current.frameIntervalSeconds,
      price,
      anchorAt: issue.anchor.eventAt,
      anchorAvailableAt: issue.anchor.availableAt,
      structureAt: structure.decisionAt,
      openingObservedRange: openingZone,
      openingExpectedRange: expectedRange ?? null,
      insideOpeningObservedRange: price >= openingZone.lower && price <= openingZone.upper,
      insideOpeningExpectedRange: expectedRange
        ? price >= expectedRange.lower && price <= expectedRange.upper
        : null,
      currentMovementScale: current.scale ?? null,
      remainingRange: remaining.range,
      remainingExpectedDisplacement: remaining.expectedDisplacement,
      uncertaintyMethod: pricePaths.uncertainty?.method ?? null,
      sourceResolutionMs: current.resolutionMs,
      objective,
      objectiveProgress: progress,
      invalidation: validInvalidation ? { price: invalidation, ...invalid } : null,
      boundaries: levels,
      openingChartFormations: followOpeningChartFormations(original, issue),
      formation: originalPattern
        ? {
            id: originalPattern.id,
            openingState: originalPattern.state,
            openingVersion: originalPattern.version,
            currentState: tracked?.state ?? null,
            currentVersion: tracked?.version ?? null,
          }
        : null,
      opposingFormation:
        confirmed || emerging
          ? {
              id: (confirmed ?? emerging).id,
              type: (confirmed ?? emerging).type ?? null,
              state: (confirmed ?? emerging).state,
              version: (confirmed ?? emerging).version,
              updatedAt: (confirmed ?? emerging).updatedAt,
            }
          : null,
      sustained,
      failedRetest,
      originalFailure,
      adverseRegime,
    },
  };
};

const guardedRoleLost = (guarding) =>
  Boolean(
    guarding &&
    guarding.distance < 0 &&
    guarding.tracked?.latestChange === 'retest' &&
    guarding.tracked.lifecycle === 'role_reversed' &&
    guarding.tracked.role &&
    guarding.tracked.role !== guarding.role,
  );
