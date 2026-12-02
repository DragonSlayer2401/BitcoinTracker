import { simulateTradingExecution, getTradingAdvice } from '../../utils/tradingAdvisor.utils';
import {
  createAdvisorResearchPolicy,
  createTradingAdvisorPolicy,
} from '../../utils/advisorPolicy.utils';
import '../Reports/setup';
import { createClient } from '@libsql/client/node';
import { createChartTradingForecast } from '@/features/SimulatedTrading/utils/chartTradingForecast.utils';
import { chartForecastHorizons } from '@/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils';
import { projectChartSettlement } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/chartSettlement.utils';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { createTradingAdvisorRepository } from '@/services/research/tradingAdvisor/tradingAdvisor.repository';
import { createTradingAdvisorService } from '@/services/research/tradingAdvisor/tradingAdvisor.service';
import { createPaperTradingRepository } from '@/services/research/paperTrading/paperTrading.repository';
import { createPaperTradingService } from '@/services/research/paperTrading/paperTrading.service';
import {
  createMarketMetadata,
  createRoundingRuleEvidence,
  createSpecifiedMarket,
  createTradingInputs,
} from '../helpers/marketRulesFixtures';
import { getAdvisorPlanState } from '../../utils/advisorPlan.utils';

jest.mock('server-only', () => ({}));
jest.mock('@libsql/client', () => jest.requireActual('@libsql/client/node'));

// The isolated accounts receive the production projector's numeric result. Only the
// price issue, BRTI transport and execution depth are synthetic observations here.
function forecastAt(contract, cutoff, price) {
  const anchor = contract.target;
  const horizonSeconds = chartForecastHorizons.find(
    (seconds) => cutoff + seconds * 1000 >= contract.expiresAt,
  );
  const chartIssue = {
    schemaVersion: 'chart-price-forecast-v2',
    decisionAt: cutoff,
    provenance: 'original-recording',
    series: {
      sourceId: 'cf-brti',
      construction: 'index-seconds',
      instrument: 'BRTI',
      currency: 'USD',
    },
    anchor: { price: anchor, eventAt: cutoff, availableAt: cutoff },
    forecasts: [
      {
        horizonSeconds,
        mode: 'heuristic',
        status: 'issued',
        outlook: price > anchor ? 'bullish' : 'bearish',
        expectedPrice: price,
        expectedDisplacement: price - anchor,
        range: { lower: price - 400, upper: price + 400 },
      },
    ],
  };
  const observations = createKalshiReferenceNormalizer()
    .apply({
      kind: 'benchmark-rest',
      resourcePath: '/cfbenchmarks/values?id=BRTI',
      receivedAt: cutoff,
      rawPayload: JSON.stringify({ data: { payload: [{ time: cutoff, value: String(anchor) }] } }),
    })
    .observations.map((row) => ({ ...row, provenance: 'original-recording' }));
  const settlement = projectChartSettlement({ chartIssue, contract, cutoff, observations });
  return { forecast: createChartTradingForecast({ chartIssue, settlement, contract }), settlement };
}

test.each([
  ['yes', 1200],
  ['no', -1200],
])(
  'uses the projected %s odds for paper and adviser intentions and preserves their source through execution',
  async (side, displacement) => {
    const raw = createMarketMetadata();
    const receivedAt = Date.parse(raw.open_time) + 360000;
    const roundingRuleEvidence = createRoundingRuleEvidence(raw, receivedAt, {
      source: {
        kind: 'official',
        id: 'kalshi',
        url: 'https://kalshi.com/test-fixture/rounding',
        documentVersion: 'mock-exchange-only',
        retrievedAt: receivedAt,
      },
    });
    const {
      contract,
      book,
      now: initial,
    } = createTradingInputs(createSpecifiedMarket({ raw, roundingRuleEvidence }));
    let time = initial + 180000;
    const client = createClient({ url: ':memory:' });
    try {
      const now = () => time;
      const loadBook = async () => ({
        ...book,
        receivedAt: time,
        fee: { ...book.fee, checkedAt: time, validUntil: time + 30000 },
      });
      const paperRepository = createPaperTradingRepository({ client, now });
      const advisorRepository = createTradingAdvisorRepository({ client, now });
      const paper = createPaperTradingService({ repository: paperRepository, now, loadBook });
      const advisor = createTradingAdvisorService({ repository: advisorRepository, now, loadBook });
      const capture = ({ contract, now }) =>
        forecastAt(contract, now, contract.target + displacement).forecast;
      const { forecast, settlement } = forecastAt(contract, time, contract.target + displacement);
      expect(settlement.reason).toBeNull();
      expect(forecast).toMatchObject({
        available: true,
        calibrationStatus: 'uncalibrated',
        aboveProbability: settlement.probabilityYes,
        belowProbability: settlement.probabilityNo,
      });
      await paper.advance({ market: contract, getForecast: capture });
      await advisor.advance({ market: contract, getForecast: capture });
      const report = await advisor.getReport();
      expect(report.latestAdvice).toMatchObject({
        action: 'buy',
        side,
        probability: expect.closeTo(
          side === 'yes' ? settlement.probabilityYes : settlement.probabilityNo,
          10,
        ),
        forecastSource: {
          version: 'chart-settlement-v1',
          chartMode: 'heuristic',
          calibrationStatus: 'uncalibrated',
        },
      });
      const state = await paperRepository.readState((await paper.getReport()).policy.id);
      expect(state.decisions[0]).toMatchObject({
        version: 'paper-decision-v3',
        status: 'intent',
        side,
        forecast: {
          aboveProbability: settlement.probabilityYes,
          belowProbability: settlement.probabilityNo,
        },
      });
      time += 3000;
      await paper.advance({ market: contract, getForecast: capture });
      await advisor.advance({ market: contract, getForecast: capture });
      expect((await advisor.getReport()).portfolio.positions[0]).toMatchObject({ side });
      expect((await paperRepository.readState(state.policy.id)).events[0]).toMatchObject({
        kind: 'fill',
      });
      time += 30000;
      await advisor.advance({ market: contract, getForecast: () => forecast });
      expect((await advisor.getReport()).latestAdvice).toMatchObject({
        action: 'wait',
        reason: 'forecast_unavailable_or_stale',
      });
      expect((await advisor.getReport()).portfolio.positions[0]).toMatchObject({ side });
      time += 30000;
      await advisor.advance({
        market: contract,
        getForecast: ({ contract, now }) =>
          forecastAt(contract, now, contract.target - displacement).forecast,
      });
      expect((await advisor.getReport()).latestAdvice).toMatchObject({ action: 'sell', side });
    } finally {
      client.close();
    }
  },
);

test('rejects an otherwise profitable saved probability for new guidance and removes it from the current plan', async () => {
  const { contract, now, book } = createTradingInputs();
  const archived = {
    available: true,
    aboveProbability: 0.99,
    modelVersion: 'saved-outcome-model',
    capturedAt: now,
    contract,
    researchInputSnapshot: { timing: { replayable: true } },
  };
  const client = createClient({ url: ':memory:' });
  try {
    const repository = createTradingAdvisorRepository({ client, now: () => now });
    const service = createTradingAdvisorService({
      repository,
      now: () => now,
      loadBook: async () => book,
    });
    await service.advance({ market: contract, getForecast: () => archived });
    const report = await service.getReport();
    expect(report.latestAdvice).toMatchObject({
      action: 'wait',
      reason: 'forecast_unavailable_or_stale',
    });
    expect(report.portfolio.positions).toHaveLength(0);
    const oldAdvice = {
      ...report.latestAdvice,
      action: 'buy',
      reason: 'conservative_edge',
      side: 'yes',
      forecastSource: undefined,
    };
    expect(
      getAdvisorPlanState({
        report: { ...report, currentPlan: null, latestAdvice: oldAdvice },
        market: contract,
        now,
      }).active,
    ).toBeNull();
  } finally {
    client.close();
  }
});

test('separates chart trials from earlier strategy transitions and cancels an old pending adviser intention', () => {
  const base = createTradingAdvisorPolicy({ allocation: 100, riskLevel: 'balanced' });
  const oldTrial = createAdvisorResearchPolicy(base, { archived: true });
  const chartTrial = createAdvisorResearchPolicy(base);
  expect(chartTrial.id).not.toBe(oldTrial.id);
  expect({ ...chartTrial, id: oldTrial.id }).toEqual(oldTrial);
  const inputs = createTradingInputs();
  const { forecastSource, ...oldIntent } = getTradingAdvice(inputs);
  expect(oldIntent.action).toBe('buy');
  const later = inputs.now + 3000;
  const result = simulateTradingExecution({
    ...inputs,
    advice: oldIntent,
    now: later,
    book: { ...inputs.book, requestedAt: later, receivedAt: later },
  });
  expect(result).toMatchObject({ kind: 'no-fill', reason: 'forecast_source_retired', quantity: 0 });
});
