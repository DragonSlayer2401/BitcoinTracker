import { readChartEvidence } from '../../../../services/research/research.repository';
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
    if (type !== 'chart')
      throw new ResearchDataError('Only chart records are available for export.');
    return researchResponse({
      type,
      ...(await readChartEvidence(getResearchRequestPage(request))),
    });
  } catch (error) {
    return researchErrorResponse(error);
  }
}
