import {
  assertResearchRequest,
  researchErrorResponse,
  researchResponse,
} from '@/services/research/research.http';
import { readForecastJournal } from '@/services/research/research.repository';
import { getForecastJournalCursor } from '@/services/research/forecastJournal/forecastJournal.repository';
import { ResearchDataError } from '@/services/research/researchDataError';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  try {
    assertResearchRequest(request);
    const params = new URL(request.url).searchParams;
    const view = params.get('view');
    if (
      (view !== null && view !== 'calls') ||
      [...params.keys()].some(
        (name) => !['before', 'view'].includes(name) || params.getAll(name).length !== 1,
      )
    )
      throw new ResearchDataError('Use view=calls for predictions or before for an older page.');
    const before = getForecastJournalCursor(params.get('before'));
    return researchResponse(await readForecastJournal({ before, view }));
  } catch (error) {
    return researchErrorResponse(error);
  }
};
