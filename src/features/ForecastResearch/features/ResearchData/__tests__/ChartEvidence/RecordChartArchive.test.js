/** @jest-environment node */
import { createClient } from '@libsql/client/node';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  createLiveChartSession,
  projectLiveChartContract,
} from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import {
  createResearchRecorder,
  isChartCollectorEvent,
} from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import { createSpecifiedMarket } from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';

jest.mock('server-only', () => ({}));

it('saves as-issued chart events once, rolls back conflicting batches and rejects pre-chart payloads', async () => {
  const client = createClient({ url: 'file::memory:?cache=shared' });
  try {
    const repository = createResearchRepository({ client });
    const original = { id: 'original', aboveProbability: 0.3 };
    const market = createSpecifiedMarket();
    const now = market.expiresAt - 120000;
    const contract = { ...market, receivedAt: now, status: 'active' };
    const recordAt = (cutoff) => {
      const sample = createLiveChartSession()({ now: cutoff, marketData: {} });
      return createResearchRecorder({
        state: null,
        recorderId: 'b3f339e9-1111-4321-9876-1f3deed43417',
      }).advance({
        now: cutoff,
        market: { ...contract, receivedAt: cutoff },
        chartIssue: sample.issue,
        settlement: projectLiveChartContract(sample, contract, now, false),
      }).rows[0];
    };
    const first = recordAt(now);
    const second = recordAt(now + 60000);
    expect(first.settlement).toMatchObject({ status: 'unavailable', probabilityYes: null });
    const tradeSeries = { ...first.chartIssue.series, construction: 'trade-history' };
    expect(
      isChartCollectorEvent(
        {
          ...first,
          chartIssue: { ...first.chartIssue, series: tradeSeries },
        },
        first.recorderId,
      ),
    ).toBe(true);
    const foreignSeries = { ...first.chartIssue.series, sourceId: 'other-price-series' };
    for (const patch of [
      { source: 'other-venue' },
      { chartIssue: { ...first.chartIssue, series: foreignSeries } },
      { settlement: { ...first.settlement, version: 'chart-settlement-v1' } },
      { horizonForecasts: [{ series: foreignSeries }] },
      { horizonForecasts: [{ series: { ...first.chartIssue.series, product: 'OTHER-USD' } }] },
      { chartIssue: { ...first.chartIssue, anchor: { source: 'other-venue' } } },
      { chartIssue: { ...first.chartIssue, forecasts: [{ series: foreignSeries }] } },
      { settlement: { ...first.settlement, venue: 'other-venue' } },
    ]) {
      await expect(repository.persistChartEvidence([{ ...first, ...patch }])).rejects.toMatchObject(
        {
          status: 400,
        },
      );
    }
    const rejected = createResearchRecorder({ state: null, recorderId: first.recorderId }).advance({
      now,
      market: contract,
      chartIssue: { ...first.chartIssue, series: foreignSeries },
      settlement: first.settlement,
    });
    expect(rejected).toMatchObject({ state: { markets: [] }, rows: [] });
    const settledAt = market.expiresAt + 1;
    const outcome = getKalshiOutcome(
      {
        ...contract,
        status: 'settled',
        result: 'yes',
        settlementPrice: contract.target + 1,
        settledAt,
        receivedAt: settledAt,
      },
      settledAt,
    );
    const receipt = {
      version: first.version,
      recorderId: first.recorderId,
      eventId: 'chart:' + first.recorderId + ':' + contract.ticker + ':outcome',
      event: 'outcome',
      contractTicker: contract.ticker,
      recordedAt: settledAt,
      contract: first.contract,
      outcome,
    };
    expect(outcome).not.toBeNull();
    await expect(
      repository.persistChartEvidence([
        { ...receipt, horizonForecasts: [{ series: foreignSeries }] },
      ]),
    ).rejects.toMatchObject({ status: 400 });
    expect(await repository.persistChartEvidence([first])).toEqual({ inserted: 1, duplicates: 0 });
    expect(await repository.persistChartEvidence([first])).toEqual({ inserted: 0, duplicates: 1 });
    const conflict = { ...first, settlement: { ...first.settlement, reason: 'different' } };
    await expect(repository.persistChartEvidence([second, conflict])).rejects.toMatchObject({
      status: 409,
    });
    expect((await repository.readChartEvidence()).rows).toEqual([first]);
    await expect(repository.persistChartEvidence([original])).rejects.toMatchObject({
      status: 400,
    });
    expect(await repository.getResearchStatus()).toMatchObject({
      forecastCount: 1,
      evidenceCount: 1,
      lastRecordedAt: now,
    });
  } finally {
    client.close();
  }
});
