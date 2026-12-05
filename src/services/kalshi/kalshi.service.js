import 'server-only';
import { fetchKalshiResource as fetchResource } from './kalshi.transport';
export { createKalshiReadHeaders, hasKalshiCredentials } from './kalshi.auth';
import {
  assertKalshiTicker,
  KalshiDataError,
  parseKalshiMarket,
  parseKalshiSeries,
} from './kalshi.validation';

async function fetchSeries() {
  return parseKalshiSeries(await fetchResource('/series/KXBTC15M'));
}

export async function fetchKalshiMarkets() {
  const series = await fetchSeries();
  const maximumClose = Math.floor((Date.now() + 3 * 60 * 60_000) / 1_000);
  // The authoritative series shard prevents crypto markets silently disappearing
  // when an omitted exchange_index defaults to the old matching engine.
  const responses = await Promise.all(
    ['open', 'unopened'].map((status) =>
      fetchResource(
        `/markets?${new URLSearchParams({ series_ticker: 'KXBTC15M', status, limit: '100', exchange_index: String(series.exchangeIndex), max_close_ts: String(maximumClose) })}`,
      ),
    ),
  );
  const receivedAt = Date.now();
  const byTicker = new Map();
  for (const response of responses) {
    if (!Array.isArray(response?.markets) || response.markets.length > 100) {
      throw new KalshiDataError('Kalshi returned invalid Bitcoin markets.');
    }
    for (const row of response.markets) {
      const market = parseKalshiMarket(row, series, receivedAt);
      if (market.expiresAt > receivedAt) byTicker.set(market.ticker, market);
    }
  }
  return {
    markets: [...byTicker.values()]
      .sort((first, second) => first.expiresAt - second.expiresAt)
      .slice(0, 12),
    receivedAt,
  };
}

export async function fetchKalshiMarket(ticker) {
  assertKalshiTicker(ticker);
  const [series, response] = await Promise.all([
    fetchSeries(),
    fetchResource(`/markets/${encodeURIComponent(ticker)}`).catch((error) => {
      if (error.status !== 404) throw error;
      return fetchResource(`/historical/markets/${encodeURIComponent(ticker)}`);
    }),
  ]);
  const market = parseKalshiMarket(response, series);
  if (market.ticker !== ticker) throw new KalshiDataError('Kalshi returned a different market.');
  return market;
}

// A missing opening or reference has no trusted ticker to look up. The close-time
// listing is newest first; only an exact verified schedule match may settle it.
export const fetchKalshiRoundMarket = async ({ startsAt, expiresAt }) => {
  const series = await fetchSeries();
  const query = new URLSearchParams({
    series_ticker: 'KXBTC15M',
    exchange_index: String(series.exchangeIndex),
    max_close_ts: String(expiresAt / 1000 + 1),
    limit: '5',
  });
  const response = await fetchResource('/markets?' + query);
  if (!Array.isArray(response?.markets) || response.markets.length > 5)
    throw new KalshiDataError('Invalid Bitcoin round settlement listing.');
  const matches = response.markets
    .map((row) => parseKalshiMarket(row, series))
    .filter((market) => market.startsAt === startsAt && market.expiresAt === expiresAt);
  if (matches.length) return matches.length === 1 ? matches[0] : null;
  // Older markets move off the current listing. The conventional Eastern-time
  // ticker is only a lookup hint. Independently check its published UTC schedule,
  // including during the repeated hour when daylight saving time ends.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: '2-digit',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
    })
      .formatToParts(expiresAt)
      .map((part) => [part.type, part.value]),
  );
  const ticker = `KXBTC15M-${parts.year}${parts.month.toUpperCase()}${parts.day}${parts.hour}${parts.minute}-${parts.minute}`;
  assertKalshiTicker(ticker);
  const archived = await fetchResource('/historical/markets/' + ticker).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
  if (!archived) return null;
  const market = parseKalshiMarket(archived, series);
  return market.ticker === ticker && market.startsAt === startsAt && market.expiresAt === expiresAt
    ? market
    : null;
};
