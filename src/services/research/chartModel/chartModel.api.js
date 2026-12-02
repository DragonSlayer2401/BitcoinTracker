import { researchApi } from '../research.api';

const chartModelApi = researchApi.injectEndpoints({
  endpoints: (builder) => ({
    getChartForecastModel: builder.query({
      query: () => ({ url: 'chart-model', cache: 'no-store' }),
    }),
  }),
});

export const { useGetChartForecastModelQuery } = chartModelApi;
