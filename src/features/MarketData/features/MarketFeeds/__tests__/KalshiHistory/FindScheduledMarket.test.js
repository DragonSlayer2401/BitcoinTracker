/** @jest-environment node */
import { fetchKalshiRoundMarket } from '@/services/kalshi/kalshi.service';
import { fetchKalshiResource } from '@/services/kalshi/kalshi.transport';
import { getKalshiReadResource } from '@/services/kalshi/rateLimit/rateLimit.policy';
import {
  createMarketMetadata,
  createSeriesMetadata,
  marketStart,
} from '../helpers/marketRulesFixtures';

jest.mock('server-only', () => ({}));
jest.mock('@/services/kalshi/kalshi.transport', () => ({ fetchKalshiResource: jest.fn() }));

it('matches an unbound round to its exact exchange schedule, including an archived result', async () => {
  const round = { startsAt: marketStart, expiresAt: marketStart + 900_000 };
  const exact = createMarketMetadata({
    status: 'finalized',
    result: 'no',
    expiration_value: '49990',
  });
  const other = createMarketMetadata({ startsAt: marketStart - 900_000 });
  let markets = [other, exact];
  let archived = exact;
  fetchKalshiResource.mockImplementation(async (path) => {
    getKalshiReadResource(path);
    if (path === '/series/KXBTC15M') return createSeriesMetadata();
    if (path.startsWith('/markets?')) return { markets };
    if (path === '/historical/markets/' + exact.ticker) return { market: archived };
    throw new Error('Unexpected lookup');
  });
  expect(await fetchKalshiRoundMarket(round)).toMatchObject({
    ...round,
    result: 'no',
    ticker: exact.ticker,
  });
  markets = [other];
  expect(await fetchKalshiRoundMarket(round)).toMatchObject({
    ...round,
    result: 'no',
    ticker: exact.ticker,
  });
  archived = other;
  expect(await fetchKalshiRoundMarket(round)).toBeNull();
  markets = [exact, exact];
  expect(await fetchKalshiRoundMarket(round)).toBeNull();
});
