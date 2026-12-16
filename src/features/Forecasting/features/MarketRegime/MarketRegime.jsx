import { useId, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { formatDateTime, formatPercent, formatPrice } from '@/utils/format.utils';
import RegimeIndicators from './components/RegimeIndicators';
import './assets/marketRegime.scss';

const regimes = {
  bullish: 'Bullish trend',
  bearish: 'Bearish trend',
  ranging: 'Ranging',
  choppy: 'Choppy and unstable',
  transitional: 'Transitional',
};

const RegimeSummary = ({ current, barCount, reason, delayed }) => {
  if (!current)
    return (
      <p>
        {reason?.includes('stale')
          ? 'Waiting for a fresh Coinbase close.'
          : 'Waiting for enough consecutive Coinbase candles.'}{' '}
        {barCount > 0 && `${barCount} completed minutes available.`}
      </p>
    );
  return (
    <>
      {delayed && (
        <p>
          <strong className="regime-delay">Delayed</strong> · Through{' '}
          <time dateTime={new Date(current.endAt).toISOString()}>
            {formatDateTime(current.endAt)}
          </time>
        </p>
      )}
      <div className="regime-reading">
        <strong data-regime={current.regime}>{regimes[current.regime]}</strong>
        <span>{formatPercent(current.confidence, 0)} regime confidence</span>
        <span>
          {current.volatility ? `${current.volatility} volatility` : 'Volatility warming up'}
        </span>
        {current.crisis && <strong className="regime-crisis">Crisis</strong>}
      </div>
      <p>{current.explanation}</p>
    </>
  );
};

const RegimeDetails = ({ analysis }) => {
  const { current, transitions = [], barCount } = analysis;
  return (
    <>
      <RegimeSummary {...analysis} />
      {current && (
        <>
          <p>
            {analysis.delayed
              ? 'Waiting for the latest Coinbase close. '
              : `Based on completed Coinbase minutes through ${formatDateTime(current.endAt)}. `}
            Confidence measures how closely prices fit this regime. It does not estimate the chance
            of a correct prediction.
          </p>
          {current.crisis && current.crisisSources?.length > 0 && (
            <p>Market stress is also visible in {current.crisisSources.join(' and ')}.</p>
          )}
          <dl className="regime-metrics">
            <div>
              <dt>Trend strength</dt>
              <dd>{current.trendStrength}</dd>
            </div>
            <div>
              <dt>Directional efficiency</dt>
              <dd>{current.efficiency}</dd>
            </div>
            <div>
              <dt>Choppiness</dt>
              <dd>{current.choppiness ?? 'Unavailable'}</dd>
            </div>
            <div>
              <dt>Chart-pattern reliability</dt>
              <dd>{current.patternReliability}</dd>
            </div>
          </dl>
          <p>Pattern reliability is an estimate of how much weight to give chart patterns.</p>
          {Number.isFinite(current.range?.support) &&
            Number.isFinite(current.range?.resistance) && (
              <p>
                Support at {formatPrice(current.range.support)} · Resistance at{' '}
                {formatPrice(current.range.resistance)}
              </p>
            )}
        </>
      )}
      <h3>Recent changes</h3>
      {transitions.length ? (
        <ol className="regime-changes">
          {transitions
            .slice(-3)
            .reverse()
            .map(({ endAt, from, to, reason }) => (
              <li key={`${endAt}/${from}/${to}`}>
                <strong>
                  {from} → {to}
                </strong>
                <time dateTime={new Date(endAt).toISOString()}>{formatDateTime(endAt)}</time>
                <p>{reason}</p>
              </li>
            ))}
        </ol>
      ) : (
        <p>No confirmed changes in the available history.</p>
      )}
      <p>
        On the live chart, a blue diamond marks a regime change. Use <b>Overlay settings</b> to hide
        changes or show Supertrend levels.
      </p>
      {current && <RegimeIndicators current={current} barCount={barCount} />}
    </>
  );
};

const MarketRegime = ({ analysis }) => {
  const [open, setOpen] = useState(false);
  const heading = useId();
  const detailsHeading = useId();
  return (
    <section className="market-regime" aria-labelledby={heading}>
      <div className="chart-section-heading">
        <h3 id={heading}>Market regime</h3>
        <Button
          size="sm"
          variant="outline-secondary"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          Indicators &amp; changes
        </Button>
      </div>
      <RegimeSummary {...analysis} />
      {open && (
        <Modal
          show
          size="lg"
          scrollable
          className="tracker-modal"
          aria-labelledby={detailsHeading}
          onHide={() => setOpen(false)}
        >
          <Modal.Header closeButton closeLabel="Close market regime analysis">
            <Modal.Title as="h2" id={detailsHeading}>
              Market regime analysis
            </Modal.Title>
          </Modal.Header>
          <Modal.Body className="regime-analysis">
            <RegimeDetails analysis={analysis} />
          </Modal.Body>
        </Modal>
      )}
    </section>
  );
};

export default MarketRegime;
