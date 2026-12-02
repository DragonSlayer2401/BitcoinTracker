import { getBoundaryCloseEvents, isKnownBoundary } from './boundaryCloseEvents.utils.js';

export { scoreObservedBoundaryEvents } from './observedPricePathEvents.utils.js';

const horizonLimit = 900_000;
const priceAt = (left, right, at) => {
  if (at === left.elapsedMs) return left.price;
  if (at === right.elapsedMs) return right.price;
  return (
    left.price +
    (right.price - left.price) * ((at - left.elapsedMs) / (right.elapsedMs - left.elapsedMs))
  );
};

const clipPath = (path, horizonMs) => {
  const points = path?.points;
  if (
    !Array.isArray(points) ||
    !points.length ||
    !Number.isFinite(horizonMs) ||
    horizonMs < 0 ||
    horizonMs > horizonLimit ||
    points[0]?.elapsedMs !== 0 ||
    points.at(-1)?.elapsedMs < horizonMs
  )
    return null;
  const clipped = [];
  for (const point of points) {
    const previous = clipped.at(-1);
    if (
      !Number.isFinite(point?.price) ||
      point.price <= 0 ||
      !Number.isFinite(point.elapsedMs) ||
      (previous && point.elapsedMs <= previous.elapsedMs)
    )
      return null;
    if (point.elapsedMs > horizonMs) {
      clipped.push({ elapsedMs: horizonMs, price: priceAt(previous, point, horizonMs) });
      break;
    }
    clipped.push(point);
    if (point.elapsedMs === horizonMs) break;
  }
  return clipped;
};

const crossingTime = (left, right, price) =>
  left.elapsedMs +
  (right.elapsedMs - left.elapsedMs) * ((price - left.price) / (right.price - left.price));

const excursionOf = (points, level, side) => {
  const signed = (price) => (side === 'above' ? price - level : level - price);
  const startsBeyond = signed(points[0].price) > 0;
  let openAt = startsBeyond ? 0 : null;
  let maxDisplacement = Math.max(0, signed(points[0].price));
  const episodes = [];
  for (let i = 1; i < points.length; i++) {
    const left = points[i - 1],
      right = points[i];
    const beyond = signed(right.price) > 0;
    maxDisplacement = Math.max(maxDisplacement, signed(right.price));
    if (openAt === null && beyond) openAt = crossingTime(left, right, level);
    else if (openAt !== null && !beyond) {
      episodes.push({ startMs: openAt, endMs: crossingTime(left, right, level), recovered: true });
      openAt = null;
    }
  }
  if (openAt !== null)
    episodes.push({ startMs: openAt, endMs: points.at(-1).elapsedMs, recovered: false });
  const durations = episodes.map(({ startMs, endMs }) => endMs - startMs);
  return {
    startsBeyond,
    endsBeyond: openAt !== null,
    firstBeyondMs: episodes[0]?.startMs ?? null,
    firstReturnMs: episodes.find((episode) => episode.recovered)?.endMs ?? null,
    durationBeyondMs: durations.reduce((sum, value) => sum + value, 0),
    longestBeyondMs: durations.reduce((longest, value) => Math.max(longest, value), 0),
    maxDisplacement,
    episodes,
  };
};

/** A path is linear between its knots. An excursion occupies the strict side of the level.
 * Equality ends an excursion. The reported entry instant is the crossing limit, and a
 * trailing episode is right-censored at the requested horizon. */
export const measurePriceExcursion = (path, level, side, horizonMs) => {
  if (!Number.isFinite(level) || level <= 0 || !['above', 'below'].includes(side)) return null;
  const points = clipPath(path, horizonMs);
  return points ? excursionOf(points, level, side) : null;
};

const firstTouch = (points, { lower, upper }) => {
  if (points[0].price >= lower && points[0].price <= upper) return 0;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1],
      current = points[i];
    if (previous.price > upper && current.price <= upper)
      return crossingTime(previous, current, upper);
    if (previous.price < lower && current.price >= lower)
      return crossingTime(previous, current, lower);
  }
  return null;
};

// Start the first partial candle at the issued anchor. Only real UTC candle boundaries
// count as closes, even if the path ends midway through a candle.
const closedPathBars = (points, decisionAt, width) => {
  const bars = [];
  let endMs = width - (decisionAt % width);
  let open = points[0].price,
    high = open,
    low = open;
  for (let i = 1; i < points.length; i++) {
    const left = points[i - 1],
      right = points[i];
    while (endMs <= right.elapsedMs) {
      const close = priceAt(left, right, endMs);
      bars.push({ endMs, open, high: Math.max(high, close), low: Math.min(low, close), close });
      open = high = low = close;
      endMs += width;
    }
    high = Math.max(high, right.price);
    low = Math.min(low, right.price);
  }
  return bars;
};

const evaluateBoundary = (forecast, boundary, paths) => {
  const resistance = boundary.role === 'resistance';
  const edge = resistance ? boundary.upper : boundary.lower;
  const side = resistance ? 'above' : 'below';
  const range = forecast.observedRange;
  const rangeEdge = resistance ? range?.upper : range?.lower;
  const results = paths.map(({ pathId, points }) => {
    const beyond = excursionOf(points, edge, side);
    const closes = getBoundaryCloseEvents(
      points[0].price,
      boundary,
      closedPathBars(points, forecast.decisionAt, boundary.intervalSeconds * 1000),
    );
    const rangeExit =
      Number.isFinite(rangeEdge) && rangeEdge > 0 ? excursionOf(points, rangeEdge, side) : null;
    const breakEpisode = beyond.episodes.find(
      (episode) =>
        closes.closingBreakMs !== null &&
        episode.startMs <= closes.closingBreakMs &&
        episode.endMs >= closes.closingBreakMs,
    );
    return {
      pathId,
      firstTouchMs: firstTouch(points, boundary),
      excursion: beyond,
      ...closes,
      firstRetestMs: breakEpisode?.recovered ? breakEpisode.endMs : null,
      returnToRangeMs: rangeExit?.firstReturnMs ?? null,
      rangeExitMs: rangeExit?.firstBeyondMs ?? null,
      recoveryAfterPenetrationMs:
        beyond.firstReturnMs === null ? null : beyond.firstReturnMs - beyond.firstBeyondMs,
    };
  });
  const timing = {};
  for (const event of [
    'firstTouchMs',
    'rejectionMs',
    'closingBreakMs',
    'sustainedBreakMs',
    'firstRetestMs',
    'heldRetestMs',
    'reclaimMs',
    'returnToRangeMs',
    'recoveryAfterPenetrationMs',
  ]) {
    const times = results.map((row) => row[event]).filter(Number.isFinite);
    timing[event] = times.length
      ? { earliestMs: Math.min(...times), latestMs: Math.max(...times) }
      : null;
  }
  return {
    boundaryId: boundary.id,
    version: boundary.version,
    role: boundary.role,
    closeIntervalMs: boundary.intervalSeconds * 1000,
    timing,
    paths: results,
  };
};

/** These are unweighted counterfactuals. Their range of times is conditional on the named
 * event occurring on a scenario. Scenario multiplicity is never an event likelihood. */
export const evaluatePricePathEvents = (forecast, { horizonMs = horizonLimit } = {}) => {
  const header = {
    schemaVersion: 'technical-path-events-v1',
    issueId: forecast?.id ?? null,
    decisionAt: forecast?.decisionAt ?? null,
    horizonMs,
    sourceResolutionMs: forecast?.resolutionMs ?? null,
    methodology: 'unweighted_piecewise_linear_scenarios',
    crossingTimeBasis: 'interpolated_between_scenario_knots',
    probabilities: null,
    probabilityReason: 'no_validated_event_model',
  };
  const unavailable = (reason) => ({ ...header, status: 'unavailable', reason, boundaries: [] });
  if (forecast?.status !== 'available')
    return unavailable(forecast?.reason ?? 'path_forecast_unavailable');
  if (!Number.isSafeInteger(horizonMs) || horizonMs <= 0 || horizonMs > horizonLimit)
    return unavailable('unsupported_horizon');
  if (
    !Number.isSafeInteger(forecast.resolutionMs) ||
    forecast.resolutionMs <= 0 ||
    horizonMs < forecast.resolutionMs
  )
    return unavailable('below_source_resolution');
  if (
    !Number.isSafeInteger(forecast.decisionAt) ||
    forecast.decisionAt <= 0 ||
    !Array.isArray(forecast.paths) ||
    !forecast.paths.length
  )
    return unavailable('invalid_forecast_geometry');
  const paths = forecast.paths.map((path) => ({
    pathId: path?.id,
    points: clipPath(path, horizonMs),
  }));
  if (
    paths.some(
      ({ pathId, points }) => !pathId || !points || points[0].price !== forecast.anchor?.price,
    )
  )
    return unavailable('invalid_forecast_geometry');
  const boundaries = Array.isArray(forecast.boundaries)
    ? forecast.boundaries.filter((boundary) => isKnownBoundary(boundary, forecast.decisionAt))
    : [];
  if (!boundaries?.length) return unavailable('no_eligible_technical_boundary');
  return {
    ...header,
    status: 'available',
    reason: null,
    boundaries: boundaries.map((boundary) => evaluateBoundary(forecast, boundary, paths)),
  };
};
