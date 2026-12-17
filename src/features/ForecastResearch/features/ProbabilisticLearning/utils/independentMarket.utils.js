import {
  isCoinbaseMinuteSeries,
  isMarketTime,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const minute = 60_000;
const hour = 60 * minute;
const windowMinutes = 15;
const positive = (price) => Number.isFinite(price) && price > 0;
const side = (change) => (change > 0 ? 'UP' : change < 0 ? 'DOWN' : null);

// Never slide the window back to fill a gap, combine revisions or span a missing minute.
const readWindow = (rows, endAt, clock) => {
  if (!Array.isArray(rows)) return null;
  const first = endAt - windowMinutes * minute;
  const bars = rows
    .filter((row) => row?.[clock] >= first && row[clock] < endAt)
    .sort((a, b) => a[clock] - b[clock]);
  if (bars.length !== windowMinutes) return null;
  return bars.every(
    (bar, index) =>
      bar[clock] === first + index * minute &&
      [bar.open, bar.high, bar.low, bar.close].every(positive) &&
      bar.low <= Math.min(bar.open, bar.close) &&
      bar.high >= Math.max(bar.open, bar.close) &&
      Number.isFinite(bar.volume) &&
      bar.volume >= 0,
  )
    ? bars
    : null;
};

// Subtract first so equal closes remain tied even with fractional USD prices.
const towardMean = (bars, price) => {
  const gap = bars.reduce((sum, bar) => sum + (bar.close - price), 0) / bars.length;
  return Math.abs(gap) <= Number.EPSILON * price ? 0 : gap;
};

// The price can be outside the earlier high/low range. Keep that information
// continuous. A zero denominator leaves a ratio unobserved, with no implied side.
const measureMarket = (bars, price) => {
  const { open, close, high, low } = bars.at(-1);
  const moves = bars.slice(1).map((bar, index) => Math.log(bar.close / bars[index].close));
  const pathLength = moves.reduce((sum, move) => sum + Math.abs(move), 0);
  const netMove = moves.reduce((sum, move) => sum + move, 0);
  const realizedVariance = (steps) => steps.reduce((sum, move) => sum + move ** 2, 0);
  const totalVariance = realizedVariance(moves);
  const volume = bars.reduce((sum, bar) => sum + bar.volume, 0);
  const floor = Math.min(...bars.map((bar) => bar.low));
  const ceiling = Math.max(...bars.map((bar) => bar.high));
  return {
    return1: moves.at(-1),
    return5: Math.log(close / bars.at(-6).close),
    realizedVolatility: Math.sqrt(totalVariance),
    body: Math.log(close / open),
    upperWick: Math.log(high / Math.max(open, close)),
    lowerWick: Math.log(Math.min(open, close) / low),
    logVolume: Math.log1p(volume),
    volumeShare5: volume ? bars.slice(-5).reduce((sum, bar) => sum + bar.volume, 0) / volume : null,
    range: Math.log(ceiling / floor),
    positionInRange: ceiling > floor ? (price - floor) / (ceiling - floor) : null,
    trendEfficiency: pathLength ? Math.abs(netMove) / pathLength : null,
    varianceShare5: totalVariance ? realizedVariance(moves.slice(-5)) / totalVariance : null,
  };
};

// Fresh diagnostic for native packets. Take only completed Coinbase one-minute
// observations from this vintage. Neither baseline reads a classifier output.
export const readIndependentMarket = (bars, decisionAt) => {
  if (!isMarketTime(decisionAt)) return null;
  const recent = readWindow(bars, Math.floor(decisionAt / minute) * minute, 'startAt');
  if (
    !recent?.every(
      (bar) =>
        isCoinbaseMinuteSeries(bar) &&
        bar.intervalSeconds === 60 &&
        bar.boundary === '[start,end)' &&
        bar.endAt === bar.startAt + minute &&
        bar.firstEventAt === bar.endAt &&
        bar.lastEventAt === bar.endAt &&
        bar.revisionCutoff === decisionAt &&
        isMarketTime(bar.availableAt) &&
        bar.endAt <= bar.availableAt &&
        bar.availableAt <= decisionAt &&
        bar.state === 'complete' &&
        bar.reason === null &&
        bar.expectedSampleCount === 1 &&
        bar.sampleCount === 1 &&
        bar.volumeUnit === 'BTC',
    )
  )
    return null;
  const price = recent.at(-1).close;
  return {
    features: measureMarket(recent, price),
    momentum: side(price - recent.at(-6).close),
    reversion: side(towardMean(recent.slice(-6, -1), price)),
  };
};

// Common archive/native experiment. The caller verifies the cache digest and
// opening receipt. An older hour downloaded later is ineligible even if all its
// candles predate the decision. Keep the intervening gap explicit in the inputs.
export const readHourlyMarket = (page, anchor, decisionAt) => {
  if (!isMarketTime(decisionAt)) return null;
  const endAt = Math.floor(decisionAt / hour) * hour;
  if (
    page?.startsAt !== endAt - hour ||
    page.endsAt !== endAt ||
    !isMarketTime(page.receivedAt) ||
    !isMarketTime(page.availableAt) ||
    page.receivedAt < endAt ||
    page.availableAt < page.receivedAt ||
    page.availableAt > decisionAt ||
    !Array.isArray(page.conflicts) ||
    page.conflicts.some((time) => time >= endAt - windowMinutes * minute && time < endAt) ||
    !positive(anchor?.price) ||
    !isMarketTime(anchor.eventAt) ||
    anchor.eventAt % minute ||
    anchor.eventAt <= endAt ||
    decisionAt - anchor.eventAt >= 2 * minute ||
    !isMarketTime(anchor.availableAt) ||
    anchor.availableAt < anchor.eventAt ||
    anchor.availableAt > decisionAt
  )
    return null;
  const recent = readWindow(page.minutes, endAt, 'time');
  if (!recent) return null;
  const { price } = anchor;
  const hourClose = recent.at(-1).close;
  const gap = towardMean(recent, price);
  return {
    features: {
      ...measureMarket(recent, price),
      returnSinceHour: Math.log(price / hourClose),
      distanceFromMean: Math.log(price / (price + gap)),
      elapsedMinutes: (anchor.eventAt - endAt) / minute,
    },
    momentum: side(price - hourClose),
    reversion: side(gap),
  };
};
