import 'server-only';
import { readFile } from 'node:fs/promises';
import { loadChartModelArtifact } from '../../../features/Forecasting/features/TechnicalForecast/utils/chartModel.utils';
import { ResearchDataError } from '../researchDataError';

export const getConfiguredChartModel = async () => {
  const path = process.env.CHART_FORECAST_MODEL_PATH;
  if (!path) return { model: null };
  try {
    const artifact = JSON.parse(await readFile(path, 'utf8'));
    const model = await loadChartModelArtifact(artifact);
    if (model.provenance === 'original-recording' && model.sourceId === 'coinbase-btc-usd')
      return { model };
  } catch {
    // The configured local path and the contents of a rejected file stay on the server.
  }
  throw new ResearchDataError('Configured chart model unavailable.', 503);
};
