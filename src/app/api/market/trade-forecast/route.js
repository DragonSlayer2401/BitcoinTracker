import {
  fetchCoinbaseFallbackTrade,
  fetchCoinbaseTradeForecast,
} from '@/services/coinbase/coinbaseTradeForecast.service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = async (request) => {
  const view = request ? new URL(request.url).searchParams.get('view') : null;
  if (view !== null && view !== 'trade')
    return Response.json({ error: 'Unknown Coinbase trade view.' }, { status: 400 });
  const result =
    view === 'trade'
      ? { trade: await fetchCoinbaseFallbackTrade() }
      : await fetchCoinbaseTradeForecast();
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
};
