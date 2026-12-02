import {
  assertResearchRequest,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';
import { readForecastMonitorHistory } from '@/services/research/forecastMonitor/forecastMonitor.service';
import { getMonitorFilters } from '@/services/research/forecastMonitor/forecastMonitorValidation.service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const filters = getMonitorFilters(new URL(request.url).searchParams);
    return researchResponse(await readForecastMonitorHistory(filters));
  } catch (error) {
    return researchErrorResponse(error);
  }
};
