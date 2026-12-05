import {
  createMarketMetadata,
  createSpecifiedMarket,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
export const marketAt = (at, strike) =>
  createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: strike }),
    now: at,
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });

export const observe = (marketData, at = marketStart) => {
  const session = createLiveChartSession();
  const sample = session({ now: at, marketData });
  const structure = createTechnicalStructureTracker().observe(session.getObservedPrices());
  return { sample, structure, observedPrices: session.getObservedPrices() };
};

export { marketStart };

export const coinbaseFeeds = (at = marketStart, price = 50060, step = 1) => {
  const minute = 60_000;
  const latestClose = Math.floor(at / minute) * minute;
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = price - (59 - i) * step;
    const open = close - step;
    return {
      time: latestClose - (60 - i) * minute,
      open,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close,
      volume: 4,
    };
  });
  return { candles, candlesAvailableAt: at };
};
