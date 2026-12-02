import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const kalshiApi = createApi({
  reducerPath: 'kalshiApi',
  baseQuery: fetchBaseQuery({ baseUrl: '/api/kalshi/', timeout: 20_000 }),
  endpoints: (builder) => ({
    getKalshiMarkets: builder.query({
      query: () => ({ url: 'markets', cache: 'no-store' }),
    }),
    getKalshiMarket: builder.query({
      query: (ticker) => ({ url: `markets/${encodeURIComponent(ticker)}`, cache: 'no-store' }),
    }),
    getKalshiChartBenchmark: builder.query({
      query: () => ({ url: 'benchmark', params: { chartEvidence: '1' }, cache: 'no-store' }),
      transformResponse: ({ chartReferenceBatch, ...benchmark }) => ({
        benchmark,
        chartReferenceBatch: chartReferenceBatch ?? null,
      }),
    }),
  }),
});

export const {
  useGetKalshiMarketsQuery,
  useGetKalshiMarketQuery,
  useGetKalshiChartBenchmarkQuery,
} = kalshiApi;
