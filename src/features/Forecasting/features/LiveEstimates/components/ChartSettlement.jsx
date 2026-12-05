import { formatPercent, formatPrice } from '@/utils/format.utils';
import { horizonLabel, intervalLabel } from '../../../utils/outlookDisplay.utils';

const reasons = {
  awaiting_exchange_result: 'The round closed. Waiting for Kalshi’s published result.',
  round_not_open: 'The selected round has not opened yet.',
  missing_contract: 'Waiting for a verified Kalshi target and closing time.',
  chart_forecast_not_issued:
    'The Coinbase chart has too little directional evidence for the closing horizon.',
  missing_covering_chart_horizon: 'The close is outside the available chart horizons.',
  stale_or_invalid_chart_anchor: 'Waiting for a current Coinbase minute close.',
};

const percent = (value) => {
  if (value < 0.001) return '<0.1%';
  if (value > 0.999) return '>99.9%';
  return formatPercent(value);
};

const ChartSettlement = ({ projection }) => {
  const official = projection?.officialResult;
  const available = projection?.status === 'available';
  return (
    <section className="chart-settlement" aria-label="Kalshi settlement forecast">
      <h3>Round close estimate</h3>
      {official ? (
        <>
          <p className="chart-call">Official {official.result === 'YES' ? 'UP' : 'DOWN'}</p>
          <p className="chart-note">
            Kalshi finalized the contract at {formatPrice(official.settlementPrice)}.
          </p>
        </>
      ) : available ? (
        <>
          <p className="chart-call">Coinbase estimate · {projection.spotSide}</p>
          <dl className="chart-metrics">
            <div>
              <dt>Expected Coinbase price at close</dt>
              <dd>{formatPrice(projection.expectedSpotClose)}</dd>
            </div>
            <div>
              <dt>Kalshi target</dt>
              <dd>{formatPrice(projection.target)}</dd>
            </div>
            {projection.spotInterval && (
              <div>
                <dt>Modeled Coinbase range (80%)</dt>
                <dd>{intervalLabel(projection.spotInterval)}</dd>
              </div>
            )}
            {Number.isFinite(projection.probabilityYes) && (
              <>
                <div>
                  <dt>Spot at or above target</dt>
                  <dd>{percent(projection.probabilityYes)}</dd>
                </div>
                <div>
                  <dt>Spot below target</dt>
                  <dd>{percent(projection.probabilityNo)}</dd>
                </div>
              </>
            )}
          </dl>
          <p className="chart-note">
            {horizonLabel(projection.horizonSeconds)} Coinbase forecast ·{' '}
            {projection.chartMode === 'trained' ? 'Trained chart model' : 'Chart heuristic'}. Spot
            estimates are uncalibrated. Kalshi publishes the official result.
          </p>
        </>
      ) : (
        <p className="chart-note">
          {reasons[projection?.reason] ?? 'Waiting for sufficient Coinbase BTC-USD prices.'}
        </p>
      )}
    </section>
  );
};
export default ChartSettlement;
