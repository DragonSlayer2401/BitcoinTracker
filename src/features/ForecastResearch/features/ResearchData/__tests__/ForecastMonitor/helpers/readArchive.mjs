import * as route from '@/app/api/research/forecast-v2/route';
const request = (query) => new Request('http://localhost/api/research/forecast-v2' + query);
const response = await route.GET(request('?ticker=KXBTC15M-ARCHIVE'));
const { records } = await response.json();
const invalid = await route.GET(request('?limit=0'));
console.log(
  JSON.stringify({
    status: response.status,
    records,
    invalidFilter: invalid.status,
    allowsPost: typeof route.POST === 'function',
  }),
);
