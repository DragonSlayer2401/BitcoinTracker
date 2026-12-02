import {
  readForecastSnapshotEvents,
  readStoredEvidence,
  readChartEvidence,
} from '../../../../services/research/research.repository';
import {
  assertResearchRequest,
  getResearchRequestPage,
  researchErrorResponse,
  researchResponse,
} from '../../../../services/research/research.http';
import { ResearchDataError } from '../../../../services/research/research.validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  try {
    assertResearchRequest(request);
    const type = new URL(request.url).searchParams.get('type') ?? 'chart';
    if (!['chart', 'evidence', 'forecasts'].includes(type))
      throw new ResearchDataError('Export type must be chart, evidence or forecasts.');
    const read = {
      chart: readChartEvidence,
      evidence: readStoredEvidence,
      forecasts: readForecastSnapshotEvents,
    }[type];
    return researchResponse({ type, ...(await read(getResearchRequestPage(request))) });
  } catch (error) {
    return researchErrorResponse(error);
  }
}
