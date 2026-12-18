import {
  assertResearchRequest,
  researchResponse,
  researchErrorResponse,
} from '@/services/research/research.http';
import { getFeatureIntelligence } from '@/services/research/research.repository';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const parameters = new URL(request.url).searchParams;
    return researchResponse(
      await getFeatureIntelligence({ id: parameters.get('id'), model: parameters.get('model') }),
    );
  } catch (error) {
    return researchErrorResponse(error);
  }
};
