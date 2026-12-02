// @ts-check
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import {
  getKalshiOutcome,
  isVerifiedKalshiOutcome,
  KALSHI_OUTCOME_DEFINITION,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  compareKalshiSettlementTotal,
  isKalshiYesLockedByKnownTotal,
} from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import {
  chartForecastHorizons,
  chartForecastVersion,
} from '../../../TechnicalForecast/utils/chartModelFeatures.utils';
import {
  selectRecordedBrtiObservations,
  selectSettlementSlots,
  verifySettlementRules,
} from './settlementEvidence.utils';
import { projectChartSettlementPath } from './chartSettlementPath.utils';

/** @typedef {import('../../../TechnicalForecast/utils/chartForecast.utils').ChartForecastIssue} ChartIssue */
/** @typedef {{chartIssue?:ChartIssue|null, contract?:any, cutoff?:number, observations?:any[],
 * sourceAgencyStatus?:string, officialOutcome?:any, provenance?:'original-recording'|'synthetic-fixture'}} ChartSettlementRequest */
/** @typedef {{version:'chart-settlement-v1', outcomeDefinition:string, contractTicker:string|null,
 * target:number|null, cutoff:number|null, horizonSeconds:number|null, chartMode:'trained'|'heuristic'|null,
 * status:'available'|'unavailable'|'resolved',quality:'chart-path-assumption'|'complete-local-window'|'locked-local-comparison'|'official-finalized'|'unavailable',
 * reason:string|null,modelUsed:string|null,calibrationStatus:'uncalibrated'|'deterministic'|'unavailable',
 * probabilityYes:number|null,probabilityNo:number|null,expectedSettlement:number|null,
 * settlementInterval:{lower:number,upper:number,nominalCoverage:number|null}|null,observedSampleCount:number|null,
 * futureSampleCount:number|null,missingElapsedSampleCount:number|null,roundedAverage:string|null,
 * localResult:string|null,officialResult:{result:string,settlementPrice:number,settledAt:number,confirmedThrough:number}|null,assumptions:string[]}} ChartSettlement */

const price = (value) => Number.isFinite(value) && value > 0;

const selectIssueHorizon = (issue, cutoff, endAt) => {
  if (!issue || issue.schemaVersion !== chartForecastVersion || !Array.isArray(issue.forecasts))
    return { reason: 'missing_chart_forecast' };
  if (issue.decisionAt !== cutoff) return { reason: 'chart_cutoff_mismatch' };
  if (!['original-recording', 'synthetic-fixture'].includes(issue.provenance))
    return { reason: 'settlement_provenance_mismatch' };
  const { anchor, series } = issue;
  if (series?.sourceId === 'coinbase-btc-usd') return { reason: 'spot_index_basis_unverified' };
  if (
    series?.sourceId !== 'cf-brti' ||
    series.instrument !== 'BRTI' ||
    series.currency !== 'USD' ||
    series.construction !== 'index-seconds'
  )
    return { reason: 'unsupported_chart_series' };
  if (
    !anchor ||
    !price(anchor.price) ||
    !isMarketTime(anchor.eventAt) ||
    anchor.eventAt % 1000 ||
    !isMarketTime(anchor.availableAt) ||
    anchor.eventAt > anchor.availableAt ||
    anchor.availableAt > cutoff ||
    cutoff - anchor.eventAt > 5000
  )
    return { reason: 'stale_or_invalid_chart_anchor' };
  // Horizon selection depends solely on the scheduled close. A longer,
  // differently conditioned thesis must not rescue an abstention on this one.
  const horizon = chartForecastHorizons.find((seconds) => cutoff + seconds * 1000 >= endAt);
  const matches = issue.forecasts.filter((entry) => entry?.horizonSeconds === horizon);
  if (!horizon || matches.length !== 1) return { reason: 'missing_covering_chart_horizon' };
  const [forecast] = matches;
  if (forecast.status !== 'issued') return { reason: 'chart_forecast_not_issued', forecast };
  if (
    !['trained', 'heuristic'].includes(forecast.mode) ||
    !price(forecast.expectedPrice) ||
    !Number.isFinite(forecast.expectedDisplacement) ||
    !price(forecast.range?.lower) ||
    !price(forecast.range?.upper)
  )
    return { reason: 'invalid_chart_movement', forecast };
  const displacement = forecast.expectedPrice - anchor.price;
  const expectedSign = { bullish: 1, neutral: 0, bearish: -1 }[forecast.outlook];
  if (
    Math.sign(displacement) !== expectedSign ||
    Math.abs(displacement - forecast.expectedDisplacement) >
      Number.EPSILON * 4 * Math.max(anchor.price, forecast.expectedPrice)
  )
    return { reason: 'inconsistent_chart_movement', forecast };
  if (forecast.mode === 'trained') {
    const evidence = forecast.modelEvidence;
    if (
      !evidence ||
      ![
        evidence.trainedThrough,
        evidence.calibratedThrough,
        evidence.validatedThrough,
        evidence.availableAt,
      ].every(isMarketTime) ||
      evidence.availableAt > cutoff ||
      !(
        evidence.trainedThrough < evidence.calibratedThrough &&
        evidence.calibratedThrough < evidence.validatedThrough &&
        evidence.validatedThrough <= evidence.availableAt
      ) ||
      !/^[a-f0-9]{64}$/.test(evidence.modelId) ||
      forecast.modelSelection?.modelId !== evidence.modelId ||
      forecast.modelSelection?.status !== 'applied'
    )
      return { reason: 'unverified_chart_model_vintage', forecast };
  }
  return { reason: null, forecast };
};

export const selectChartAnchorReceipt = (issue, cutoff, observations, knownSlots) => {
  const anchor = issue.anchor;
  // Inside the closing window the slot selector already applied contract
  // amendment and provenance rules. Outside it, require original evidence of
  // the current reference and use the recorded revision selector.
  let last = knownSlots.at(-1);
  if (!last || last.observedAt < anchor.eventAt) {
    if (issue.provenance !== 'original-recording')
      return { reason: 'chart_anchor_receipt_unavailable' };
    const recorded = selectRecordedBrtiObservations({
      observations,
      asOf: cutoff,
      startAt: anchor.eventAt,
      endAt: cutoff,
    });
    if (recorded.reason) return { reason: recorded.reason };
    last = recorded.knownSlots.at(-1);
  }
  if (!last) return { reason: 'chart_anchor_receipt_unavailable' };
  if (last.observedAt !== anchor.eventAt || Number(last.value) !== anchor.price)
    return { reason: 'chart_anchor_revision_mismatch' };
  return { reason: null, value: last.value };
};

/** Project an immutable chart issue onto the verified closing-window average.
 * Source receipts and the contract are consulted only after the independent
 * price issue was made. No settlement calibration is implied by chart training.
 * @param {ChartSettlementRequest} request @returns {ChartSettlement} */
export const projectChartSettlement = ({
  chartIssue,
  contract,
  cutoff,
  observations = [],
  officialOutcome,
  sourceAgencyStatus = 'unknown',
  provenance,
} = {}) => {
  /** @type {ChartSettlement} */
  const base = {
    version: 'chart-settlement-v1',
    outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
    contractTicker: null,
    target: null,
    cutoff: cutoff ?? null,
    horizonSeconds: null,
    chartMode: null,
    status: 'unavailable',
    quality: 'unavailable',
    reason: null,
    modelUsed: null,
    calibrationStatus: 'unavailable',
    probabilityYes: null,
    probabilityNo: null,
    expectedSettlement: null,
    settlementInterval: null,
    observedSampleCount: null,
    futureSampleCount: null,
    missingElapsedSampleCount: null,
    roundedAverage: null,
    localResult: null,
    officialResult: null,
    assumptions: [],
  };
  if (!isMarketTime(cutoff)) return { ...base, reason: 'invalid_settlement_cutoff' };
  if (
    [contract?.receivedAt, contract?.specification?.receivedAt].some(
      (time) => time != null && (!isMarketTime(time) || time > cutoff),
    )
  )
    return { ...base, reason: 'market_specification_not_available_at_cutoff' };
  const fromMarket = getKalshiOutcome(contract, cutoff);
  const stored = isVerifiedKalshiOutcome(officialOutcome, contract, cutoff)
    ? officialOutcome
    : null;
  if (
    stored &&
    ['disputed', 'amended'].includes(contract.status) &&
    (!isMarketTime(contract.receivedAt) || contract.receivedAt >= stored.confirmedThrough)
  )
    return { ...base, reason: 'awaiting_exchange_review' };
  if (
    stored &&
    fromMarket &&
    (stored.result !== fromMarket.result || stored.observedPrice !== fromMarket.observedPrice)
  )
    return { ...base, reason: 'conflicting_official_results' };
  const outcome =
    stored && (!fromMarket || stored.confirmedThrough >= fromMarket.confirmedThrough)
      ? stored
      : fromMarket;
  if (outcome)
    return {
      ...base,
      contractTicker: contract.ticker,
      target: contract.target,
      status: 'resolved',
      quality: 'official-finalized',
      officialResult: {
        result: outcome.result.toUpperCase(),
        settlementPrice: outcome.observedPrice,
        settledAt: outcome.settledAt,
        confirmedThrough: outcome.confirmedThrough,
      },
    };

  const sourceProvenance = provenance ?? chartIssue?.provenance ?? 'original-recording';
  if (provenance && chartIssue?.provenance && chartIssue.provenance !== provenance)
    return { ...base, reason: 'settlement_provenance_mismatch' };
  const slots = selectSettlementSlots({
    contract,
    asOf: cutoff,
    observations,
    sourceAgencyStatus,
    provenance: sourceProvenance,
    requireProvenance: true,
  });
  const { knownSlots, missingTimes, futureTimes } = slots;
  if (knownSlots.length + missingTimes.length + futureTimes.length !== 60) {
    if (verifySettlementRules({ contract, asOf: cutoff }).status === 'verified') {
      base.target = contract.target;
      base.contractTicker = contract.ticker;
    }
    return { ...base, reason: slots.reason };
  }
  base.contractTicker = contract.ticker;
  base.target = contract.target;
  base.observedSampleCount = knownSlots.length;
  base.missingElapsedSampleCount = missingTimes.length;
  base.futureSampleCount = futureTimes.length;
  if (slots.status !== 'available') return { ...base, reason: slots.reason };
  if (missingTimes.length) return { ...base, reason: 'incomplete_elapsed_window' };
  const knownTotal = knownSlots.reduce((sum, slot) => sum + parseDecimalUnits(slot.value, 18), 0n);
  const { target, rounding } = contract.specification;
  if (knownSlots.length === 60) {
    const exact = compareKalshiSettlementTotal(knownTotal, target.value, rounding.halfway);
    if (exact.reason) return { ...base, reason: exact.reason };
    const average = Number(exact.roundedAverage);
    return {
      ...base,
      status: 'available',
      quality: 'complete-local-window',
      modelUsed: 'observed-brti-average',
      calibrationStatus: 'deterministic',
      probabilityYes: Number(exact.localResult === 'YES'),
      probabilityNo: Number(exact.localResult === 'NO'),
      expectedSettlement: average,
      settlementInterval: { lower: average, upper: average, nominalCoverage: 1 },
      localResult: exact.localResult,
      roundedAverage: exact.roundedAverage,
    };
  }
  // Every remaining official price must be positive. If known prices alone
  // reach the halfway boundary, the full average will be strictly above it.
  if (isKalshiYesLockedByKnownTotal(knownTotal, target.value))
    return {
      ...base,
      status: 'available',
      quality: 'locked-local-comparison',
      modelUsed: 'observed-brti-lower-bound',
      calibrationStatus: 'deterministic',
      probabilityYes: 1,
      probabilityNo: 0,
      localResult: 'YES',
      assumptions: [
        'The recorded prices alone secure YES if those readings stand. An admissible amendment or exchange review can change the result.',
      ],
    };
  const { reason, forecast } = selectIssueHorizon(chartIssue, cutoff, contract.expiresAt);
  if (forecast) {
    base.horizonSeconds = forecast.horizonSeconds;
    base.chartMode = forecast.mode;
  }
  if (reason) return { ...base, reason };
  const receipt = selectChartAnchorReceipt(chartIssue, cutoff, observations, knownSlots);
  if (receipt.reason) return { ...base, reason: receipt.reason };
  const path = projectChartSettlementPath({
    anchorValue: receipt.value,
    forecast,
    cutoff,
    knownTotal,
    futureTimes,
    targetValue: target.value,
  });
  if (path.reason) return { ...base, reason: path.reason };
  return {
    ...base,
    ...path,
    status: 'available',
    quality: 'chart-path-assumption',
    calibrationStatus: 'uncalibrated',
    modelUsed: 'chart-linear-path-v1',
    assumptions: [
      'Each future BRTI second follows one linear path from the current index price to a terminal price.',
      forecast.mode === 'trained'
        ? 'A positive lognormal endpoint preserves the chart mean and the calibrated 90th-to-10th percentile width in log price. Both tails remain open.'
        : 'A positive lognormal endpoint preserves the chart mean. The heuristic log-price range is assumed to span two standard deviations. Both tails remain open.',
      'The expected average is before cent rounding. The interval contains the central 80% under the assumed path; it has no measured settlement coverage.',
      'Settlement probabilities are conditional on this path assumption and have no measured calibration.',
    ],
  };
};
