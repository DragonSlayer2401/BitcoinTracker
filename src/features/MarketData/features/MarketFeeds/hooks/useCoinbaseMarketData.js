import { useGetCandlesQuery, useGetTickerQuery } from '@/services/coinbase/coinbase.api';
import useCoinbaseStream from './useCoinbaseStream';

const EMPTY_CANDLES = [];
const STREAM_FALLBACK_DELAY_MS = 5000;
const MAXIMUM_QUOTE_AGE_MS = 20_000;
const ALLOWED_CLOCK_SKEW_MS = 5000;
const CANDLE_DURATION_MS = 60_000;

/** Own Coinbase subscriptions, stream fallback, and the freshness of the displayed feed. */
export default function useCoinbaseMarketData(now) {
  const stream = useCoinbaseStream();
  const quoteQuery = useGetTickerQuery(undefined, {
    pollingInterval: 5000,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const candleQuery = useGetCandlesQuery(undefined, {
    pollingInterval: CANDLE_DURATION_MS,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });

  // REST keeps estimates available while the execution stream reconnects or gathers history.
  const hasStreamTicker = Boolean(
    stream.ticker && now - stream.ticker.receivedAt <= STREAM_FALLBACK_DELAY_MS,
  );
  const ticker = hasStreamTicker ? stream.ticker : quoteQuery.data;
  const candles = candleQuery.data || EMPTY_CANDLES;
  const quoteAge = ticker && now ? now - ticker.time : null;
  const isQuoteFresh =
    quoteAge !== null &&
    quoteAge <= MAXIMUM_QUOTE_AGE_MS &&
    quoteAge >= -ALLOWED_CLOCK_SKEW_MS &&
    now - ticker.receivedAt <= MAXIMUM_QUOTE_AGE_MS &&
    now - ticker.receivedAt >= -ALLOWED_CLOCK_SKEW_MS;
  const hasQuoteError = !hasStreamTicker && quoteQuery.isError;
  const hasRequestError = hasQuoteError || candleQuery.isError;

  const refreshMarketData = () => {
    quoteQuery.refetch();
    candleQuery.refetch();
  };

  return {
    ticker,
    candles,
    candlesAvailableAt: candleQuery.fulfilledTimeStamp,
    hasStreamTicker,
    isQuoteFresh,
    hasQuoteError,
    hasRequestError,
    isRefreshing: quoteQuery.isFetching || candleQuery.isFetching,
    refreshMarketData,
  };
}
