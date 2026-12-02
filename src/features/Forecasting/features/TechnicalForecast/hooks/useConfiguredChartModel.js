import { useEffect, useState } from 'react';
import { useGetChartForecastModelQuery } from '@/services/research/chartModel/chartModel.api';
import { loadChartModelArtifact } from '../utils/chartModel.utils';

const useConfiguredChartModel = () => {
  const query = useGetChartForecastModelQuery(undefined, {
    refetchOnFocus: true,
    refetchOnReconnect: true,
    pollingInterval: 60_000,
  });
  const candidate = query.currentData?.model;
  const [verified, setVerified] = useState(null);
  useEffect(() => {
    if (!candidate || candidate.provenance !== 'original-recording') return;
    let current = true;
    loadChartModelArtifact(candidate).then(
      (model) => {
        if (current)
          setVerified({ candidate, model, modelAvailableAt: Date.now(), status: 'ready' });
      },
      () => {
        if (current) setVerified({ candidate, status: 'unavailable' });
      },
    );
    return () => {
      current = false;
    };
  }, [candidate]);

  if (query.isError) return { status: 'unavailable' };
  if (!query.currentData) return { status: 'loading' };
  if (candidate === null) return { status: 'not-configured' };
  if (candidate?.provenance !== 'original-recording') return { status: 'unavailable' };
  return verified?.candidate === candidate ? verified : { status: 'loading' };
};

export default useConfiguredChartModel;
