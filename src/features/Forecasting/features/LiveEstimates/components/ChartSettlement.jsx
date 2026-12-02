import { formatPercent, formatPrice } from '@/utils/format.utils';
import { horizonLabel, intervalLabel, outlookLabel } from '../../../utils/outlookDisplay.utils';

const reasons = {
  spot_index_basis_unverified: 'The Coinbase chart has no verified conversion to BRTI.',
  incomplete_elapsed_window: 'Some elapsed final-minute BRTI readings are missing.',
  missing_chart_forecast: 'Waiting for the independent BRTI price forecast.',
  chart_forecast_not_issued: 'The price chart could not issue a forecast for the closing horizon.',
  missing_covering_chart_horizon: 'The close is outside the available chart horizons.',
  chart_anchor_receipt_unavailable:
    'The original BRTI reading for the chart reference is unavailable.',
  stale_or_invalid_chart_anchor: 'Waiting for a fresh BRTI chart reference.',
  market_specification_not_available_at_cutoff:
    'The contract details had not arrived at this cutoff.',
  unverified_settlement_rules: 'The settlement rules could not be verified for this contract.',
  unverified_market_specification: 'Waiting for verified contract details.',
};

const settlementPercent = (probability, isFixed) => {
  if (isFixed) return formatPercent(probability);
  if (probability < 0.001) return '<0.1%';
  if (probability > 0.999) return '>99.9%';
  return formatPercent(probability);
};

const ChartSettlement = ({ projection }) => {
  const { probabilityYes, probabilityNo, officialResult, quality } = projection ?? {};
  const isAvailable = projection?.status === 'available';
  const isOfficial = projection?.status === 'resolved' && officialResult;
  const isLocal = quality === 'complete-local-window';
  const isLocked = quality === 'locked-local-comparison';
  const hasProbabilities =
    isAvailable && Number.isFinite(probabilityYes) && Number.isFinite(probabilityNo);
  let call = 'Settlement estimate unavailable';
  if (isOfficial) call = officialResult.result === 'YES' ? 'Official UP' : 'Official DOWN';
  else if (isLocked) call = 'UP locked by observed readings';
  else if (isLocal) call = projection.localResult === 'YES' ? 'Local UP' : 'Local DOWN';
  else if (hasProbabilities)
    call =
      probabilityYes === probabilityNo
        ? 'Even odds'
        : probabilityYes > probabilityNo
          ? 'Leans UP'
          : 'Leans DOWN';
  return (
    <section className="chart-settlement" aria-label="Kalshi settlement forecast">
      <h3>Kalshi settlement forecast</h3>
      <p className="chart-call">{call}</p>
      {isOfficial ? (
        <p className="chart-note">
          Kalshi finalized the contract at {formatPrice(officialResult.settlementPrice)}.
        </p>
      ) : isLocal ? (
        <p className="chart-note">
          Calculated from all 60 final-minute readings. Awaiting Kalshi’s official result.
        </p>
      ) : isLocked ? (
        <p className="chart-note">
          The observed sum already guarantees UP for every positive remaining reading. The final
          average is pending.
        </p>
      ) : !hasProbabilities ? (
        <p className="chart-note">
          {projection?.reason
            ? (reasons[projection.reason] ?? outlookLabel(projection.reason))
            : 'Waiting for verified contract and chart data.'}
        </p>
      ) : null}
      {!hasProbabilities && Number.isFinite(projection?.horizonSeconds) && (
        <p className="chart-note">Closing horizon · {horizonLabel(projection.horizonSeconds)}</p>
      )}
      {hasProbabilities && (
        <>
          <dl className="chart-metrics chart-settlement-odds">
            <div>
              <dt>UP · at or above</dt>
              <dd>{settlementPercent(probabilityYes, isLocal || isLocked)}</dd>
            </div>
            <div>
              <dt>DOWN · below</dt>
              <dd>{settlementPercent(probabilityNo, isLocal || isLocked)}</dd>
            </div>
          </dl>
          {!isLocal && !isLocked && (
            <p className="chart-note">
              From the {horizonLabel(projection.horizonSeconds)} price forecast ·{' '}
              {projection.chartMode === 'trained' ? 'Trained chart model' : 'Chart heuristic'} ·{' '}
              Uncalibrated settlement probabilities
            </p>
          )}
          {Number.isFinite(projection.expectedSettlement) && (
            <dl className="chart-metrics">
              <div>
                <dt>{isLocal ? 'Local final average' : 'Expected final average'}</dt>
                <dd>{formatPrice(projection.expectedSettlement)}</dd>
              </div>
              {!isLocal && projection.settlementInterval && (
                <div>
                  <dt>Central 80% of assumed paths</dt>
                  <dd>{intervalLabel(projection.settlementInterval)}</dd>
                </div>
              )}
            </dl>
          )}
        </>
      )}
      {!isOfficial && Number.isFinite(projection?.observedSampleCount) && (
        <p className="chart-note">
          Final-minute readings · {projection.observedSampleCount} of 60 received
          {Number.isFinite(projection.missingElapsedSampleCount) && (
            <> · {projection.missingElapsedSampleCount} elapsed readings missing</>
          )}
        </p>
      )}
      {projection?.assumptions?.length > 0 && (
        <details className="chart-evidence">
          <summary>Settlement method</summary>
          <ul>
            {projection.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};

export default ChartSettlement;
