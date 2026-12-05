import Icon from '@/components/Icon';
import { formatDateTime, formatPercent, formatPrice, formatTime } from '@/utils/format.utils';
import '../assets/bitcoinPriceSummary.scss';

export default function BitcoinPriceSummary({ price, compact = false }) {
  const { current, isFresh, priceChange, reason, sourceLabel, readingLabel } = price;
  const hasPriceChange = Number.isFinite(priceChange);
  const isPositive = hasPriceChange && priceChange >= 0;

  return (
    <section
      className={`price-summary${compact ? ' price-summary-compact' : ''}`}
      aria-labelledby="bitcoin-heading"
    >
      <div className={`d-flex align-items-center gap-2 ${compact ? '' : 'mb-2'}`}>
        {!compact && (
          <span className="coin-symbol" aria-hidden="true">
            ₿
          </span>
        )}
        <div>
          <h2 id="bitcoin-heading" className="section-title mb-1">
            {sourceLabel}
          </h2>
        </div>
      </div>
      <div
        className={`d-flex align-items-baseline flex-wrap gap-2 ${!isFresh ? 'price-delayed' : ''}`}
      >
        <span className="current-price">{formatPrice(current?.price)}</span>
        {hasPriceChange && (
          <span className={`price-change ${isPositive ? 'positive' : 'negative'}`}>
            <Icon name={isPositive ? 'up' : 'down'} size={15} /> {isPositive ? '+' : ''}
            {formatPercent(priceChange)} <span className="text-secondary fw-normal">~15m</span>
          </span>
        )}
        <span className="small text-secondary ms-auto">
          {current && (
            <>
              {readingLabel}{' '}
              <time dateTime={new Date(current.time).toISOString()}>
                {isFresh ? formatTime(current.time) : formatDateTime(current.time)}
              </time>
              {!isFresh && ' · last observed'}
            </>
          )}
        </span>
      </div>
      {!current && <p className="small text-secondary mt-1 mb-0">{reason}</p>}
    </section>
  );
}
