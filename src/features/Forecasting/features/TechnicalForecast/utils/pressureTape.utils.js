// @ts-check
import {
  getProof,
  getTradeCoverage,
} from '../../../../MarketData/features/MarketSnapshots/utils/marketBars.utils.js';

export const unavailablePressure = (reason) => ({ available: false, reason });
export const spotId = 'coinbase-btc-usd';
export const futuresId = 'bybit-btcusdt';
const maxTradeAgeMs = 5000;
const unavailable = unavailablePressure;
const sign = (value) => (value > 0 ? 'bullish' : value < 0 ? 'bearish' : 'neutral');
export const pressureDirection = sign;

// Fractional source milliseconds matter at either end of (start,end].
const atOrBefore = (row, at) =>
  row.eventAt < at ||
  (row.eventAt === at &&
    (row.eventTimeNanoseconds == null || BigInt(row.eventTimeNanoseconds) % 1000000n === 0n));

export const boundaryTrade = (rows, at, maxAgeMs = maxTradeAgeMs, clock = 'eventAt') => {
  const trade = rows.findLast((row) =>
    clock === 'eventAt' ? atOrBefore(row, at) : row[clock] <= at,
  );
  return trade && at - trade[clock] <= maxAgeMs ? trade : null;
};

const sumTrades = (trades) => {
  let buyBtc = 0;
  let sellBtc = 0;
  let unknownSideBtc = 0;
  let turnover = 0;
  for (const trade of trades) {
    const size = Number(trade.size);
    if (trade.side === 'buy') buyBtc += size;
    else if (trade.side === 'sell') sellBtc += size;
    else unknownSideBtc += size;
    turnover += size * Number(trade.price);
  }
  return { buyBtc, sellBtc, unknownSideBtc, totalBtc: buyBtc + sellBtc + unknownSideBtc, turnover };
};
const inWindow = (trades, startAt, endAt) =>
  trades.filter((row) => !atOrBefore(row, startAt) && atOrBefore(row, endAt));
const sourceNanoseconds = (row) =>
  BigInt(row.eventTimeNanoseconds ?? String(row.eventAt) + '000000');
const contradictsMarkers = (trades, markers) => {
  let cursor = 0;
  let lastId = -1n;
  for (const marker of markers) {
    const markerTime = sourceNanoseconds(marker);
    const markerId = BigInt(marker.tradeId);
    while (cursor < trades.length && sourceNanoseconds(trades[cursor]) <= markerTime) {
      const tradeId = BigInt(trades[cursor].tradeId);
      if (tradeId <= lastId) return true;
      lastId = tradeId;
      cursor++;
    }
    if (lastId > markerId || (cursor < trades.length && BigInt(trades[cursor].tradeId) <= markerId))
      return true;
  }
  return false;
};

export const prepareTape = (stream, decisionAt, freshnessMs) => {
  const spot = stream.sourceId === spotId;
  const trades = stream.rows.filter((row) => row.kind === 'trade');
  const markers = stream.rows.filter((row) => row.kind === 'heartbeat');
  const marker = spot ? markers.at(-1) : trades.at(-1);
  const maxAge = Math.min(maxTradeAgeMs, freshnessMs);
  const stale =
    marker && (decisionAt - marker.eventAt > maxAge || decisionAt - marker.receivedAt > maxAge);
  const endAt = spot && marker && !stale ? marker.eventAt : decisionAt;
  const coverage = spot ? ([...getTradeCoverage(stream.rows).values()][0] ?? []) : [];
  let reason =
    stream.reason ??
    (!marker ? (spot ? 'missing_heartbeat' : 'missing_trades') : stale ? 'stale_tape' : null);
  if (!reason && spot && contradictsMarkers(trades, markers)) reason = 'contradictory_trade_marker';
  const rangeReason = (startAt, through) => {
    if (reason) return reason;
    if (spot)
      return getProof(coverage, startAt, through) === null ? 'unproven_trade_continuity' : null;
    return boundaryTrade(trades, startAt) && boundaryTrade(trades, through)
      ? null
      : 'insufficient_observed_trade_history';
  };
  // CVD starts at the first retained boundary of the uninterrupted segment. A gap or a
  // disconnected heartbeat span resets the accumulator. The baseline trade is excluded.
  let resetAt = null;
  if (!reason && spot) {
    let cursor = endAt;
    for (let index = coverage.length - 1; index >= 0; index--) {
      const span = coverage[index];
      if (span.endAt !== cursor) break;
      resetAt = span.startAt;
      cursor = resetAt;
    }
  } else if (!reason) resetAt = trades[0].eventAt;
  const baseline = spot && resetAt !== null ? markers.find((row) => row.eventAt === resetAt) : null;
  const segment =
    resetAt === null
      ? []
      : inWindow(trades, resetAt, endAt).filter(
          (trade) => !baseline || BigInt(trade.tradeId) > BigInt(baseline.tradeId),
        );
  const cumulative = resetAt === null || (!spot && !segment.length) ? null : sumTrades(segment);
  const quality = spot ? 'verified' : 'observed';
  const cvd =
    cumulative && !cumulative.unknownSideBtc
      ? {
          available: true,
          reason: null,
          quality,
          resetAt,
          endAt,
          btc: cumulative.buyBtc - cumulative.sellBtc,
          boundary: '(reset,end]',
        }
      : unavailable(
          reason ??
            (cumulative
              ? 'unknown_aggressor_side'
              : spot
                ? 'unproven_trade_continuity'
                : 'no_observed_executions'),
        );
  return { trades, rangeReason, endAt, cvd, quality, marker };
};

export const measureTapeWindow = (tape, startAt, endAt) => {
  const seconds = (endAt - startAt) / 1000;
  const { trades, quality, rangeReason } = tape;
  const entries = inWindow(trades, startAt, endAt);
  const reason =
    rangeReason(startAt, endAt) ??
    (quality === 'observed' && !entries.length ? 'no_observed_executions' : null);
  if (reason) {
    const missing = unavailable(reason);
    return {
      flow: missing,
      response: missing,
      absorption: missing,
      vwap: missing,
      largeTrades: missing,
    };
  }
  const { buyBtc, sellBtc, totalBtc, unknownSideBtc, turnover } = sumTrades(entries);
  const signedBtc = buyBtc - sellBtc;
  const flow = unknownSideBtc
    ? unavailable('unknown_aggressor_side')
    : {
        available: true,
        reason: null,
        quality,
        buyBtc,
        sellBtc,
        signedBtc,
        totalBtc,
        imbalance: totalBtc ? signedBtc / totalBtc : null,
        volumeRateBtcPerSecond: totalBtc / seconds,
        tradeCount: entries.length,
      };
  const first = boundaryTrade(trades, startAt);
  const last = boundaryTrade(trades, endAt);
  const vwap = !totalBtc
    ? unavailable('zero_traded_volume')
    : {
        available: true,
        reason: null,
        quality,
        price: turnover / totalBtc,
        deviationBps: last ? (Number(last.price) / (turnover / totalBtc) - 1) * 10000 : null,
        deviationReason: last ? null : 'missing_boundary_trade',
        volumeBtc: totalBtc,
        count: entries.length,
      };
  const changeBps = first && last ? (Number(last.price) / Number(first.price) - 1) * 10000 : null;
  const response =
    changeBps === null
      ? unavailable('missing_boundary_trade')
      : {
          available: true,
          reason: null,
          quality,
          startPrice: Number(first.price),
          endPrice: Number(last.price),
          startPriceAt: first.eventAt,
          endPriceAt: last.eventAt,
          startReceivedAt: first.receivedAt,
          endReceivedAt: last.receivedAt,
          changeBps,
          bpsPerSignedBtc: flow.available && signedBtc ? changeBps / signedBtc : null,
          signedResponseReason: !flow.available
            ? flow.reason
            : !signedBtc
              ? 'zero_signed_volume'
              : null,
        };
  // Require same-side pressure in both non-overlapping halves, and a majority imbalance.
  // The one-basis-point price tolerance defines a descriptive candidate, with no fitted weight.
  let absorption = unavailable(flow.reason ?? response.reason ?? 'insufficient_half_window_trades');
  if (flow.available && response.available) {
    const halves = [
      sumTrades(inWindow(entries, startAt, (startAt + endAt) / 2)),
      sumTrades(inWindow(entries, (startAt + endAt) / 2, endAt)),
    ];
    if (halves.every((half) => half.totalBtc > 0)) {
      const halfImbalances = halves.map((half) => (half.buyBtc - half.sellBtc) / half.totalBtc);
      const sustained = halfImbalances.every(
        (imbalance) => Math.sign(imbalance) === Math.sign(signedBtc) && Math.abs(imbalance) >= 0.5,
      );
      const candidate = sustained && Math.sign(signedBtc) * changeBps <= 1;
      absorption = {
        available: true,
        reason: null,
        quality,
        candidate,
        direction: candidate ? sign(-signedBtc) : null,
        halfImbalances,
        signedBtc,
        changeBps,
        priceToleranceBps: 1,
        minimumHalfImbalance: 0.5,
      };
    }
  }
  const priorStart = startAt - seconds * 1000;
  const priorReason = rangeReason(priorStart, startAt);
  const reference = priorReason ? [] : inWindow(trades, priorStart, startAt);
  let largeTrades = unavailable(priorReason ?? 'insufficient_large_trade_reference');
  if (reference.length >= 20 && flow.available) {
    const sorted = reference.map((trade) => Number(trade.size)).sort((a, b) => a - b);
    const thresholdBtc = sorted[Math.ceil(sorted.length * 0.95) - 1];
    const large = entries.filter((row) => Number(row.size) >= thresholdBtc);
    const sizes = sumTrades(large);
    largeTrades = {
      available: true,
      reason: null,
      quality,
      thresholdBtc,
      referenceCount: reference.length,
      count: large.length,
      signedBtc: sizes.buyBtc - sizes.sellBtc,
      share: totalBtc ? sizes.totalBtc / totalBtc : null,
    };
  } else if (!flow.available) largeTrades = unavailable(flow.reason);
  let acceleration = unavailable(flow.reason ?? priorReason ?? 'no_prior_observed_executions');
  if (flow.available && !priorReason && (quality === 'verified' || reference.length > 0)) {
    const prior = sumTrades(reference);
    const priorSignedBtc = prior.buyBtc - prior.sellBtc;
    const signedRateChangeBtcPerSecond = (signedBtc - priorSignedBtc) / seconds;
    acceleration = prior.unknownSideBtc
      ? unavailable('unknown_aggressor_side')
      : {
          available: true,
          reason: null,
          priorStartAt: priorStart,
          priorEndAt: startAt,
          priorSignedBtc,
          signedRateChangeBtcPerSecond,
          signedBtcPerSecondSquared: signedRateChangeBtcPerSecond / seconds,
        };
  }
  return {
    flow: flow.available
      ? { ...flow, signedRateBtcPerSecond: signedBtc / seconds, acceleration }
      : flow,
    response,
    absorption,
    vwap,
    largeTrades,
  };
};
