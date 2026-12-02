import LiveEstimates from './features/LiveEstimates/LiveEstimates';
import OpeningPrediction from './features/RoundForecast/components/OpeningPrediction';
import RoundMonitoring from './features/RoundForecast/components/RoundMonitoring';
import { formatCountdown } from '@/utils/format.utils';
import './assets/forecasting.scss';

const eventTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const eventDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

const Forecasting = ({ now, marketData, estimates, onSelectMarket, opening, monitoring }) => {
  const { kalshiMarkets = [], selectedMarket, hasContractError } = marketData;
  const markets = kalshiMarkets.filter((market) => Number.isFinite(now) && market.expiresAt > now);
  const market = markets.find((item) => item.ticker === selectedMarket?.ticker);
  return (
    <section className="forecast-panel dashboard-panel" aria-labelledby="chart-forecast-heading">
      <h2 id="chart-forecast-heading" className="section-title">
        Bitcoin forecast
      </h2>
      <div className="contract-controls">
        <div className="contract-picker">
          <label htmlFor="chart-contract">Kalshi contract</label>
          <select
            id="chart-contract"
            value={market?.ticker ?? ''}
            disabled={!markets.length}
            onChange={(event) => onSelectMarket(event.target.value)}
          >
            {!market && (
              <option value="">
                {hasContractError ? 'Contracts unavailable' : 'Waiting for contracts…'}
              </option>
            )}
            {markets.map((item) => (
              <option key={item.ticker} value={item.ticker}>
                {eventDate.format(item.startsAt)} · {eventTime.format(item.startsAt)} –{' '}
                {eventTime.format(item.expiresAt)}
                {item.target == null ? ' · target pending' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="contract-countdown">
          <span>Time to close</span>
          <strong role="timer" aria-label="Time until contract close">
            {market ? formatCountdown(market.expiresAt - now) : '—'}
          </strong>
        </div>
      </div>
      {hasContractError && (
        <p className="small text-secondary mb-1" role="status">
          Kalshi contract refresh failed. Retrying automatically.
        </p>
      )}
      {market?.url && (
        <a className="contract-rules-link" href={market.url} target="_blank" rel="noreferrer">
          View contract and rules ↗
        </a>
      )}
      {opening?.upcoming && (
        <OpeningPrediction opening={opening.upcoming} now={now} title="Next round prediction" />
      )}
      {opening && <OpeningPrediction opening={opening} now={now} />}
      {monitoring && (
        <RoundMonitoring monitoring={monitoring} opening={opening?.record} now={now} />
      )}
      <LiveEstimates estimates={estimates} />
    </section>
  );
};
export default Forecasting;
