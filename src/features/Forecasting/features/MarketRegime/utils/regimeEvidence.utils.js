import {
  pressureDefinition,
  pressureThresholdBps,
} from '@/features/MarketData/utils/marketPressure.utils';

const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const imbalance = (positive, negative) =>
  [positive, negative].every(nonnegative) && positive + negative > 0
    ? (positive - negative) / (positive + negative)
    : 0;
const aligned = (flow, move, minimum) =>
  Math.abs(flow) >= minimum && Math.sign(flow) === Math.sign(move);

// A price shock alone cannot establish a crisis. Inspect the most recent
// complete, unusual execution bucket and independent depth or derivatives.
const readDisruption = (pressure, cutoff, config) => {
  const fresh = (time, age = config.pressureAgeMs) =>
    Number.isSafeInteger(time) && time > 0 && time <= cutoff && cutoff - time <= age;
  const sources = [];
  const spot =
    pressure?.source === 'coinbase-btc-usd' &&
    !pressure.reason &&
    pressure.definition === pressureDefinition &&
    fresh(pressure.capturedAt) &&
    Array.isArray(pressure.windows);
  if (spot) {
    const row = pressure.windows
      .filter(
        (item) =>
          item &&
          fresh(item.endAt, 30_000) &&
          item.endAt - item.startAt === 15_000 &&
          item.endAt % 15_000 === 0 &&
          Number.isSafeInteger(item.availableAt) &&
          item.endAt <= item.availableAt &&
          item.availableAt <= pressure.capturedAt,
      )
      .sort((a, b) => b.endAt - a.endAt)[0];
    const flow = imbalance(row?.buyBtc, row?.sellBtc);
    if (
      nonnegative(row?.baselineRmsBps) &&
      Number.isFinite(row.moveBps) &&
      Math.abs(row.moveBps) >= pressureThresholdBps(row.baselineRmsBps) &&
      aligned(flow, row.moveBps, config.spotImbalance)
    ) {
      sources.push({ name: 'Coinbase aggressive trades', sign: Math.sign(flow) });
    }
    const depth = pressure.depth;
    if (
      depth?.basisPoints === 10 &&
      fresh(depth.receivedAt) &&
      depth.receivedAt <= pressure.capturedAt &&
      (depth.eventAt == null || (fresh(depth.eventAt) && depth.eventAt <= depth.receivedAt))
    ) {
      const skew = imbalance(depth.bidBtc, depth.askBtc);
      if (Math.abs(skew) >= config.depthImbalance)
        sources.push({ name: 'Coinbase order book', sign: Math.sign(skew) });
    }
  }
  const futures = pressure?.derivatives;
  if (
    futures?.source === 'bybit-linear' &&
    futures.symbol === 'BTCUSDT' &&
    fresh(futures.asOf) &&
    futures.status === 'live' &&
    futures.quality?.available === true &&
    fresh(futures.quality.lastTradeAt) &&
    futures.quality.lastTradeAt <= futures.asOf
  ) {
    const trades = futures.windows?.[60];
    const flow = imbalance(trades?.buyBtc, trades?.sellBtc);
    if (
      trades?.available &&
      (trades.endAt === undefined || trades.endAt === futures.asOf) &&
      Number.isFinite(trades.logReturn) &&
      aligned(flow, trades.logReturn, config.futuresImbalance)
    )
      sources.push({ name: 'Bybit futures trades', sign: Math.sign(flow) });
    const liquidations = futures.liquidations?.windows?.[60];
    if (
      futures.liquidations?.available &&
      liquidations?.available &&
      liquidations.count > 0 &&
      (liquidations.endAt === undefined || liquidations.endAt === futures.asOf) &&
      [liquidations.longBtc, liquidations.shortBtc].every(nonnegative) &&
      Math.abs(liquidations.shortBtc - liquidations.longBtc) >= config.liquidationBtc &&
      fresh(futures.quality.lastLiquidationAt, 60_000) &&
      futures.quality.lastLiquidationAt <= futures.asOf
    )
      sources.push({
        name: 'Bybit liquidations',
        sign: Math.sign(liquidations.shortBtc - liquidations.longBtc),
      });
  }
  const sign = Math.sign(sources.reduce((sum, item) => sum + item.sign, 0));
  const agreeing = sources.filter((item) => item.sign === sign);
  return {
    sign,
    sources: agreeing.map((item) => item.name),
    availableAt: Math.max(spot ? pressure.capturedAt : 0, fresh(futures?.asOf) ? futures.asOf : 0),
  };
};

const descriptions = {
  trending:
    'Continuation and momentum carry more weight. A countertrend reversal needs stronger evidence.',
  ranging:
    'Repeated tests of support and resistance favor rejection and a return toward the middle of the range.',
  choppy:
    'Short moves and chart patterns carry less weight. Directional changes need stronger confirmation.',
  transitional: 'Signals are mixed. Give less weight to a breakout until the direction holds.',
  crisis:
    'Extreme movement has independent confirmation. Trade pressure and liquidity matter more than chart patterns.',
};

export const weightRegimeEvidence = (current, pressure, cutoff, config) => {
  const { regime, volatility, readings, confidence } = current;
  const trending = ['bullish', 'bearish'].includes(regime);
  const disruption = volatility === 'extreme' ? readDisruption(pressure, cutoff, config) : null;
  const crisis = Boolean(disruption && disruption.sources.length >= 2);
  const key = crisis ? 'crisis' : trending ? 'trending' : regime;
  const weights = { ...config.weights[key] };
  if (readings.persistence === 'positive') weights.continuation *= 1 + config.persistenceAdjustment;
  if (readings.persistence === 'negative') weights.reversal *= 1 + config.persistenceAdjustment;
  if (current.breakout) weights.breakout *= 1.12;
  if (current.exhaustion) weights.continuation *= 0.8;
  const scale = Math.min(2, config.weightScale) * (crisis ? 1 : confidence);
  for (const family of Object.keys(weights))
    weights[family] = Math.max(0.1, 1 + (weights[family] - 1) * scale);
  const multiplier = crisis
    ? 1
    : volatility === 'extreme'
      ? 0.65
      : volatility === 'elevated'
        ? 0.4
        : volatility === 'low'
          ? 0.1
          : 0.22;
  return {
    ...current,
    availableAt: crisis
      ? Math.max(current.availableAt, disruption.availableAt)
      : current.availableAt,
    crisis,
    crisisSources: crisis ? disruption.sources : [],
    pressureDirection: crisis ? (disruption.sign > 0 ? 'bullish' : 'bearish') : null,
    weights: {
      ...weights,
      pressure: crisis ? config.pressureWeight * scale : 0,
      context: config.contextWeight * scale,
      supertrendMinimumBars: config.supertrendMinimumBars,
      selectionMargin: config.selectionMargin,
      unconfirmed: 1 - Math.min(1, config.weightScale) * config.unconfirmedPenalty,
      smallMove: 1 - Math.min(1, config.weightScale) * config.smallMovePenalty,
    },
    invalidationBuffer: (readings.atr ?? 0) * multiplier,
    patternReliability:
      crisis || regime === 'choppy'
        ? 'low'
        : (trending || regime === 'ranging') && confidence >= 0.65
          ? 'high'
          : 'moderate',
    explanation: descriptions[key],
  };
};
