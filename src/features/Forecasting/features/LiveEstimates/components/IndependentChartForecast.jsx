import { useId, useState } from 'react';
import { formatPercent, formatPrice } from '@/utils/format.utils';
import {
  horizonLabel,
  intervalLabel,
  outlookLabel,
  signedPrice,
} from '../../../utils/outlookDisplay.utils';

const chartStatus = (forecast) => {
  if (!forecast || forecast.status === 'insufficient_evidence')
    return 'Insufficient chart evidence';
  if (forecast.status === 'uncertain') return 'Conflicting chart evidence';
  return outlookLabel(forecast.outlook);
};

const measured = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 });

const chartMeasurements = (forecast) => {
  if (!forecast) return [];
  const confirmation = forecast.confirmations;
  const uncertainty = forecast.uncertainty;
  return [
    ['Market structure', forecast.marketRegime, outlookLabel],
    ['Chart hypothesis', forecast.hypothesis, outlookLabel],
    ['Chart confirmation', forecast.confirmationStatus, outlookLabel],
    ['RSI', confirmation?.rsi, measured.format],
    ['RSI change', confirmation?.rsiChange, measured.format],
    ['MACD histogram', confirmation?.macdHistogram, measured.format],
    ['MACD histogram change', confirmation?.macdHistogramChange, measured.format],
    ['Nearest support', forecast.support?.[0], formatPrice],
    ['Nearest resistance', forecast.resistance?.[0], formatPrice],
    ['Chart objective', forecast.objectives?.[0], formatPrice],
    ['Invalidation level', forecast.invalidations?.[0], formatPrice],
    [
      'Objective within horizon price scale',
      uncertainty?.objectiveWithinHorizonScale,
      (inside) => (inside ? 'Yes' : 'No'),
    ],
    ['Range method', uncertainty?.method, outlookLabel],
    [
      'Horizon price scale',
      uncertainty?.horizonLogScale,
      (scale) => formatPercent(Math.expm1(scale), 3),
    ],
    ['Historical moves sampled', uncertainty?.absoluteMoveSamples, measured.format],
    ['Lower residual quantile', uncertainty?.lowerQuantile, formatPercent],
    ['Upper residual quantile', uncertainty?.upperQuantile, formatPercent],
    ['Calibration examples', uncertainty?.calibrationRows, measured.format],
    ['Validation examples', uncertainty?.validationRows, measured.format],
  ].filter(
    ([, value]) =>
      Number.isFinite(value) ||
      typeof value === 'boolean' ||
      (typeof value === 'string' && value.length > 0),
  );
};

const IndependentChartForecast = ({ issue, modelStatus, settlementHorizon }) => {
  const selectId = useId();
  const [selectedSeconds, setSelectedSeconds] = useState(null);
  const forecasts = issue?.forecasts ?? [];
  const forecast =
    forecasts.find(
      (item) => item.horizonSeconds === (selectedSeconds ?? settlementHorizon ?? 60),
    ) ??
    forecasts.find((item) => item.horizonSeconds === 60) ??
    forecasts[0];
  const hasEvidence = forecast && forecast.status !== 'insufficient_evidence';
  const pattern = forecast?.primaryPattern;
  const probabilities = forecast?.directionalProbability;
  const primaryEvidence = forecast?.supportingEvidence?.[0];
  const supporting = forecast?.supportingEvidence?.slice(1) ?? [];
  const opposing = forecast?.contradictoryEvidence ?? [];
  const measurements = chartMeasurements(forecast);
  const hasDetails = Boolean(supporting.length || opposing.length || measurements.length);
  return (
    <section className="chart-movement" aria-label="Independent BTC price forecast">
      <div className="chart-section-heading">
        <h3>Independent BTC price forecast</h3>
        {forecast && (
          <div className="chart-horizon">
            <label htmlFor={selectId}>Price horizon</label>
            <select
              id={selectId}
              value={forecast.horizonSeconds}
              onChange={(event) => setSelectedSeconds(Number(event.target.value))}
            >
              {forecasts.map((item) => (
                <option key={item.horizonSeconds} value={item.horizonSeconds}>
                  {horizonLabel(item.horizonSeconds)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <p className={'chart-call ' + (forecast?.outlook ?? '')}>{chartStatus(forecast)}</p>
      {hasEvidence ? (
        <>
          <dl className="chart-metrics">
            <div>
              <dt>Expected move</dt>
              <dd>{signedPrice(forecast.expectedDisplacement)}</dd>
            </div>
            <div>
              <dt>Expected price</dt>
              <dd>{formatPrice(forecast.expectedPrice)}</dd>
            </div>
            <div>
              <dt>Price range</dt>
              <dd>{intervalLabel(forecast.range)}</dd>
            </div>
          </dl>
          <p className="chart-note">
            {forecast.mode === 'trained' ? 'Trained chart model' : 'Chart heuristic · unvalidated'}{' '}
            · {horizonLabel(forecast.intervalSeconds)} candles
          </p>
          {pattern && (
            <p className="chart-setup">
              <strong>{outlookLabel(pattern.type)}</strong> · {outlookLabel(pattern.state)}
            </p>
          )}
          {primaryEvidence && <p className="chart-note">{primaryEvidence}</p>}
          {hasDetails && (
            <details className="chart-evidence">
              <summary>More chart evidence</summary>
              {supporting.length > 0 && (
                <>
                  <strong>Supporting evidence</strong>
                  <ul>
                    {supporting.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
              {opposing.length > 0 && (
                <>
                  <strong>Contradictory evidence</strong>
                  <ul>
                    {opposing.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
              {measurements.length > 0 && (
                <dl className="chart-metrics" aria-label="Selected chart measurements">
                  {measurements.map(([label, value, format]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{format(value)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </details>
          )}
          {probabilities ? (
            <p className="chart-note">
              Calibrated movement probabilities · Up {formatPercent(probabilities.up)} · Neutral{' '}
              {formatPercent(probabilities.neutral)} · Down {formatPercent(probabilities.down)}
            </p>
          ) : (
            <p className="chart-note">Movement probabilities unavailable.</p>
          )}
        </>
      ) : (
        <p className="chart-note">
          {forecast?.limitations?.length
            ? outlookLabel(forecast.limitations[0])
            : 'Waiting for receipt-dated price history.'}
        </p>
      )}
      {modelStatus === 'unavailable' && (
        <p className="chart-note">Configured chart model unavailable.</p>
      )}
      {modelStatus === 'ready' && forecast?.modelSelection?.status === 'fallback' && (
        <p className="chart-note">
          {forecast.modelSelection.reason === 'chart_model_unsupported_horizon'
            ? 'The trained model has no validated forecast for this horizon.'
            : 'The trained model has no eligible forecast for this chart at this cutoff.'}
        </p>
      )}
    </section>
  );
};

export default IndependentChartForecast;
