import { useId, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import SearchableSelect from '@/components/SearchableSelect';
import LiveEstimates from './features/LiveEstimates/LiveEstimates';
import OpeningPrediction from './features/RoundForecast/components/OpeningPrediction';
import RoundMonitoring from './features/RoundForecast/components/RoundMonitoring';
import MarketRegime from './features/MarketRegime/MarketRegime';
import { formatCountdown, formatRoundLabel } from '@/utils/format.utils';
import './assets/forecasting.scss';

const getContractOption = (market) => ({
  value: market.ticker,
  label:
    formatRoundLabel(market.startsAt, market.expiresAt) +
    (market.target == null ? ' · target pending' : ''),
});

const Forecasting = ({
  now,
  marketData,
  estimates,
  onSelectMarket,
  opening,
  monitoring,
  trainingProgress,
  marketRegime,
  selectedHorizon,
  onHorizonChange,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [localHorizon, setLocalHorizon] = useState(null);
  const detailsHeading = useId();
  const contractId = useId();
  const { kalshiMarkets = [], selectedMarket, hasContractError } = marketData;
  const markets = kalshiMarkets.filter((market) => Number.isFinite(now) && market.expiresAt > now);
  const market = markets.find((item) => item.ticker === selectedMarket?.ticker);
  const closeTimer = (
    <div className="contract-countdown">
      <span>Round closes in</span>
      <strong role="timer" aria-label="Time until contract close">
        {market ? formatCountdown(market.expiresAt - now) : '—'}
      </strong>
    </div>
  );
  const readings = (compact) => (
    <>
      <div className="forecast-round-readings">
        {opening?.upcoming && (
          <OpeningPrediction
            opening={opening.upcoming}
            now={now}
            title="Next round prediction"
            compact={compact}
          />
        )}
        {opening && <OpeningPrediction opening={opening} now={now} compact={compact} />}
        {(monitoring || compact) && (
          <RoundMonitoring
            monitoring={monitoring}
            opening={opening?.record}
            now={now}
            compact={compact}
          />
        )}
      </div>
      {compact && trainingProgress}
      {compact && marketRegime && <MarketRegime analysis={marketRegime} />}
      <LiveEstimates
        estimates={estimates}
        now={now}
        compact={compact}
        selectedHorizon={onHorizonChange ? selectedHorizon : localHorizon}
        onHorizonChange={onHorizonChange ?? setLocalHorizon}
      />
    </>
  );
  return (
    <section className="forecast-panel dashboard-panel" aria-labelledby="chart-forecast-heading">
      <div className="forecast-panel-heading">
        <h2 id="chart-forecast-heading" className="section-title mb-0">
          Bitcoin forecast
        </h2>
        <Button
          size="sm"
          variant="outline-secondary"
          aria-haspopup="dialog"
          onClick={() => setDetailsOpen(true)}
        >
          Forecast details
        </Button>
      </div>
      <div className="contract-picker">
        <div className="contract-field">
          <label htmlFor={contractId}>Kalshi contract</label>
          <SearchableSelect
            compact
            inputId={contractId}
            value={market ? getContractOption(market) : null}
            options={markets.map(getContractOption)}
            isDisabled={!markets.length}
            placeholder={hasContractError ? 'Contracts unavailable' : 'Waiting for contracts…'}
            onChange={(option) => onSelectMarket(option.value)}
          />
        </div>
        {closeTimer}
      </div>
      {hasContractError && (
        <p className="small text-secondary mb-1" role="status">
          Kalshi contract refresh failed. Retrying automatically.
        </p>
      )}
      <div className="forecast-overview">{readings(true)}</div>
      {detailsOpen && (
        <Modal
          show
          onHide={() => setDetailsOpen(false)}
          scrollable
          size="lg"
          className="tracker-modal"
          aria-labelledby={detailsHeading}
        >
          <Modal.Header closeButton>
            <Modal.Title id={detailsHeading}>Forecast details</Modal.Title>
          </Modal.Header>
          <Modal.Body className="bitcoin-tracker">
            <div className="forecast-panel">
              <div className="contract-details">
                {closeTimer}
                {market?.url && (
                  <a
                    className="contract-rules-link"
                    href={market.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Contract rules ↗
                  </a>
                )}
              </div>
              {readings(false)}
            </div>
          </Modal.Body>
        </Modal>
      )}
    </section>
  );
};
export default Forecasting;
