import {
  fetchCoinbaseStructureHistory,
  MarketDataError,
} from '@/services/coinbase/coinbase.service';
import { fetchBenchmarkStructureHistory } from '@/services/kalshi/benchmarkHistory/benchmarkStructureHistory.service';
import { hasKalshiCredentials } from '@/services/kalshi/kalshi.auth';
import { kalshiResponse } from '@/services/kalshi/kalshi.http';
import { assertResearchRequest, researchErrorResponse } from '@/services/research/research.http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  const parameters = new URL(request.url).searchParams;
  const source = parameters.get('source');
  if (parameters.size !== 1 || !['cf-brti', 'coinbase-btc-usd'].includes(source))
    return kalshiResponse(
      { error: 'Choose a supported structure history source.' },
      { status: 400 },
    );
  if (source === 'cf-brti' && hasKalshiCredentials()) {
    try {
      assertResearchRequest(request);
    } catch (error) {
      return researchErrorResponse(error);
    }
  }
  try {
    return kalshiResponse(
      await (source === 'cf-brti'
        ? fetchBenchmarkStructureHistory()
        : fetchCoinbaseStructureHistory()),
    );
  } catch (error) {
    return kalshiResponse(
      { error: 'Historical market structure data is temporarily unavailable.' },
      {
        status: error instanceof MarketDataError ? error.status : 502,
      },
    );
  }
};
