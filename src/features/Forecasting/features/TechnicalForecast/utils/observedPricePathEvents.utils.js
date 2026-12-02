import { prepareChartPriceInput } from './chartPriceInput.utils.js';
import { getBoundaryCloseEvents, isKnownBoundary } from './boundaryCloseEvents.utils.js';

// The source frame gives an interval for a wick event. A later close can establish the
// order even when both extrema were hit in one candle. Preserve earlier possible times.
const measureObservedExcursion = (bars, anchor, level, resistance, decisionAt, range = null) => {
  const signed = (price) => (resistance ? price - level : level - price);
  let firstBeyond = signed(anchor) > 0 ? { fromMs: 0, toMs: 0 } : null;
  let firstReturn = null,
    possibleReturn = null;
  let minDurationMs = 0,
    maxDurationMs = 0,
    maxDisplacement = Math.max(0, signed(anchor));
  for (const bar of bars) {
    const window = { fromMs: bar.startAt - decisionAt, toMs: bar.endAt - decisionAt };
    const high = signed(resistance ? bar.high : bar.low);
    const low = signed(resistance ? bar.low : bar.high);
    if (low > 0) minDurationMs += bar.endAt - bar.startAt;
    if (high > 0) maxDurationMs += bar.endAt - bar.startAt;
    maxDisplacement = Math.max(maxDisplacement, high);
    const reachesRange = !range || (bar.high >= range.lower && bar.low <= range.upper);
    if (!firstReturn && low <= 0 && reachesRange) {
      const endsInRange = !range || (bar.close >= range.lower && bar.close <= range.upper);
      if (
        firstBeyond ||
        (high > 0 && (signed(bar.open) > 0 || (signed(bar.close) <= 0 && endsInRange)))
      ) {
        firstReturn = { fromMs: possibleReturn?.fromMs ?? window.fromMs, toMs: window.toMs };
      } else if (high > 0) possibleReturn ??= window;
    }
    if (high > 0) firstBeyond ??= window;
  }
  return {
    firstBeyond,
    firstReturn,
    possibleReturn,
    recovery: firstReturn
      ? 'observed'
      : possibleReturn
        ? 'ambiguous_intrabar_order'
        : firstBeyond
          ? 'none_by_horizon'
          : 'no_excursion',
    barOccupancyBoundsMs: { minimum: minDurationMs, maximum: maxDurationMs },
    maxDisplacement,
  };
};

const onCloseGrid = (bars, decisionAt, closeMs) => {
  const closes = [];
  let candle = null;
  for (const bar of bars) {
    if (!candle)
      candle = { open: bar.open, high: bar.high, low: bar.low, close: bar.close, endMs: 0 };
    candle.high = Math.max(candle.high, bar.high);
    candle.low = Math.min(candle.low, bar.low);
    if (bar.endAt % closeMs === 0) {
      candle.endMs = bar.endAt - decisionAt;
      candle.close = bar.close;
      closes.push(candle);
      candle = null;
    }
  }
  return closes;
};

/** Score an issued boundary at one fixed later snapshot vintage. Partial endpoint candles,
 * conflicting or missing receipts and source mismatches cannot establish a negative label.
 * Price observations already pass through the public source-specific chart projector. */
export const scoreObservedBoundaryEvents = (
  forecast,
  boundary,
  snapshot,
  { horizonMs = 900_000 } = {},
) => {
  const decisionAt = forecast?.decisionAt;
  const header = {
    issueId: forecast?.id ?? null,
    decisionAt,
    boundaryId: boundary?.id ?? null,
    horizonMs,
    labelAsOf: snapshot?.decisionAt ?? null,
  };
  const censor = (reason) => ({ ...header, status: 'censored', reason, events: null });
  if (
    forecast?.status !== 'available' ||
    !Number.isSafeInteger(decisionAt) ||
    decisionAt <= 0 ||
    !Number.isFinite(forecast.anchor?.price) ||
    forecast.anchor.price <= 0
  )
    return censor('forecast_unavailable');
  if (
    !isKnownBoundary(boundary, decisionAt) ||
    !Array.isArray(forecast.boundaries) ||
    !forecast.boundaries.some((issued) =>
      ['id', 'version', 'lower', 'upper', 'role', 'availableAt', 'intervalSeconds'].every(
        (key) => issued[key] === boundary[key],
      ),
    )
  )
    return censor('boundary_not_known_at_issue');
  const series = forecast.series;
  if (
    !series ||
    !snapshot ||
    snapshot.provenance !== forecast.provenance ||
    !['original-recording', 'synthetic-fixture'].includes(snapshot.provenance)
  )
    return censor('source_mismatch');
  const resolutionMs = forecast.resolutionMs;
  const width = Math.min(resolutionMs, boundary.intervalSeconds * 1000);
  if (
    !Number.isSafeInteger(resolutionMs) ||
    resolutionMs <= 0 ||
    !Number.isSafeInteger(horizonMs) ||
    horizonMs < resolutionMs ||
    horizonMs > 900_000
  )
    return censor('unsupported_horizon');
  // Only price bars at the frozen forecast resolution may establish realized events.
  if (width !== resolutionMs || (boundary.intervalSeconds * 1000) % width !== 0)
    return censor('unresolved_close_grid');
  if (decisionAt % width || horizonMs % width) return censor('partial_endpoint_candle');
  const endAt = decisionAt + horizonMs;
  if (snapshot.decisionAt < endAt) return censor('horizon_not_observed');
  const admitted = prepareChartPriceInput({ sourceId: series.sourceId, snapshot });
  if (
    !admitted.series ||
    !['sourceId', 'construction', 'instrument', 'currency'].every(
      (key) => admitted.series[key] === series[key],
    )
  )
    return censor('source_mismatch');
  const sourceBars = admitted.snapshot.bars[width / 1000] ?? [];
  const bars = sourceBars.filter((bar) => bar.startAt >= decisionAt && bar.endAt <= endAt);
  if (
    bars.length !== horizonMs / width ||
    bars.some((bar, index) => bar.startAt !== decisionAt + index * width)
  )
    return censor('incomplete_price_history');
  // The issued anchor may be a few seconds old. A contact in that interval is
  // historical at issuance. Start the realized label at the actual cutoff price.
  const anchor =
    sourceBars.find((bar) => bar.endAt === decisionAt)?.close ??
    (forecast.anchor.eventAt === decisionAt &&
    Number.isSafeInteger(forecast.anchor.availableAt) &&
    forecast.anchor.availableAt === decisionAt
      ? forecast.anchor.price
      : null);
  if (anchor === null) return censor('missing_price_at_issue');
  const firstBar = bars.find((bar) => bar.low <= boundary.upper && bar.high >= boundary.lower);
  const firstTouch =
    anchor >= boundary.lower && anchor <= boundary.upper
      ? { fromMs: 0, toMs: 0 }
      : firstBar
        ? { fromMs: firstBar.startAt - decisionAt, toMs: firstBar.endAt - decisionAt }
        : null;
  const resistance = boundary.role === 'resistance';
  const outside = measureObservedExcursion(
    bars,
    anchor,
    resistance ? boundary.upper : boundary.lower,
    resistance,
    decisionAt,
  );
  const observedRange = forecast.observedRange;
  const rangeEdge = resistance ? observedRange?.upper : observedRange?.lower;
  const range =
    Number.isFinite(rangeEdge) && rangeEdge > 0
      ? measureObservedExcursion(bars, anchor, rangeEdge, resistance, decisionAt, observedRange)
      : null;
  const closes = getBoundaryCloseEvents(
    anchor,
    boundary,
    onCloseGrid(bars, decisionAt, boundary.intervalSeconds * 1000),
  );
  const retestBar =
    closes.closingBreakMs === null
      ? null
      : bars.find(
          (bar) =>
            bar.startAt >= decisionAt + closes.closingBreakMs &&
            bar.low <= boundary.upper &&
            bar.high >= boundary.lower,
        );
  return {
    ...header,
    status: 'scored',
    reason: null,
    resolutionMs,
    observedStartPrice: anchor,
    barCount: bars.length,
    events: {
      firstTouch,
      firstRetest: retestBar
        ? { fromMs: retestBar.startAt - decisionAt, toMs: retestBar.endAt - decisionAt }
        : null,
      touch: firstTouch !== null,
      excursion: outside,
      observedRangeExcursion: range,
      closingBreak: closes.eligibleCloses ? closes.closingBreakMs !== null : null,
      ...closes,
    },
  };
};
