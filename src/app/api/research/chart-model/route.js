import { getConfiguredChartModel } from '@/services/research/chartModel/chartModel.service';
import {
  assertResearchRequest,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    return researchResponse(await getConfiguredChartModel());
  } catch (error) {
    return researchErrorResponse(error);
  }
};
