import { after } from 'next/server';
import {
  assertResearchRequest,
  researchResponse,
  researchErrorResponse,
  getResearchRequestPage,
} from '@/services/research/research.http';
import { ResearchDataError } from '@/services/research/researchDataError';
import {
  assertEmptyRoundHeartbeat,
  requestedRound,
} from '@/services/research/openingRound/roundRequest.service';
import {
  readRoundAssessment,
  readRoundAssessmentHistory,
} from '@/services/research/research.repository';
import { advanceWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const params = new URL(request.url).searchParams;
    const round = requestedRound(params);
    if (params.size === 1)
      return researchResponse({ assessment: await readRoundAssessment(round) });
    if (
      params.get('history') !== '1' ||
      [...params.keys()].some(
        (name) =>
          !['startsAt', 'history', 'after', 'limit'].includes(name) ||
          params.getAll(name).length !== 1,
      )
    )
      throw new ResearchDataError('Choose the latest assessment or its paginated history.', 400);
    return researchResponse(
      await readRoundAssessmentHistory(round, getResearchRequestPage(request)),
    );
  } catch (error) {
    return researchErrorResponse(error);
  }
};

export const POST = async (request) => {
  try {
    assertResearchRequest(request, { write: true });
    await assertEmptyRoundHeartbeat(request);
    return researchResponse({ assessment: await advanceWebRoundMonitoring(after) });
  } catch (error) {
    return researchErrorResponse(error);
  }
};
