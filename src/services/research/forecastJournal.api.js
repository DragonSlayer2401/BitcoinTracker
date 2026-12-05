import { researchApi } from './research.api';

const forecastJournalApi = researchApi.injectEndpoints({
  endpoints: (builder) => ({
    getForecastJournal: builder.query({
      query: (before) => ({
        url: 'forecast-journal',
        params: { view: 'calls', before },
        cache: 'no-store',
      }),
    }),
  }),
});

export const { useGetForecastJournalQuery } = forecastJournalApi;
