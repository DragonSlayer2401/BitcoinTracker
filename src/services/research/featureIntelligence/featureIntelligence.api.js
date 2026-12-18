import { researchApi } from '../research.api';

const featureIntelligenceApi = researchApi
  .enhanceEndpoints({
    addTagTypes: ['FeatureIntelligence'],
  })
  .injectEndpoints({
    endpoints: (builder) => ({
      getFeatureIntelligence: builder.query({
        query: (params) => ({ url: 'feature-intelligence', params, cache: 'no-store' }),
        providesTags: ['FeatureIntelligence'],
        keepUnusedDataFor: 10,
      }),
    }),
  });

export const { useGetFeatureIntelligenceQuery } = featureIntelligenceApi;
export const refreshFeatureIntelligence = () =>
  featureIntelligenceApi.util.invalidateTags(['FeatureIntelligence']);
