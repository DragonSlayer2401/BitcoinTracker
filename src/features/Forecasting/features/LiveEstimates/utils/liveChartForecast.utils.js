// @ts-check
import { createChartForecastTracker } from '../../TechnicalForecast/utils/chartForecast.utils.js';
import {
  isMarketTime,
  matchesMarketIdentity,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { projectCoinbaseClose, projectCoinbasePaths } from './coinbaseClose.utils.js';
import { assessPricePaths } from '../../TechnicalForecast/utils/assessPricePaths.utils.js';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import { getHorizonForecasts } from '../../TechnicalForecast/utils/chartHorizonReport.utils.js';

/** @typedef {import('../../TechnicalForecast/utils/chartPriceHistory.utils.js').DashboardPriceEvidence} PriceEvidence */
/** @typedef {PriceEvidence & {structureHistory?:object}} LiveChartFeeds */
/** @typedef {ReturnType<typeof createChartForecastTracker>['observe']} ObserveChart */
/** @typedef {{issue:ReturnType<ObserveChart>,structure:ReturnType<ReturnType<typeof createChartForecastTracker>['getStructure']>}} LiveChartSample */
/** @typedef {ReturnType<typeof import('@/services/kalshi/kalshi.validation').parseKalshiMarket>} LiveMarket */

const chartLookback = 60 * 60_000;

/** Each dashboard or collector session owns its price history and immutable observations.
 * Model selection and the chart cutoff depend only on received prices and model availability.
 * @param {Pick<NonNullable<Parameters<typeof createChartForecastTracker>[0]>, 'lookbackMs'|'indicatorHistoryMinutes'|'extendPriceInput'|'observeStructure'|'captureAnnotations'|'captureTrendPrices'>} [options]
 */
export const createLiveChartSession = (options = {}) => {
  if (!matchesMarketIdentity(options, 'coinbase-btc-usd'))
    throw new TypeError('Coinbase BTC/USD is required for live chart sessions.');
  const {
    lookbackMs = chartLookback,
    indicatorHistoryMinutes,
    extendPriceInput,
    captureAnnotations = false,
    captureTrendPrices = false,
    observeStructure,
  } = options;
  const chart = createChartForecastTracker({
    lookbackMs,
    indicatorHistoryMinutes,
    extendPriceInput,
    captureAnnotations,
    captureTrendPrices,
    observeStructure,
  });
  /** @type {LiveChartSample|null} */
  let sample = null;
  /** @param {{now:number|null, marketData:LiveChartFeeds, model?:unknown, modelAvailableAt?:number|null}} input */
  const observe = ({ now, marketData, model, modelAvailableAt }) => {
    if (!isMarketTime(now) || (sample && now < sample.issue.decisionAt)) return null;
    if (sample?.issue.decisionAt === now) return sample;
    const priceFeeds = matchesMarketIdentity(marketData, 'coinbase-btc-usd') ? marketData : {};
    const issue = chart.observe(
      {
        asOf: now,
        sourceId: 'coinbase-btc-usd',
        candles: priceFeeds.candles,
        candlesReceivedAt: priceFeeds.candlesReceivedAt,
        candlesAvailableAt: priceFeeds.candlesAvailableAt,
      },
      isMarketTime(modelAvailableAt) && modelAvailableAt <= now ? model : null,
      priceFeeds.structureHistory,
    );
    sample = {
      issue,
      structure: chart.getStructure(),
    };
    return sample;
  };
  return Object.assign(observe, {
    getObservedPrices: chart.getObservedPrices,
    getHorizonForecasts: (trade, availableAt) =>
      getHorizonForecasts(sample?.issue, trade, availableAt),
    getAnnotationEvidence: chart.getAnnotationEvidence,
  });
};

export const getReceivedContract = (cutoff, selected, availableAt, hasError) =>
  selected &&
  (selected.specification?.receivedAt == null ||
    (isMarketTime(selected.specification.receivedAt) &&
      selected.specification.receivedAt <= selected.receivedAt)) &&
  !hasError &&
  isMarketTime(availableAt) &&
  availableAt <= cutoff &&
  isMarketTime(selected.receivedAt) &&
  selected.receivedAt <= availableAt
    ? selected
    : null;

/** Project the contract version this session had received by the chart cutoff.
 * @param {LiveChartSample|null} sample @param {LiveMarket|null|undefined} selected
 * @param {number|undefined} availableAt @param {boolean|undefined} hasError */
export const projectLiveChartContract = (sample, selected, availableAt, hasError) => {
  if (!sample) return null;
  const cutoff = sample.issue.decisionAt;
  const contract = getReceivedContract(cutoff, selected, availableAt, hasError);
  return projectCoinbaseClose(sample.issue, contract);
};

/** A price path has no contract inputs. A verified schedule selects one additional
 * duration. The target is used only in the subsequent close comparison. */
export const assessMarketPaths = (sample, structure, selected, availableAt, hasError) => {
  const cutoff = sample.issue.decisionAt;
  const market = getReceivedContract(cutoff, selected, availableAt, hasError);
  const specificationReceipt = market?.specification?.receivedAt;
  const remainingMs =
    isKalshiContract(market) &&
    market.startsAt <= cutoff &&
    cutoff < market.expiresAt &&
    (specificationReceipt == null ||
      (isMarketTime(specificationReceipt) && specificationReceipt <= market.receivedAt))
      ? market.expiresAt - cutoff
      : undefined;
  return assessPricePaths(sample.issue, structure, remainingMs);
};

export const assessLivePricePaths = (sample, structure, selected, availableAt, hasError) => {
  const assessment = assessMarketPaths(sample, structure, selected, availableAt, hasError);
  const market = getReceivedContract(sample.issue.decisionAt, selected, availableAt, hasError);
  return {
    ...assessment,
    pathSettlement: projectCoinbasePaths(sample.issue, market, assessment.pricePaths),
  };
};
