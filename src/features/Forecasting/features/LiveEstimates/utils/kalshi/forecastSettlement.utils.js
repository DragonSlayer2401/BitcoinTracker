// @ts-check
import {
  getKalshiOutcome,
  isVerifiedKalshiOutcome,
  KALSHI_OUTCOME_DEFINITION,
} from '../../../../../MarketData/utils/kalshi/contract.utils.js';
import { compareKalshiSettlementTotal } from '../../../../../MarketData/utils/kalshi/marketSpecification.utils.js';
import { parseDecimalUnits } from '../../../../../../utils/fixedPoint.utils.js';
import { directionalHorizons } from '../../../TechnicalForecast/utils/directionalFeatures.utils.js';
import { selectSettlementSlots } from './settlementEvidence.utils.js';
import { projectSettlementPaths } from './settlementPaths.utils.js';

const isTime = (value) => Number.isSafeInteger(value) && value > 0;
const isDigest = (id) => typeof id === 'string' && /^sha256:[a-f0-9]{64}$/.test(id);
const emptyEstimate = (contract, cutoff, forecastId, provenance) => ({
  version: 'brti-settlement-shadow-v1',
  outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
  contractTicker: contract?.ticker ?? null,
  target: contract?.target ?? null,
  cutoff,
  forecastId: isDigest(forecastId) ? forecastId : null,
  ruleVersion: contract?.specification?.version ?? null,
  unit: 'USD/BTC',
  sourceId: 'cf-brti',
  basis: 'direct-index-only',
  provenance,
  halfway: null,
  observedSampleCount: null,
  missingElapsedSampleCount: null,
  futureSampleCount: null,
  status: 'unavailable',
  quality: 'unavailable',
  reason: null,
  modelUsed: null,
  calibrationStatus: 'unavailable',
  probabilityYes: null,
  probabilityNo: null,
  expectedSettlement: null,
  settlementInterval: null,
  scenarioCount: null,
  roundedAverage: null,
  localResult: null,
  officialResult: null,
});

const checkForecast = (forecast, cutoff, closesAt, forecastId) => {
  if (!forecast) return 'missing_directional_forecast';
  if (
    !isDigest(forecastId) ||
    forecast.schemaVersion !== 'directional-forecast-v1' ||
    typeof forecast.snapshotId !== 'string' ||
    !/^(sha256:)?[a-f0-9]{64}$/.test(forecast.snapshotId)
  )
    return 'invalid_forecast_identity';
  if (forecast.decisionAt !== cutoff) return 'directional_cutoff_mismatch';
  if (
    [forecast.modelAvailableAt, forecast.trainingCutoff, forecast.calibrationCutoff].some(
      (time) => time != null && (!isTime(time) || time > cutoff),
    )
  )
    return 'directional_model_not_available_at_cutoff';
  if (
    !directionalHorizons.includes(forecast.horizonSeconds) ||
    cutoff + forecast.horizonSeconds * 1000 < closesAt
  )
    return 'insufficient_directional_horizon';
  if (
    forecast.sourceId !== 'cf-brti' ||
    forecast.instrument !== 'BRTI' ||
    forecast.currency !== 'USD'
  )
    return 'unsupported_source_or_basis';
  if (!forecast.jointPath || forecast.jointPath.status === 'unavailable')
    return 'no_joint_path_model';
  if (forecast.status !== 'issued') return 'directional_forecast_not_issued';
  const anchor = forecast.anchor;
  if (
    !anchor ||
    anchor.provenance !== forecast.provenance ||
    anchor.sourceId !== 'cf-brti' ||
    anchor.instrument !== 'BRTI' ||
    anchor.currency !== 'USD' ||
    typeof anchor.id !== 'string' ||
    !anchor.id ||
    !isTime(anchor.eventAt) ||
    anchor.eventAt % 1000 ||
    !isTime(anchor.receivedAt) ||
    !isTime(anchor.availableAt) ||
    anchor.eventAt > anchor.receivedAt ||
    anchor.receivedAt > anchor.availableAt ||
    anchor.availableAt > cutoff ||
    cutoff - anchor.eventAt > 5000 ||
    !Number.isFinite(anchor.price) ||
    anchor.price <= 0
  )
    return 'invalid_or_stale_joint_anchor';
  return null;
};

/** Project a frozen market-only forecast onto a separately captured contract. The caller
 * binds forecastId to the serialized forecast at the archive boundary. Local comparisons
 * and official outcomes have distinct statuses and are never written back into the issue.
 * @param {{contract?:any,cutoff?:number,observations?:any[],directionalForecast?:any,
 * forecastId?:string,officialOutcome?:any,sourceAgencyStatus?:string,provenance?:string}} request
 */
export const forecastSettlement = ({
  contract,
  cutoff,
  observations = [],
  directionalForecast,
  forecastId,
  officialOutcome,
  sourceAgencyStatus = 'unknown',
  provenance = directionalForecast?.provenance ?? 'original-recording',
} = {}) => {
  const estimate = emptyEstimate(contract, cutoff ?? null, forecastId, provenance);
  if (!isTime(cutoff)) return { ...estimate, reason: 'invalid_settlement_cutoff' };
  const marketOutcome = getKalshiOutcome(contract, cutoff);
  const recorded = isVerifiedKalshiOutcome(officialOutcome, contract, cutoff)
    ? officialOutcome
    : null;
  if (
    recorded &&
    marketOutcome &&
    (recorded.result !== marketOutcome.result ||
      recorded.observedPrice !== marketOutcome.observedPrice)
  )
    return { ...estimate, reason: 'conflicting_official_results' };
  const outcome =
    recorded && (!marketOutcome || recorded.confirmedThrough >= marketOutcome.confirmedThrough)
      ? recorded
      : marketOutcome;
  if (outcome) {
    return {
      ...estimate,
      status: 'resolved',
      quality: 'official-finalized',
      modelUsed: null,
      officialResult: {
        result: outcome.result.toUpperCase(),
        settlementPrice: outcome.observedPrice,
        settledAt: outcome.settledAt,
        confirmedThrough: outcome.confirmedThrough,
      },
    };
  }
  if (
    !['original-recording', 'synthetic-fixture'].includes(provenance) ||
    (directionalForecast && directionalForecast.provenance !== provenance)
  )
    return { ...estimate, reason: 'settlement_provenance_mismatch' };
  const slots = selectSettlementSlots({
    contract,
    asOf: cutoff,
    observations,
    sourceAgencyStatus,
    provenance,
  });
  const classified =
    slots.knownSlots.length + slots.missingTimes.length + slots.futureTimes.length === 60;
  if (!classified) return { ...estimate, reason: slots.reason };
  const specification = contract.specification;
  const base = {
    ...estimate,
    halfway: specification.rounding.halfway,
    observedSampleCount: slots.knownSlots.length,
    missingElapsedSampleCount: slots.missingTimes.length,
    futureSampleCount: slots.futureTimes.length,
  };
  if (slots.status !== 'available') return { ...base, reason: slots.reason };
  if (slots.knownSlots.length === 60) {
    const total = slots.knownSlots.reduce(
      (sum, slot) => sum + parseDecimalUnits(slot.value, 18),
      0n,
    );
    const comparison = compareKalshiSettlementTotal(
      total,
      specification.target.value,
      base.halfway,
    );
    if (comparison.reason) return { ...base, reason: comparison.reason };
    const average = Number(comparison.roundedAverage);
    return {
      ...base,
      status: 'available',
      quality: 'complete-local-window',
      modelUsed: 'observed-brti-average',
      calibrationStatus: 'deterministic',
      probabilityYes: Number(comparison.localResult === 'YES'),
      probabilityNo: Number(comparison.localResult === 'NO'),
      expectedSettlement: average,
      settlementInterval: { lower: average, upper: average, nominalCoverage: 1 },
      localResult: comparison.localResult,
      roundedAverage: comparison.roundedAverage,
    };
  }
  if (cutoff >= contract.expiresAt) return { ...base, reason: 'incomplete_elapsed_window' };
  const reason = checkForecast(directionalForecast, cutoff, contract.expiresAt, forecastId);
  if (reason) return { ...base, reason };
  const projection = projectSettlementPaths(directionalForecast, specification, slots);
  return projection.reason
    ? { ...base, reason: projection.reason }
    : { ...base, ...projection, status: 'available', calibrationStatus: 'fixture-only' };
};
