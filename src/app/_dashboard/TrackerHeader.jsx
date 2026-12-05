import { formatTime } from '@/utils/format.utils';

const TrackerHeader = ({ now, price }) => {
  const feedStatusLabel = price.current
    ? 'Coinbase BTC/USD' + (price.isFresh ? ' live' : ' · last observed')
    : 'Coinbase price unavailable';
  return (
    <div className="monitor-header d-flex justify-content-between align-items-center flex-wrap gap-2">
      <h1 className="mb-0">
        Bitcoin tracker <span>Kalshi · BTC 15m</span>
      </h1>
      <div className="feed-indicator d-flex align-items-center flex-wrap gap-3">
        <div className={`feed-status ${price.isFresh ? 'fresh' : ''}`} role="status">
          <span className="status-dot" />
          {feedStatusLabel}
        </div>
        {price.transport && <span className="small text-secondary">{price.transport}</span>}
        <span className="local-clock small text-secondary">{formatTime(now)} local</span>
      </div>
    </div>
  );
};

export default TrackerHeader;
