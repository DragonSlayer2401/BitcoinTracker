import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const coinbaseApi = createApi({
  reducerPath: 'coinbaseApi',
  baseQuery: fetchBaseQuery({ baseUrl: '/api/market/', timeout: 10_000 }),
  endpoints: (builder) => ({
    getTicker: builder.query({
      query: () => ({ url: 'ticker', cache: 'no-store' }),
    }),
    getCandles: builder.query({
      query: () => ({ url: 'candles', cache: 'no-store' }),
    }),
    getCoinbaseTradeForecast: builder.query({
      query: () => ({ url: 'trade-forecast', cache: 'no-store' }),
    }),
    getCoinbaseTradePrice: builder.query({
      query: () => ({ url: 'trade-forecast', params: { view: 'trade' }, cache: 'no-store' }),
    }),
  }),
});

export const { useGetTickerQuery, useGetCandlesQuery, useGetCoinbaseTradeForecastQuery } =
  coinbaseApi;

// Observe either cached public trade response. New quote requests require only
// the most recent page, independently of forecast backfill.
export const useCoinbaseTradePriceQuery = (needsTradePrice) => {
  const endpoint = coinbaseApi.endpoints.getCoinbaseTradePrice;
  const price = endpoint.useQueryState(undefined);
  const forecast = coinbaseApi.endpoints.getCoinbaseTradeForecast.useQueryState(undefined);
  endpoint.useQuerySubscription(undefined, {
    skip: !needsTradePrice,
    pollingInterval: 5000,
    refetchOnReconnect: true,
  });
  return { price, forecast };
};
