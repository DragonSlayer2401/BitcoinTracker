// @ts-check
import { createChartForecastTracker } from '../../TechnicalForecast/utils/chartForecast.utils.js';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { projectChartSettlement } from './kalshi/chartSettlement.utils.js';
import { projectPricePathSettlement } from './kalshi/pricePathSettlement.utils.js';
import { assessPricePaths } from '../../TechnicalForecast/utils/assessPricePaths.utils.js';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';

/** @typedef {import('../../TechnicalForecast/utils/chartPriceHistory.utils.js').DashboardPriceEvidence} PriceEvidence */
/** @typedef {{receivedAt:number, serverTime?:string|null, rows: Array<{id?:string,time:number,
 * value:string,amendTime?:number|null,repeatOfPreviousValue?:boolean}>}} ChartReferenceBatch */
/** @typedef {{presentationBenchmark?:PriceEvidence['benchmark'], benchmarkAvailableAt?:number,
 * candles?:PriceEvidence['candles'], candlesAvailableAt?:number, chartReferenceBatch?:ChartReferenceBatch|null}} LiveChartFeeds */
/** @typedef {ReturnType<typeof createChartForecastTracker>['observe']} ObserveChart */
/** @typedef {ReturnType<ReturnType<typeof createKalshiReferenceNormalizer>['apply']>['observations'][number]} ReferenceObservation */
/** @typedef {{issue:ReturnType<ObserveChart>,observations:ReferenceObservation[]}} LiveChartSample */
/** @typedef {ReturnType<typeof import('@/services/kalshi/kalshi.validation').parseKalshiMarket>} LiveMarket */

const receiptWindow = 90_000;
const chartLookback = 60 * 60_000;

// Preserve the session's first receipt for unchanged exact values and each revision.
// Only the recent BRTI observations needed for a closing window are retained locally.
const createLiveReferenceHistory = () => {
  let normalizer = createKalshiReferenceNormalizer();
  /** @type {ReferenceObservation[]} */
  let observations = [];
  let lastArrival = 0;
  let lastReceipt = 0;
  let pruneAt = 0;
  /** @param {LiveChartFeeds} feeds @param {number} cutoff */
  return (feeds, cutoff) => {
    if (cutoff >= pruneAt) {
      observations = observations.filter((row) => row.sourceCalculatedAt >= cutoff - receiptWindow);
      normalizer = createKalshiReferenceNormalizer();
      normalizer.restore(observations);
      pruneAt = cutoff + receiptWindow;
    }
    const {
      presentationBenchmark: benchmark,
      chartReferenceBatch: batch,
      benchmarkAvailableAt,
    } = feeds;
    if (
      benchmark?.source !== 'CF Benchmarks BRTI' ||
      benchmark.transport ||
      !['live', 'stale'].includes(benchmark.status) ||
      !batch ||
      !isMarketTime(batch.receivedAt) ||
      batch.receivedAt !== benchmark.receivedAt ||
      !isMarketTime(benchmarkAvailableAt) ||
      batch.receivedAt > benchmarkAvailableAt ||
      batch.receivedAt < lastReceipt ||
      benchmarkAvailableAt > cutoff ||
      benchmarkAvailableAt <= lastArrival ||
      !Array.isArray(batch.rows)
    )
      return observations;
    lastArrival = benchmarkAvailableAt;
    lastReceipt = batch.receivedAt;
    const capture = normalizer.apply({
      kind: 'benchmark-rest',
      resourcePath: '/cfbenchmarks/values?id=BRTI&maxResolution=PER_SECOND',
      receivedAt: batch.receivedAt,
      rawPayload: JSON.stringify({ data: { serverTime: batch.serverTime, payload: batch.rows } }),
    });
    observations = observations.concat(
      capture.observations.map((row) => ({
        ...row,
        provenance: 'original-recording',
        availableAt: benchmarkAvailableAt,
      })),
    );
    return observations;
  };
};

/** Each dashboard or collector session owns its price history and immutable observations.
 * Model selection and the chart cutoff depend only on received prices and model availability. */
export const createLiveChartSession = ({
  captureAnnotations = false,
  captureTrendPrices = false,
} = {}) => {
  const chart = createChartForecastTracker({
    lookbackMs: chartLookback,
    captureAnnotations,
    captureTrendPrices,
  });
  const readReference = createLiveReferenceHistory();
  /** @type {LiveChartSample|null} */
  let sample = null;
  /** @param {{now:number|null, marketData:LiveChartFeeds, model?:unknown, modelAvailableAt?:number|null}} input */
  const observe = ({ now, marketData, model, modelAvailableAt }) => {
    if (!isMarketTime(now) || (sample && now < sample.issue.decisionAt)) return null;
    if (sample?.issue.decisionAt === now) return sample;
    const issue = chart.observe(
      {
        asOf: now,
        benchmark: marketData.presentationBenchmark,
        benchmarkAvailableAt: marketData.benchmarkAvailableAt,
        candles: marketData.candles,
        candlesAvailableAt: marketData.candlesAvailableAt,
      },
      isMarketTime(modelAvailableAt) && modelAvailableAt <= now ? model : null,
    );
    sample = { issue, observations: readReference(marketData, now) };
    return sample;
  };
  return Object.assign(observe, {
    getObservedPrices: chart.getObservedPrices,
    getAnnotationEvidence: chart.getAnnotationEvidence,
  });
};

const getReceivedContract = (cutoff, selected, availableAt, hasError) =>
  selected &&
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
  return projectChartSettlement({
    chartIssue: sample.issue,
    cutoff,
    contract,
    observations: sample.observations,
  });
};

/** A price path has no contract inputs. A verified schedule selects one additional
 * duration; the downstream adapter alone receives the target and exact reference slots. */
export const assessLivePricePaths = (sample, structure, selected, availableAt, hasError) => {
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
  const assessment = assessPricePaths(sample.issue, structure, remainingMs);
  return {
    ...assessment,
    pathSettlement: projectPricePathSettlement(
      sample,
      selected,
      availableAt,
      hasError,
      assessment.pricePaths,
    ),
  };
};
