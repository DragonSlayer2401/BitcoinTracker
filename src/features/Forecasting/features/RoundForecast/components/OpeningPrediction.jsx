import { formatDateTime, formatPrice } from '@/utils/format.utils';
import { nextRoundLeadMs } from '../utils/roundSchedule.utils';
import { outlookLabel } from '../../../utils/outlookDisplay.utils';
import OpeningEvidence from '../../ProbabilisticForecast/components/OpeningEvidence';
import OpeningComparison from '../../ProbabilisticForecast/components/OpeningComparison';
import ContextualOpening from '../../ContextualForecast/components/ContextualOpening';

const passReasons = {
  conflicting_or_unresolved_direction:
    'The opening chart evidence did not support a single direction.',
  undocumented_halfway_rounding: 'The contract rules leave this rounding tie unresolved.',
  unavailable_movement_scale: 'The opening prices provided too little evidence to project a move.',
};

const trendReasons = {
  trained_chart_trend: 'The trained chart forecast supplied the direction for the next round.',
  primary_path_trend: 'The primary projected price path supplied the direction for the next round.',
  chart_trend: 'The 15-minute chart forecast supplied the direction for the next round.',
  recent_price_change: 'The latest price change broke a tie in the longer trend.',
  observed_price_trend: 'The direction follows the change in observed prices.',
  observed_candle_body: 'The direction follows the latest candle with a change from open to close.',
  single_observation_tie_up: 'Only one price was available. The forecast used the UP tie-break.',
  flat_price_tie_up: 'The available prices were flat. The forecast used the UP tie-break.',
};

const describeTrend = (technical, decision) => {
  const start = technical?.trend?.comparison?.price;
  const end = technical?.anchor?.price;
  if (Number.isFinite(start) && Number.isFinite(end) && start !== end)
    return `Observed prices moved from ${formatPrice(start)} to ${formatPrice(end)}.`;
  return trendReasons[decision.reason] ?? outlookLabel(decision.reason);
};

const pendingLabel = {
  'awaiting-opening': 'Waiting for the round opening.',
  'unrecorded-opening': 'No opening record was found for this round.',
  'awaiting-reference': 'Opening forecast saved. Waiting for the official reference.',
  'missed-opening': 'Missed opening. No opening forecast was recorded.',
  'missing-reference': 'Opening forecast saved. No official reference was available before close.',
};

const OpeningPrediction = ({
  opening,
  now,
  title = 'Original round prediction',
  compact = false,
}) => {
  const { record, captureFailed, unavailable, startsAt } = opening;
  const decision = record?.decision;
  const technical = record?.technical;
  const compare = ['UP', 'DOWN'].includes(record?.probabilistic?.direction);
  const side = decision?.side;
  const captureError = captureFailed && 'Opening capture unavailable. Retrying.';
  const readError = unavailable && 'Opening record unavailable. Retrying.';
  const forecastAt = startsAt - nextRoundLeadMs;
  const scheduled = Number.isFinite(now) && now < forecastAt;
  const upcoming = Number.isFinite(now) && now >= forecastAt && now < startsAt;
  const waiting = scheduled
    ? 'Prediction scheduled for ' + formatDateTime(forecastAt) + '.'
    : upcoming && 'Waiting for pre-round price data.';
  const confirmed = technical || record?.status === 'missed-opening';
  const message =
    side ||
    (confirmed && pendingLabel[record.status]) ||
    readError ||
    captureError ||
    waiting ||
    pendingLabel[record?.status] ||
    'Checking the opening record…';
  return (
    <section className="opening-prediction" aria-label={title} data-comparison={compare}>
      <h3>{title}</h3>
      {compare ? (
        <OpeningComparison record={record} compact={compact} />
      ) : (
        <p aria-live="polite" className="opening-side">
          {message}
        </p>
      )}
      <ContextualOpening record={record} now={now} compact={compact} />
      <OpeningEvidence forecast={record?.probabilistic} compact={compact} />
      {!compact && Number.isFinite(startsAt) && (
        <p className="chart-note">
          Scheduled open{' '}
          <time dateTime={new Date(startsAt).toISOString()}>{formatDateTime(startsAt)}</time>
        </p>
      )}
      {!compact && technical?.thesis?.outlook && (
        <dl className="chart-metrics">
          <div>
            <dt>
              {technical.schemaVersion === 'round-opening-technical-v3'
                ? 'Settlement forecast'
                : technical.schemaVersion === 'round-opening-technical-v2'
                  ? 'Pre-round trend'
                  : 'Opening price outlook'}
            </dt>
            <dd>
              {outlookLabel(technical.thesis.outlook)}
              {technical.series?.sourceId && ' · ' + outlookLabel(technical.series.sourceId)}
            </dd>
          </div>
        </dl>
      )}
      {confirmed && !side && (captureError || readError) && (
        <p className="chart-note">{captureError || readError}</p>
      )}
      {!compact && side && (
        <>
          {decision.schemaVersion === 'round-opening-decision-v2' && (
            <p className="chart-note">{describeTrend(technical, decision)}</p>
          )}
          {side === 'PASS' && decision.reason && (
            <p className="chart-note">
              {passReasons[decision.reason] ?? outlookLabel(decision.reason)}
            </p>
          )}
          <dl className="chart-metrics">
            <div>
              <dt>Prediction issued</dt>
              <dd>{formatDateTime(decision.issuedAt)}</dd>
            </div>
            {Number.isFinite(decision.reference?.availableAt) &&
              decision.reference.availableAt > startsAt && (
                <div>
                  <dt>Official reference available</dt>
                  <dd>{formatDateTime(decision.reference.availableAt)}</dd>
                </div>
              )}
            {Number.isFinite(decision.reference?.target) && (
              <div>
                <dt>Opening target</dt>
                <dd>{formatPrice(decision.reference.target)}</dd>
              </div>
            )}
            {Number.isFinite(decision.expectedSettlement) && (
              <div>
                <dt>Expected closing average</dt>
                <dd>{formatPrice(decision.expectedSettlement)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </section>
  );
};

export default OpeningPrediction;
