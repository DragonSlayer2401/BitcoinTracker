/** @jest-environment node */
import { GET } from '@/app/api/kalshi/benchmark/route';
import { fetchKalshiResource } from '@/services/kalshi/kalshi.transport';

jest.mock('server-only', () => ({}));
jest.mock('@/services/kalshi/kalshi.auth', () => ({
  hasKalshiCredentials: () => true,
  getKalshiCredentialFingerprint: () => 'chart-test',
}));
jest.mock('@/services/kalshi/kalshi.transport', () => ({ fetchKalshiResource: jest.fn() }));
jest.mock('@/services/research/research.http', () => ({ assertResearchRequest: jest.fn() }));

it('retains recent original decimals, amendments and repeats only in the protected chart response', async () => {
  const at = Date.UTC(2026, 10, 6, 12);
  jest.spyOn(Date, 'now').mockReturnValue(at);
  try {
    const payload = [
      { time: at - 91_000, value: '50000.01' },
      { time: at - 2000, value: '50000.12', repeatOfPreviousValue: true },
      { time: at - 1000, value: '50000.125000000000000001', amendTime: at },
    ];
    fetchKalshiResource.mockResolvedValue({ data: { payload } });
    const read = async (query) =>
      (await GET(new Request('http://localhost/api/kalshi/benchmark' + query))).json();
    const regular = await read('');
    const chart = await read('?chartEvidence=1');
    expect(regular.chartReferenceBatch).toBeUndefined();
    expect(regular.current).toEqual({ time: at - 1000, price: 50000.125 });
    expect(chart).toEqual({
      ...regular,
      chartReferenceBatch: {
        receivedAt: at,
        serverTime: null,
        rows: payload.slice(1),
      },
    });
    expect(fetchKalshiResource).toHaveBeenCalledTimes(1);
  } finally {
    jest.restoreAllMocks();
  }
});
