import {
  pressureDefinition,
  pressureIntervalMs,
} from '@/features/MarketData/utils/marketPressure.utils';
import { MARKET_REGIME_DEFAULTS } from '../../MarketRegime/utils/marketRegime.config';

const valid = (value) => Number.isFinite(value) && value >= 0;
const imbalance = (a, b) => (valid(a) && valid(b) && a + b > 0 ? (a - b) / (a + b) : null);
const within = (time, end, age) =>
  Number.isSafeInteger(time) && time > 0 && time <= end && end - time <= age;

const readFlow = (pressure, cutoff) => {
  if (
    pressure?.source !== 'coinbase-btc-usd' ||
    pressure.definition !== pressureDefinition ||
    pressure.reason ||
    !within(pressure.capturedAt, cutoff, 5000)
  )
    return {};
  const windows = (Array.isArray(pressure.windows) ? pressure.windows : [])
    .filter(
      (row) =>
        row &&
        within(row.endAt, pressure.capturedAt, 90_000) &&
        row.endAt % pressureIntervalMs === 0 &&
        row.endAt - row.startAt === pressureIntervalMs &&
        within(row.availableAt, pressure.capturedAt, 90_000) &&
        row.availableAt >= row.endAt &&
        Number.isFinite(row.moveBps) &&
        valid(row.buyBtc) &&
        valid(row.sellBtc),
    )
    .sort((a, b) => b.endAt - a.endAt);
  const recent = [];
  for (const row of windows) {
    if (recent.length ? row.endAt !== recent.at(-1).startAt : !within(row.endAt, cutoff, 30_000))
      break;
    recent.push(row);
  }
  const depthAt = (row, asOf) =>
    row?.basisPoints === 10 &&
    within(row.receivedAt, asOf, 5000) &&
    valid(row.bidBtc) &&
    valid(row.askBtc) &&
    (row.eventAt == null ||
      within(row.eventAt, row.receivedAt, MARKET_REGIME_DEFAULTS.pressureAgeMs))
      ? row
      : null;
  const depth =
    pressure.depth?.receivedAt <= pressure.capturedAt ? depthAt(pressure.depth, cutoff) : null;
  const prior =
    depth &&
    recent
      .map((row) => depthAt(row.depth, row.availableAt))
      .findLast((row) => row && row.receivedAt < depth.receivedAt);
  return { recent, depth, prior };
};

const readDerivatives = (snapshot, cutoff) => {
  if (
    snapshot?.source !== 'bybit-linear' ||
    snapshot.symbol !== 'BTCUSDT' ||
    snapshot.status !== 'live' ||
    snapshot.quality?.available !== true ||
    !within(snapshot.asOf, cutoff, 5000) ||
    !within(snapshot.quality.lastTradeAt, snapshot.asOf, MARKET_REGIME_DEFAULTS.pressureAgeMs)
  )
    return {};
  const complete = (row) =>
    row?.available === true &&
    (row.endAt === undefined || row.endAt === snapshot.asOf) &&
    (row.startAt === undefined || row.startAt === snapshot.asOf - 60_000) &&
    (row.availableAt === undefined || within(row.availableAt, snapshot.asOf, 60_000));
  const trades = snapshot.windows?.[60];
  const liquidations = snapshot.liquidations?.windows?.[60];
  return {
    futures: complete(trades) ? imbalance(trades.buyBtc, trades.sellBtc) : null,
    liquidations:
      snapshot.liquidations?.available &&
      complete(liquidations) &&
      within(snapshot.quality.lastLiquidationAt, snapshot.asOf, 60_000) &&
      liquidations.count > 0
        ? imbalance(liquidations.shortBtc, liquidations.longBtc)
        : null,
    move: complete(trades) && Number.isFinite(trades.logReturn) ? trades.logReturn : null,
  };
};

// Continuous covariates, never votes or identities. Depth changes are a proxy
// for replenishment at the same band, not identification of individual orders.
export const getPressureFeatures = (pressure, cutoff) => {
  const { recent = [], depth, prior } = readFlow(pressure, cutoff);
  const {
    futures = null,
    liquidations = null,
    move,
  } = readDerivatives(pressure?.capturedAt <= cutoff ? pressure.derivatives : null, cutoff);
  const flows = recent.map((row) => imbalance(row.buyBtc, row.sellBtc));
  const [spot = null, last, before] = flows;
  const observed = flows.filter(Number.isFinite);
  const side = spot != null && spot !== 0 ? Math.sign(spot) : null;
  const priorTotal = prior && prior.bidBtc + prior.askBtc;
  return {
    pressure_spot: spot,
    pressure_age: recent.length ? (cutoff - recent[0].endAt) / 1000 : null,
    pressure_persistence:
      observed.length >= 2
        ? observed.reduce((sum, value) => sum + Math.sign(value), 0) / observed.length
        : null,
    pressure_acceleration: [spot, last, before].every(Number.isFinite)
      ? spot - 2 * last + before
      : null,
    pressure_exhaustion: [spot, last].every(Number.isFinite)
      ? Math.abs(last) - Math.abs(spot)
      : null,
    pressure_priceOpposition:
      side && recent[0].moveBps !== 0 ? Number(side * recent[0].moveBps < 0) : null,
    pressure_absorption:
      side && recent[0].baselineRmsBps > 0
        ? Math.abs(spot) / (1 + Math.abs(recent[0].moveBps) / recent[0].baselineRmsBps)
        : null,
    pressure_book: imbalance(depth?.bidBtc, depth?.askBtc),
    pressure_liquidityChange:
      priorTotal > 0 ? (depth.bidBtc + depth.askBtc) / priorTotal - 1 : null,
    pressure_bidChange: prior?.bidBtc > 0 ? depth.bidBtc / prior.bidBtc - 1 : null,
    pressure_askChange: prior?.askBtc > 0 ? depth.askBtc / prior.askBtc - 1 : null,
    pressure_futures: futures,
    pressure_liquidations: liquidations,
    pressure_liquidationAlignment:
      liquidations !== null && Number.isFinite(move) ? liquidations * move : null,
    pressure_spotFuturesGap: [spot, futures].every(Number.isFinite)
      ? Math.abs(spot - futures) / 2
      : null,
  };
};
