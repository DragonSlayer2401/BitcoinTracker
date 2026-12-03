import { useId, useMemo, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import SearchableSelect from '@/components/SearchableSelect';
import AdditionalChartEvidence from './AdditionalChartEvidence';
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
const emptyLines = [];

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

const EvidenceLines = ({ title, lines }) =>
  lines?.length > 0 && (
    <>
      <strong>{title}</strong>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );

const ChartEvidence = ({ supporting, opposing, measurements, underlying }) => (
  <>
    <EvidenceLines title="Supporting evidence" lines={supporting} />
    <EvidenceLines title="Contradictory evidence" lines={opposing} />
    {underlying && (
      <>
        <EvidenceLines
          title={`Supports the underlying ${underlying.chartOutlook} chart hypothesis`}
          lines={underlying.chartEvidence?.supporting}
        />
        <EvidenceLines
          title={`Conflicts with the underlying ${underlying.chartOutlook} chart hypothesis`}
          lines={underlying.chartEvidence?.contradicting}
        />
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
  </>
);

const IndependentChartForecast = ({
  issue,
  modelStatus,
  settlementHorizon,
  compact,
  selectedHorizon,
  onHorizonChange,
}) => {
  const selectId = useId();
  const evidenceHeading = useId();
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [localHorizon, setLocalHorizon] = useState(null);
  const selectedSeconds = onHorizonChange ? selectedHorizon : localHorizon;
  const forecasts = issue?.forecasts ?? [];
  const horizonOptions = forecasts.map(({ horizonSeconds }) => ({
    value: horizonSeconds,
    label: horizonLabel(horizonSeconds),
  }));
  const forecast =
    forecasts.find(
      (item) => item.horizonSeconds === (selectedSeconds ?? settlementHorizon ?? 60),
    ) ??
    forecasts.find((item) => item.horizonSeconds === 60) ??
    forecasts[0];
  const hasEvidence = forecast && forecast.status !== 'insufficient_evidence';
  const pattern = forecast?.primaryPattern;
  const probabilities = forecast?.directionalProbability;
  const supporting = forecast?.supportingEvidence ?? emptyLines;
  const opposing = forecast?.contradictoryEvidence ?? emptyLines;
  const measurements = useMemo(() => chartMeasurements(forecast), [forecast]);
  const modelEvidence = forecast?.modelEvidence;
  const underlying =
    modelEvidence?.chartOutlook &&
    modelEvidence.chartOutlook !== forecast.outlook &&
    modelEvidence.chartEvidence
      ? modelEvidence
      : null;
  const [measurementLabel, measurementValue, formatMeasurement] = measurements[0] ?? [];
  const patternSummary = pattern && (
    <p className="chart-setup">
      <strong>{outlookLabel(pattern.type)}</strong> · {outlookLabel(pattern.state)}
    </p>
  );
  const methodNote = hasEvidence && (
    <p className="chart-note">
      {forecast.mode === 'trained' ? 'Trained chart model' : 'Chart heuristic · unvalidated'} ·{' '}
      {horizonLabel(forecast.intervalSeconds)} candles
    </p>
  );
  const hasDetails = Boolean(
    supporting.length > 1 || opposing.length || measurements.length || underlying,
  );
  const hasRecordedEvidence = Boolean(supporting.length || pattern || hasDetails);
  const unavailableReason = forecast?.limitations?.length
    ? outlookLabel(forecast.limitations[0])
    : 'Waiting for receipt-dated price history.';
  return (
    <section className="chart-movement" aria-label="Independent BTC price forecast">
      <div className="chart-section-heading">
        <h3>{compact ? 'Price outlook' : 'Independent BTC price forecast'}</h3>
        {forecast && (
          <div className="chart-horizon">
            <label htmlFor={selectId}>Price horizon</label>
            <SearchableSelect
              compact
              className="horizon-picker"
              inputId={selectId}
              options={horizonOptions}
              value={horizonOptions.find((option) => option.value === forecast.horizonSeconds)}
              onChange={(option) => (onHorizonChange ?? setLocalHorizon)(option.value)}
            />
          </div>
        )}
      </div>
      <div className="chart-outlook-summary">
        <p className={'chart-call ' + (forecast?.outlook ?? '')}>{chartStatus(forecast)}</p>
        {(compact || hasEvidence) && (
          <dl className="chart-metrics">
            <div>
              <dt>Expected move</dt>
              <dd>{signedPrice(hasEvidence ? forecast.expectedDisplacement : null)}</dd>
            </div>
            <div>
              <dt>Expected price</dt>
              <dd>
                {hasEvidence && Number.isFinite(forecast.expectedPrice)
                  ? formatPrice(forecast.expectedPrice)
                  : 'Unavailable'}
              </dd>
            </div>
            {!compact && (
              <div>
                <dt>Price range</dt>
                <dd>{intervalLabel(forecast.range)}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
      {compact ? (
        <section className="chart-evidence-summary" aria-label="Chart evidence">
          <div className="chart-section-heading">
            <h4>Chart evidence</h4>
            {hasRecordedEvidence && (
              <Button
                type="button"
                size="sm"
                variant="outline-secondary"
                aria-haspopup="dialog"
                onClick={() => setEvidenceOpen(true)}
              >
                View chart evidence
              </Button>
            )}
          </div>
          {supporting.length > 0 && (
            <p className="chart-note">
              <strong>Supporting</strong> {supporting[0]}
            </p>
          )}
          {opposing.length > 0 && (
            <p className="chart-note">
              <strong>Opposing</strong> {opposing[0]}
            </p>
          )}
          {!supporting.length &&
            !opposing.length &&
            (patternSummary ?? (
              <p className="chart-note">
                {measurementLabel
                  ? measurementLabel + ' · ' + formatMeasurement(measurementValue)
                  : !hasEvidence
                    ? unavailableReason
                    : 'No chart evidence recorded for this horizon.'}
              </p>
            ))}
          <AdditionalChartEvidence
            supporting={supporting}
            opposing={opposing}
            pattern={pattern}
            measurements={measurements}
          />
          {evidenceOpen && (
            <Modal
              show
              onHide={() => setEvidenceOpen(false)}
              scrollable
              size="lg"
              className="tracker-modal chart-evidence-modal"
              aria-labelledby={evidenceHeading}
            >
              <Modal.Header closeButton closeLabel="Close chart evidence">
                <Modal.Title id={evidenceHeading}>
                  Chart evidence{forecast && ' · ' + horizonLabel(forecast.horizonSeconds)}
                </Modal.Title>
              </Modal.Header>
              <Modal.Body className="bitcoin-tracker">
                <div className="chart-evidence">
                  {methodNote}
                  {patternSummary}
                  <ChartEvidence
                    supporting={supporting}
                    opposing={opposing}
                    measurements={measurements}
                    underlying={underlying}
                  />
                  {!hasRecordedEvidence && (
                    <p>
                      {hasEvidence
                        ? 'No chart evidence recorded for this horizon.'
                        : unavailableReason}
                    </p>
                  )}
                </div>
              </Modal.Body>
            </Modal>
          )}
        </section>
      ) : hasEvidence ? (
        <>
          {methodNote}
          {patternSummary}
          {supporting.length > 0 && <p className="chart-note">{supporting[0]}</p>}
          {hasDetails && (
            <details className="chart-evidence">
              <summary>More chart evidence</summary>
              <ChartEvidence
                supporting={supporting.slice(1)}
                opposing={opposing}
                measurements={measurements}
                underlying={underlying}
              />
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
        <p className="chart-note">{unavailableReason}</p>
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
