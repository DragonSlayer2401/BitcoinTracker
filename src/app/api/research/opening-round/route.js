import { after } from 'next/server';
import {
  advanceWebOpeningRound,
  readScheduledOpening,
} from '@/services/research/openingRound/openingRound.service';
import {
  assertEmptyRoundHeartbeat,
  requestedRound,
} from '@/services/research/openingRound/roundRequest.service';
import {
  assertResearchRequest,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';
import { ResearchDataError } from '@/services/research/researchDataError';
import { startLocalOpeningRecorder } from '@/services/research/openingRound/openingRoundScheduler.service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const params = new URL(request.url).searchParams;
    const round = requestedRound(params);
    if (params.size !== 1)
      throw new ResearchDataError('Choose a scheduled 15-minute UTC opening.', 400);
    return researchResponse(await readScheduledOpening(round, Date.now()));
  } catch (error) {
    return researchErrorResponse(error);
  }
};

export const POST = async (request) => {
  try {
    assertResearchRequest(request, { write: true });
    await assertEmptyRoundHeartbeat(request);
    // A dev server already running when the startup hook was added can adopt it on reload.
    if (process.env.NODE_ENV === 'development') startLocalOpeningRecorder();
    return researchResponse(await advanceWebOpeningRound(after));
  } catch (error) {
    return researchErrorResponse(error);
  }
};
