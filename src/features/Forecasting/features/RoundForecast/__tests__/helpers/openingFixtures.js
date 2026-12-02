import {
  createMarketMetadata,
  createSpecifiedMarket,
  marketStart,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
export const marketAt = (at, strike) =>
  createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: strike }),
    now: at,
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });

export const indexFeeds = (at, price = 50_000, step = 0.02) => {
  const rows = Array.from({ length: 900 }, (_, i) => ({
    time: at - (899 - i) * 1000,
    value: (price - (899 - i) * step).toFixed(2),
  }));
  return {
    presentationBenchmark: {
      source: 'CF Benchmarks BRTI',
      available: true,
      status: 'live',
      receivedAt: at,
      samples: rows.map(({ time, value }) => ({ time, price: Number(value) })),
    },
    chartReferenceBatch: { receivedAt: at, rows: rows.slice(-91) },
    benchmarkAvailableAt: at,
  };
};
export const observe = (marketData, at = marketStart) => {
  const session = createLiveChartSession();
  const sample = session({ now: at, marketData });
  const structure = createTechnicalStructureTracker().observe(session.getObservedPrices());
  return { sample, structure };
};

export { marketStart };

export const coinbaseFeeds = (at = marketStart) => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: at - (60 - i) * 60_000,
    open: 50000 + i,
    high: 50002 + i,
    low: 49999 + i,
    close: 50001 + i,
    volume: 4,
  }));
  return { candles, candlesAvailableAt: at };
};
