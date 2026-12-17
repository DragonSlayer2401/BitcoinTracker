import { formatDateTime } from '@/utils/format.utils';
import { NO_OPENING_PATTERN } from '../../RoundForecast/utils/openingModel.config';
import '../assets/openingComparison.scss';

const settlement = ({ probabilityUp, probabilityDown }) => {
  if (!Number.isFinite(probabilityUp) || !Number.isFinite(probabilityDown)) return 'Unavailable';
  const tenthsUp = Math.round(probabilityUp * 1000);
  return 'UP ' + tenthsUp / 10 + '% · DOWN ' + (1000 - tenthsUp) / 10 + '%';
};
const chartLabels = {
  chart_vwapDistance: 'Price relative to the five-bar volume-weighted average',
  chart_ema9Change: 'Change in the nine-bar exponential moving average',
  chart_ema9Acceleration: 'Acceleration of the nine-bar exponential moving average',
  chart_obvChange: 'Change in on-balance volume',
};
const readable = (value) =>
  chartLabels[value] ?? value.replaceAll('_', ' ').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
const featuresFor = (forecast, side) =>
  (forecast.contributions ?? [])
    .filter(
      (item) => Number.isFinite(item.effect) && (side === 'UP' ? item.effect > 0 : item.effect < 0),
    )
    .map((item) => readable(item.feature));
const describeTime = (at) =>
  Number.isFinite(at) ? (
    <time dateTime={new Date(at).toISOString()}>{formatDateTime(at)}</time>
  ) : (
    'Time unavailable'
  );

const ModelEvidence = ({ forecast }) => {
  const forCall = featuresFor(forecast, forecast.direction);
  const againstCall = featuresFor(forecast, forecast.direction === 'UP' ? 'DOWN' : 'UP');
  const chart = forecast.evidence;
  return (
    <details className="opening-signals">
      <summary>Supporting and opposing evidence</summary>
      <p>These inputs moved the V3 score before calibration.</p>
      <dl>
        <div>
          <dt>Supporting {forecast.direction}</dt>
          <dd>{forCall.join(', ') || 'None recorded'}</dd>
        </div>
        <div>
          <dt>Opposing {forecast.direction}</dt>
          <dd>{againstCall.join(', ') || 'None recorded'}</dd>
        </div>
      </dl>
      {(chart?.supporting?.length > 0 || chart?.opposing?.length > 0) && (
        <>
          <p>Technical chart outlook · {chart.chartDirection ?? 'Unavailable'}</p>
          <dl>
            <div>
              <dt>Supporting the chart</dt>
              <dd>{chart.supporting?.join(' ') || 'None recorded'}</dd>
            </div>
            <div>
              <dt>Opposing the chart</dt>
              <dd>{chart.opposing?.join(' ') || 'None recorded'}</dd>
            </div>
          </dl>
        </>
      )}
    </details>
  );
};

const OpeningComparison = ({ record, compact }) => {
  const { decision, technical, probabilistic: forecast } = record;
  const { direction, training } = forecast;
  const active = forecast.role === 'active';
  const v2Side = active ? forecast.v2Direction : (decision?.side ?? forecast.v2Direction);
  const paired = ['UP', 'DOWN'].includes(v2Side);
  const skippedReason =
    forecast.v2Reason === NO_OPENING_PATTERN
      ? 'No qualifying chart pattern.'
      : forecast.v2Reason
        ? readable(forecast.v2Reason)
        : 'No directional call recorded.';
  const v2Version = forecast.v2Version ?? (!active && technical?.modelVersion);
  const agreement = paired
    ? direction === v2Side
      ? 'Models agree'
      : 'Models disagree'
    : 'V3 only';
  return (
    <div className="opening-comparison">
      <div className="opening-models" aria-live="polite">
        <div>
          <strong className="opening-role">V2 {active ? 'comparison' : 'official'}</strong>
          <p className="opening-side">{paired ? v2Side : 'Skipped'}</p>
          {paired ? (
            describeTime(active ? forecast.issuedAt : (decision?.issuedAt ?? forecast.issuedAt))
          ) : (
            <>
              <span>{skippedReason}</span>
              {describeTime(forecast.issuedAt)}
            </>
          )}
          {v2Version && <span>{v2Version}</span>}
        </div>
        <div>
          <strong className="opening-role">V3 {active ? 'official' : 'experimental'}</strong>
          <p className="opening-side">{direction}</p>
          {describeTime(forecast.issuedAt)}
          <span>{forecast.modelVersion}</span>
        </div>
      </div>
      <div className="opening-verdict">
        <strong data-disagree={paired && direction !== v2Side}>{agreement}</strong>
        <span>V3 settlement · {settlement(forecast)}</span>
      </div>
      <p>
        {forecast.calibrationStatus === 'platt_fitted'
          ? 'Platt calibration fitted'
          : 'Uncalibrated'}
        {!active && training?.origin !== 'reconstructed' && ' · awaiting live validation'}
        {Number.isInteger(training?.count) && (
          <> · {training.count.toLocaleString()} training examples</>
        )}
      </p>
      {training?.origin === 'reconstructed' && (
        <p>
          Reduced model trained on reconstructed history · unvalidated. Excluded from promotion.
        </p>
      )}
      {compact && <ModelEvidence forecast={forecast} />}
    </div>
  );
};
export default OpeningComparison;
