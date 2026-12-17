import { createCoinbaseFeed } from './coinbaseFeed.service';
import { createCoinbaseOrderBook } from './coinbaseOrderBook.service';
import { createCoinbaseTrades } from './coinbaseTrades.service';

/** Optional recording of full trade and depth observations. */
export const createCoinbaseStream = ({ captureExecutions = false, onTape, ...options } = {}) => {
  const book = createCoinbaseOrderBook();
  const trades = createCoinbaseTrades({ captureExecutions, onTape });
  return createCoinbaseFeed({
    ...options,
    channels: ['matches', 'heartbeat', 'ticker', 'level2_batch'],
    recording: {
      reset: () => {
        book.reset();
        trades.reset();
      },
      getQuality: trades.getQuality,
      apply: (message, timestamp) => {
        if (['snapshot', 'l2update'].includes(message.type)) return book.apply(message, timestamp);
        if (['match', 'last_match', 'heartbeat'].includes(message.type))
          return trades.apply(message, timestamp);
      },
      getSnapshot: ({
        timestamp,
        ticker,
        transportStatus,
        transportReason,
        isSubscribed,
        connectedAt,
        reconnectCount,
      }) => {
        const liquidity = book.getSnapshot(timestamp);
        const flow = trades.getSnapshot(timestamp, liquidity);
        const tradeQuality = trades.getQuality(timestamp);

        const reason =
          transportStatus !== 'connected'
            ? transportReason
            : !isSubscribed
              ? 'Waiting for live channel subscriptions.'
              : !tradeQuality.available
                ? tradeQuality.reason
                : !ticker
                  ? 'Waiting for a fresh live price.'
                  : !liquidity.available
                    ? liquidity.reason
                    : !flow.available
                      ? 'Collecting three minutes of complete trade flow.'
                      : null;
        return {
          status:
            transportStatus === 'connected'
              ? reason === null
                ? 'live'
                : 'warming'
              : transportStatus,
          ticker,
          quality: {
            available: reason === null,
            reason,
            connectedAt,
            completeSince: tradeQuality.completeSince,
            heartbeatAt: tradeQuality.heartbeatAt,
            confirmedThrough: tradeQuality.confirmedThrough,
            lastTradeId: tradeQuality.lastTradeId,
            flowReadySeconds: tradeQuality.flowReadySeconds,
            reconnectCount,
          },
          flow,
          liquidity,
        };
      },
    },
  });
};
