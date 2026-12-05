import { after } from 'next/server';
import { MarketDataError } from '@/services/coinbase/coinbase.service';
import { fetchCoinbaseStructureHistory } from '@/services/coinbase/coinbaseStructureHistory.service';
import { kalshiResponse } from '@/services/kalshi/kalshi.http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  const parameters = new URL(request.url).searchParams;
  const source = parameters.get('source');
  if (parameters.size !== 1 || source !== 'coinbase-btc-usd')
    return kalshiResponse(
      { error: 'Choose a supported structure history source.' },
      { status: 400 },
    );
  try {
    return kalshiResponse(await fetchCoinbaseStructureHistory({ schedule: after }));
  } catch (error) {
    return kalshiResponse(
      { error: 'Historical market structure data is temporarily unavailable.' },
      {
        status: error instanceof MarketDataError ? error.status : 502,
      },
    );
  }
};
