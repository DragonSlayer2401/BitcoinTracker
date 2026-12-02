/** @jest-environment node */
import { createClient } from '@libsql/client/node';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  createLiveChartSession,
  projectLiveChartContract,
} from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createResearchRecorder } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import { createSpecifiedMarket } from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';

jest.mock('server-only', () => ({}));

it('saves as-issued chart events once, rolls back conflicting batches and keeps earlier archives separate', async () => {
  const client = createClient({ url: 'file::memory:?cache=shared' });
  try {
    const repository = createResearchRepository({ client });
    const original = { id: 'original', aboveProbability: 0.3 };
    await client.execute(
      'CREATE TABLE forecast_snapshots(sequence INTEGER PRIMARY KEY, payload TEXT)',
    );
    await client.execute({
      sql: 'INSERT INTO forecast_snapshots VALUES(1,?)',
      args: [JSON.stringify(original)],
    });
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
    expect((await repository.readForecastSnapshotEvents()).rows).toEqual([original]);
    expect(await repository.getResearchStatus()).toMatchObject({
      forecastCount: 1,
      evidenceCount: 1,
      lastRecordedAt: now,
    });
  } finally {
    client.close();
  }
});
