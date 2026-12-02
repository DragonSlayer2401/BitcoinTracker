// @ts-check
import {
  boundaryTrade,
  pressureDirection,
  unavailablePressure as unavailable,
} from './pressureTape.utils.js';

const binMs = 5000;
const maximumSkewMs = 1000;
const correlation = (left, right) => {
  const x = left.reduce((sum, value) => sum + value, 0) / left.length;
  const y = right.reduce((sum, value) => sum + value, 0) / right.length;
  let covariance = 0,
    xx = 0,
    yy = 0;
  for (let i = 0; i < left.length; i++) {
    covariance += (left[i] - x) * (right[i] - y);
    xx += (left[i] - x) ** 2;
    yy += (right[i] - y) ** 2;
  }
  return xx && yy ? covariance / Math.sqrt(xx * yy) : null;
};
const compareLag = (spot, futures, startAt, endAt, clock) => {
  const returns = (rows) => {
    // Advance through the ordered tape once across all clock boundaries.
    const prices = [];
    const ordered =
      clock === 'eventAt'
        ? rows
        : rows.slice().sort((a, b) => a.receivedAt - b.receivedAt || a.eventAt - b.eventAt);
    let cursor = 0;
    for (let at = startAt; at <= endAt; at += binMs) {
      while (
        cursor < ordered.length &&
        (ordered[cursor][clock] < at ||
          (ordered[cursor][clock] === at &&
            boundaryTrade([ordered[cursor]], at, maximumSkewMs, clock)))
      )
        cursor++;
      const last = ordered[cursor - 1];
      prices.push(last && at - last[clock] <= maximumSkewMs ? Number(last.price) : null);
    }
    return prices
      .slice(1)
      .map((price, i) => (price && prices[i] ? Math.log(price / prices[i]) : null));
  };
  const x = returns(spot.trades),
    y = returns(futures.trades);
  const paired = [];
  for (let i = 1; i < x.length - 1; i++) {
    if ([x[i], y[i - 1], y[i], y[i + 1]].every(Number.isFinite)) paired.push(i);
  }
  if (paired.length < 6) return unavailable('insufficient_paired_returns');
  const correlations = [-1, 0, 1].map((offset) => ({
    lagMs: offset * binMs,
    correlation: correlation(
      paired.map((i) => x[i]),
      paired.map((i) => y[i + offset]),
    ),
  }));
  if (correlations.some((item) => item.correlation === null))
    return unavailable('constant_paired_returns');
  const ranked = correlations.slice().sort((a, b) => b.correlation - a.correlation);
  const identifiable =
    ranked[0].correlation > 0 && ranked[0].correlation - ranked[1].correlation >= 0.1;
  return {
    available: identifiable,
    reason: identifiable ? null : 'ambiguous_lag',
    pairCount: paired.length,
    correlations,
    lagMs: identifiable ? ranked[0].lagMs : null,
  };
};
export const measureAgreement = (spot, futures, spotWindow, futuresWindow) => {
  const { seconds } = spotWindow;
  const startAt = Math.min(spotWindow.startAt, futuresWindow.startAt);
  const endAt = startAt + seconds * 1000;
  const reason = spotWindow.flow.reason ?? futuresWindow.flow.reason;
  const responseReason = spotWindow.response.reason ?? futuresWindow.response.reason;
  const first = spotWindow.response,
    second = futuresWindow.response;
  const clockSkew =
    !responseReason &&
    Math.max(
      Math.abs(first.endPriceAt - second.endPriceAt),
      Math.abs(first.startPriceAt - second.startPriceAt),
      Math.abs(first.startReceivedAt - second.startReceivedAt),
      Math.abs(first.endReceivedAt - second.endReceivedAt),
    );
  const alignmentReason =
    reason ??
    responseReason ??
    (clockSkew > maximumSkewMs || Math.abs(spotWindow.endAt - futuresWindow.endAt) > maximumSkewMs
      ? 'unaligned_venue_clocks'
      : null);
  const lagReason =
    reason ?? spot.rangeReason(startAt, endAt) ?? futures.rangeReason(startAt, endAt);
  let leadLag = unavailable(lagReason ?? 'insufficient_paired_returns');
  if (!lagReason && seconds >= 40) {
    const exchange = compareLag(spot, futures, startAt, endAt, 'eventAt');
    const receipt = compareLag(spot, futures, startAt, endAt, 'receivedAt');
    const same = exchange.available && receipt.available && exchange.lagMs === receipt.lagMs;
    leadLag = {
      available: same,
      reason: exchange.reason ?? receipt.reason ?? (same ? null : 'clock_dependent_lag'),
      lagMs: same ? exchange.lagMs : null,
      exchange,
      receipt,
      binMs,
      maximumSkewMs,
      leader: same
        ? exchange.lagMs === 0
          ? 'simultaneous'
          : exchange.lagMs > 0
            ? 'coinbase'
            : 'bybit'
        : null,
    };
  }
  if (alignmentReason) return { ...unavailable(alignmentReason), startAt, endAt, seconds, leadLag };
  const s = Math.sign(spotWindow.flow.signedBtc),
    f = Math.sign(futuresWindow.flow.signedBtc);
  const aligned = s !== 0 && s === f;
  return {
    available: true,
    reason: null,
    quality: 'observed',
    startAt,
    endAt,
    seconds,
    maximumSkewMs,
    observedSkewMs: clockSkew,
    flowAgreement: aligned ? 'aligned' : s * f < 0 ? 'divergent' : 'neutral',
    direction: aligned ? pressureDirection(s) : 'neutral',
    returnAgreement:
      first.changeBps && second.changeBps
        ? Math.sign(first.changeBps) === Math.sign(second.changeBps)
          ? 'aligned'
          : 'divergent'
        : 'neutral',
    spotChangeBps: first.changeBps,
    futuresChangeBps: second.changeBps,
    residualBasis: unavailable('missing_contemporaneous_usdt_usd_conversion'),
    leadLag,
  };
};
