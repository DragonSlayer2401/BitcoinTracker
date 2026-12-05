import { coinbaseApi } from '../coinbase/coinbase.api';
import { getStructureRefreshInterval } from './marketStructureHistory.service';

const marketStructureHistoryApi = coinbaseApi.injectEndpoints({
  endpoints: (builder) => ({
    getStructureHistory: builder.query({
      query: (source) => ({
        url: 'structure-history',
        params: { source },
        cache: 'no-store',
        timeout: 45_000,
      }),
      keepUnusedDataFor: 3600,
    }),
  }),
});

const { useQueryState, useQuerySubscription } =
  marketStructureHistoryApi.endpoints.getStructureHistory;

export const useStructureHistory = (sourceId, enabled = true) => {
  const observation = useQueryState(sourceId, { skip: !enabled });
  useQuerySubscription(sourceId, {
    skip: !enabled,
    pollingInterval: getStructureRefreshInterval(
      observation.isError ? null : observation.currentData?.status,
      sourceId,
    ),
    refetchOnReconnect: true,
  });
  return observation;
};
