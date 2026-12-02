import {
  getKalshiContract,
  isSameKalshiContract,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  chartForecastVersion,
  chartForecastHorizons,
} from '@/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils';

export const chartTradingModelVersion = 'chart-settlement-v1';
const probability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const timestamp = (value) => Number.isSafeInteger(value) && value > 0;

/** Validate a frozen trading input at the point where a new decision would use its odds. */
export function isChartTradingForecast(forecast, contract, now) {
  if (
    forecast?.available !== true ||
    forecast.modelVersion !== chartTradingModelVersion ||
    forecast.chartVersion !== chartForecastVersion ||
    forecast.provenance !== 'original-recording' ||
    forecast.referenceSource !== 'cf-brti' ||
    !isSameKalshiContract(forecast.contract, contract) ||
    forecast.marketTicker !== contract.ticker ||
    !timestamp(now) ||
    !timestamp(forecast.capturedAt) ||
    forecast.capturedAt < contract.startsAt ||
    forecast.capturedAt > now ||
    now >= contract.expiresAt ||
    now - forecast.capturedAt > 5000 ||
    !probability(forecast.aboveProbability) ||
    !probability(forecast.belowProbability) ||
    Math.abs(forecast.aboveProbability + forecast.belowProbability - 1) > Number.EPSILON * 4
  )
    return false;
  if (forecast.chartMode === 'observed') {
    return (
      forecast.modelUsed === 'observed-brti-lower-bound' &&
      forecast.calibrationStatus === 'deterministic' &&
      forecast.aboveProbability === 1
    );
  }
  return (
    forecast.modelUsed === 'chart-linear-path-v1' &&
    forecast.calibrationStatus === 'uncalibrated' &&
    forecast.horizonSeconds ===
      chartForecastHorizons.find(
        (seconds) => forecast.capturedAt + seconds * 1000 >= contract.expiresAt,
      ) &&
    timestamp(forecast.referenceAt) &&
    timestamp(forecast.referenceReceivedAt) &&
    forecast.referenceAt % 1000 === 0 &&
    forecast.referenceAt <= forecast.referenceReceivedAt &&
    forecast.referenceReceivedAt <= forecast.capturedAt &&
    forecast.capturedAt - forecast.referenceAt <= 5000 &&
    Number.isFinite(forecast.referencePrice) &&
    forecast.referencePrice > 0 &&
    ((forecast.chartMode === 'heuristic' && forecast.modelId === null) ||
      (forecast.chartMode === 'trained' &&
        /^[a-f0-9]{64}$/.test(forecast.modelId) &&
        timestamp(forecast.modelAvailableAt) &&
        forecast.modelAvailableAt <= forecast.capturedAt))
  );
}

/**
 * Freeze the settlement odds and source used for a prospective simulated decision.
 * @param {{chartIssue?: import('@/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils').ChartForecastIssue|null,
 * settlement?: import('@/features/Forecasting/features/LiveEstimates/utils/kalshi/chartSettlement.utils').ChartSettlement|null,
 * contract?: ReturnType<typeof getKalshiContract>}} input
 */
export function createChartTradingForecast({ chartIssue, settlement, contract } = {}) {
  const capturedAt = settlement?.cutoff ?? chartIssue?.decisionAt ?? null;
  const unavailable = {
    available: false,
    capturedAt,
    modelVersion: chartTradingModelVersion,
    aboveProbability: null,
    belowProbability: null,
    reason: settlement?.reason ?? 'chart_settlement_unavailable',
  };
  if (
    settlement?.version !== chartTradingModelVersion ||
    settlement.status !== 'available' ||
    settlement.contractTicker !== contract?.ticker ||
    settlement.target !== contract?.target ||
    settlement.outcomeDefinition !== contract?.outcomeDefinition ||
    chartIssue?.schemaVersion !== chartForecastVersion ||
    chartIssue.decisionAt !== capturedAt ||
    chartIssue.provenance !== 'original-recording'
  )
    return unavailable;
  const locked = settlement.quality === 'locked-local-comparison';
  const horizon = chartIssue.forecasts?.find(
    (row) => row.horizonSeconds === settlement.horizonSeconds,
  );
  if (
    !locked &&
    (settlement.quality !== 'chart-path-assumption' ||
      chartIssue.series?.sourceId !== 'cf-brti' ||
      horizon?.status !== 'issued' ||
      horizon.mode !== settlement.chartMode)
  )
    return unavailable;
  const forecast = {
    available: true,
    capturedAt,
    aboveProbability: settlement.probabilityYes,
    belowProbability: settlement.probabilityNo,
    chartVersion: chartIssue.schemaVersion,
    modelVersion: settlement.version,
    modelId: locked ? null : (horizon.modelEvidence?.modelId ?? null),
    modelAvailableAt: locked ? null : (horizon.modelEvidence?.availableAt ?? null),
    chartMode: locked ? 'observed' : settlement.chartMode,
    modelUsed: settlement.modelUsed,
    calibrationStatus: settlement.calibrationStatus,
    horizonSeconds: settlement.horizonSeconds,
    provenance: chartIssue.provenance,
    referenceSource: 'cf-brti',
    referencePrice: locked ? null : chartIssue.anchor?.price,
    referenceAt: locked ? null : chartIssue.anchor?.eventAt,
    referenceReceivedAt: locked ? null : chartIssue.anchor?.availableAt,
    marketTicker: contract.ticker,
    contract: getKalshiContract(contract),
  };
  return isChartTradingForecast(forecast, contract, capturedAt) ? forecast : unavailable;
}
