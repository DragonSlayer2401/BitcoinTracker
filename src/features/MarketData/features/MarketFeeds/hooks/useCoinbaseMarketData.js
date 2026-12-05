import {
  useGetCandlesQuery,
  useGetTickerQuery,
  useCoinbaseTradePriceQuery,
} from '@/services/coinbase/coinbase.api';
import useCoinbaseStream from './useCoinbaseStream';
import {
  readCoinbaseResponseTrade,
  readFreshCoinbaseTrade,
} from '../../../utils/coinbaseTrade.utils';

const EMPTY_CANDLES = [];
const STREAM_FALLBACK_DELAY_MS = 5000;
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
  const cutoff = now > 0 ? Math.max(now, Date.now()) : now;
  const streamObservations = [stream.ticker, stream.trade].filter(
    (value) =>
      readFreshCoinbaseTrade(value, value?.receivedAt, cutoff) &&
      cutoff - value.receivedAt <= STREAM_FALLBACK_DELAY_MS,
  );
  // A ticker reports the last execution; a match is a single BTC-USD trade.
  const streaming = streamObservations.sort((a, b) => b.time - a.time)[0];
  const rest = quoteQuery.currentData;
  const restAvailableAt = quoteQuery.fulfilledTimeStamp;
  const freshRest = readFreshCoinbaseTrade(rest, restAvailableAt, cutoff);
  const archived = useCoinbaseTradePriceQuery(cutoff > 0 && !streaming && !freshRest);
  const candidates = [
    {
      quote: streaming,
      availableAt: streaming?.receivedAt,
      source: streaming === stream.trade ? 'trade' : 'ticker',
    },
    { quote: freshRest && rest, availableAt: restAvailableAt, source: 'rest' },
    ...[archived.price, archived.forecast].map((query) => ({
      quote: readCoinbaseResponseTrade(query, cutoff),
      availableAt: query?.fulfilledTimeStamp,
      source: 'trade-history',
    })),
  ];
  const latest = candidates
    .filter(({ quote }) => quote)
    .sort((a, b) => b.quote.time - a.quote.time)[0];
  const ticker = latest?.quote ?? rest;
  const tickerAvailableAt = latest?.availableAt ?? restAvailableAt;
  const hasStreamTicker = Boolean(streaming && latest?.quote === streaming);
  const candles = candleQuery.data || EMPTY_CANDLES;
  const isQuoteFresh = Boolean(latest);
  const hasQuoteError = !isQuoteFresh && quoteQuery.isError;
  const hasRequestError = hasQuoteError || candleQuery.isError;

  const refreshMarketData = () => {
    quoteQuery.refetch();
    candleQuery.refetch();
  };

  return {
    ticker,
    tickerAvailableAt,
    tickerSource: latest?.source ?? 'rest',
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
