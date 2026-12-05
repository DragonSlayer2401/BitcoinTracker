import {
  isMarketTime,
  matchesMarketIdentity,
  isCoinbaseMinuteSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import {
  chartForecastHorizons,
  chartForecastVersion,
} from '../../TechnicalForecast/utils/chartModelFeatures.utils';
const price = (value) => Number.isFinite(value) && value > 0;
export const selectIssueHorizon = (issue, cutoff, endAt) => {
  if (!issue || issue.schemaVersion !== chartForecastVersion || !Array.isArray(issue.forecasts))
    return { reason: 'missing_chart_forecast' };
  if (issue.decisionAt !== cutoff) return { reason: 'chart_cutoff_mismatch' };
  if (!['original-recording', 'synthetic-fixture'].includes(issue.provenance))
    return { reason: 'settlement_provenance_mismatch' };
  const { anchor, series } = issue;
  if (!matchesMarketIdentity(issue, 'coinbase-btc-usd') || !isCoinbaseMinuteSeries(series))
    return { reason: 'unsupported_chart_series' };
  if (
    !matchesMarketIdentity(anchor, 'coinbase-btc-usd') ||
    !price(anchor.price) ||
    !isMarketTime(anchor.eventAt) ||
    anchor.eventAt % 1000 ||
    !isMarketTime(anchor.availableAt) ||
    anchor.eventAt > anchor.availableAt ||
    anchor.availableAt > cutoff ||
    anchor.eventAt !== Math.floor(cutoff / 60_000) * 60_000
  )
    return { reason: 'stale_or_invalid_chart_anchor' };
  // Horizon selection depends solely on the scheduled close. A longer,
  // differently conditioned thesis must not rescue an abstention on this one.
  const horizon = chartForecastHorizons.find(
    (seconds) => seconds >= 60 && cutoff + seconds * 1000 >= endAt,
  );
  const matches = issue.forecasts.filter((entry) => entry?.horizonSeconds === horizon);
  if (!horizon || matches.length !== 1) return { reason: 'missing_covering_chart_horizon' };
  const [forecast] = matches;
  if (
    !matchesMarketIdentity(forecast, series.sourceId) ||
    (forecast.series && !isCoinbaseMinuteSeries(forecast.series))
  )
    return { reason: 'unsupported_chart_series' };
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
