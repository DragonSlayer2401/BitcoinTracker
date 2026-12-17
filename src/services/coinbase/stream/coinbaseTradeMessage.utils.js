const DECIMAL = /^\d+(?:\.\d+)?$/;
export const maximumCoinbaseClockLeadMs = 2000;
export const getSubMillisecond = (timestamp) =>
  Number(
    `0.${
      String(timestamp)
        .match(/\.(\d+)Z$/)?.[1]
        .slice(3) || '0'
    }`,
  );

export const parseCoinbaseTradeMessage = (message, now) => {
  const time = Date.parse(message.time);
  const price =
    typeof message.price === 'string' && DECIMAL.test(message.price) ? Number(message.price) : NaN;
  const size =
    typeof message.size === 'string' && DECIMAL.test(message.size) ? Number(message.size) : NaN;
  if (
    !Number.isSafeInteger(message.trade_id) ||
    message.trade_id < 0 ||
    !Number.isFinite(time) ||
    time > now + maximumCoinbaseClockLeadMs ||
    now - time > 20_000 ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(size) ||
    size <= 0 ||
    !['buy', 'sell'].includes(message.side)
  ) {
    throw new Error('Invalid or delayed executed trade.');
  }
  // The match side is the resting maker. A sell maker was lifted by an aggressive buyer.
  return {
    id: message.trade_id,
    time,
    receivedAt: now,
    price,
    size,
    side: message.side === 'sell' ? 'buy' : 'sell',
    subMillisecond: getSubMillisecond(message.time),
  };
};
