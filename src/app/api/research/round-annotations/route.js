import { createRoundChartAnnotations } from '@/features/Forecasting/features/ChartAnnotations/utils/roundChartAnnotations.utils';
import {
  readOpeningRound,
  readRoundAssessmentHistory,
} from '@/services/research/research.repository';
import { requestedRound } from '@/services/research/openingRound/roundRequest.service';
import {
  assertResearchRequest,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';
import {
  getResearchPage,
  isResearchTimestamp,
  ResearchDataError,
} from '@/services/research/research.validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const params = new URL(request.url).searchParams;
    const round = requestedRound(params);
    for (const name of params.keys()) {
      if (
        !['startsAt', 'asOf', 'after', 'limit'].includes(name) ||
        params.getAll(name).length !== 1
      )
        throw new ResearchDataError('Use one value per round annotation parameter.', 400);
    }
    const now = Date.now();
    const cutoff = params.get('asOf');
    const asOf = cutoff === null ? now : /^\d+$/.test(cutoff) ? Number(cutoff) : null;
    if (!isResearchTimestamp(asOf) || asOf > now)
      throw new ResearchDataError('Choose an observation time through the present.', 400);
    const page = getResearchPage({
      after: params.get('after') ?? 0,
      limit: params.get('limit') ?? 100,
    });
    if (page.after && cutoff === null)
      throw new ResearchDataError('Continue with the observation time from the first page.', 400);
    const [opening, history] = await Promise.all([
      readOpeningRound(round, asOf),
      readRoundAssessmentHistory(round, page, { asOf, includePrevious: true }),
    ]);
    return researchResponse({
      ...createRoundChartAnnotations({
        opening,
        assessments: history.rows,
        previousAssessment: history.previous,
        asOf,
      }),
      round,
      nextCursor: history.nextCursor,
    });
  } catch (error) {
    return researchErrorResponse(error);
  }
};
