import { researchApi } from '../research.api';
const probabilisticApi = researchApi.injectEndpoints({
  endpoints: (builder) => ({
    getTrainingProgress: builder.query({
      query: () => ({ url: 'probabilistic?view=progress', cache: 'no-store' }),
    }),
    getProbabilisticReport: builder.query({
      query: () => ({ url: 'probabilistic', cache: 'no-store' }),
    }),
  }),
});
export const { useGetProbabilisticReportQuery, useGetTrainingProgressQuery } = probabilisticApi;
