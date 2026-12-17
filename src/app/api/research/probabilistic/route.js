import {
  assertResearchRequest,
  researchResponse,
  researchErrorResponse,
} from '@/services/research/research.http';
import {
  readProbabilisticReport,
  getTrainingProgress,
} from '@/services/research/research.repository';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const progress = new URL(request.url).searchParams.get('view') === 'progress';
    return researchResponse(
      progress ? await getTrainingProgress() : await readProbabilisticReport(),
    );
  } catch (error) {
    return researchErrorResponse(error);
  }
};
