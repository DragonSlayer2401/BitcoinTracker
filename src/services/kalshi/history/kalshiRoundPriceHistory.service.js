import 'server-only';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { fetchKalshiResource } from '../kalshi.transport';
import { assertKalshiTicker, KalshiDataError } from '../kalshi.validation';

const minute = 60_000;
const roundDuration = 15 * minute;
const readTradePrice = (value) => {
  const microdollars = parseDecimalUnits(value, 6);
  if (microdollars === null || microdollars < 0n || microdollars > 1_000_000n)
    throw new KalshiDataError('Invalid trade price in Kalshi round history.');
  return Number(microdollars) / 100;
};

// https://docs.kalshi.com/api-reference/market/get-market-candlesticks
// https://docs.kalshi.com/api-reference/historical/get-historical-market-candlesticks
export const fetchKalshiRoundPriceHistory = async (
  { ticker, startsAt, expiresAt, asOf, includeMinutes = false },
  request = fetchKalshiResource,
) => {
  assertKalshiTicker(ticker);
  if (
    !Number.isSafeInteger(startsAt) ||
    startsAt <= 0 ||
    startsAt % roundDuration !== 0 ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt !== startsAt + roundDuration ||
    !Number.isSafeInteger(asOf) ||
    asOf < startsAt
  )
    throw new KalshiDataError('Expected a scheduled 15-minute round and observation time.', 400);

  const history = {
    ticker,
    startsAt,
    expiresAt,
    throughAt: startsAt,
    highYesBps: null,
    lowYesBps: null,
    complete: false,
    ...(includeMinutes && { tradeMinutes: [] }),
  };
  const end = Math.floor(Math.min(asOf, expiresAt) / minute) * minute;
  if (end === startsAt) return history;
  const query = `?start_ts=${startsAt / 1000}&end_ts=${end / 1000}&period_interval=1`;
  let response;
  let historical;
  try {
    response = await request(`/series/KXBTC15M/markets/${ticker}/candlesticks${query}`);
    historical =
      response?.ticker === ticker && response.candlesticks?.length === 0 && asOf >= expiresAt;
  } catch (error) {
    if (error.status !== 404) throw error;
    historical = true;
  }
  if (historical) response = await request(`/historical/markets/${ticker}/candlesticks${query}`);
  if (response?.ticker !== ticker || !Array.isArray(response.candlesticks))
    throw new KalshiDataError('Kalshi returned a different market or invalid round history.');

  const minutes = new Set();
  for (const candle of response.candlesticks) {
    const at = candle?.end_period_ts * 1000;
    if (
      !Number.isSafeInteger(candle?.end_period_ts) ||
      !Number.isSafeInteger(at) ||
      at % minute !== 0
    )
      throw new KalshiDataError('Invalid Kalshi candle timestamp.');
    // The API may include the candle ending exactly at start_ts; it precedes this round.
    if (at <= startsAt || at > end) continue;
    if (minutes.has(at)) throw new KalshiDataError('Duplicate Kalshi round candle.');
    const volume = parseDecimalUnits(historical ? candle.volume : candle.volume_fp, 2);
    if (volume == null || volume < 0n || !candle.price || typeof candle.price !== 'object')
      throw new KalshiDataError('Invalid Kalshi candle trade data.');
    const high = historical ? candle.price.high : candle.price.high_dollars;
    const low = historical ? candle.price.low : candle.price.low_dollars;
    if (volume > 0n) {
      const highBps = readTradePrice(high);
      const lowBps = readTradePrice(low);
      if (lowBps > highBps) throw new KalshiDataError('Invalid Kalshi trade price range.');
      history.highYesBps = Math.max(history.highYesBps ?? highBps, highBps);
      history.lowYesBps = Math.min(history.lowYesBps ?? lowBps, lowBps);
    } else if (high != null || low != null) {
      throw new KalshiDataError('Kalshi reported trade prices with zero candle volume.');
    }
    minutes.add(at);
    if (includeMinutes)
      history.tradeMinutes.push({
        startAt: at - minute,
        highMicros: volume > 0n ? Math.round(readTradePrice(high) * 100) : null,
        lowMicros: volume > 0n ? Math.round(readTradePrice(low) * 100) : null,
      });
    history.throughAt = Math.max(history.throughAt, at);
  }
  history.complete = minutes.size === 15;
  return history;
};
