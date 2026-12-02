import {
  assertResearchRequest,
  readResearchRequestBody,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';
import {
  readForecastMonitorHistory,
  saveForecastMonitorIssue,
} from '@/services/research/forecastMonitor/forecastMonitor.service';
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

export const POST = async (request) => {
  const recordedAt = Date.now();
  try {
    assertResearchRequest(request, { write: true });
    const body = await readResearchRequestBody(request);
    const receipt = await saveForecastMonitorIssue(body, recordedAt);
    return researchResponse(receipt, { status: receipt.duplicate ? 200 : 201 });
  } catch (error) {
    return researchErrorResponse(error);
  }
};
