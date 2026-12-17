// Called once per boundary on the heartbeat-confirmed Coinbase tape. Weight
// the *previous* execution for each interval, including the opening stub.
// Times are relative to the boundary to retain sub-millisecond precision.
export const measureCoinbaseTwap = (trades, lastIndex, endAt, completeSince, availableAt) => {
  const startAt = endAt - 60000;
  if (completeSince > startAt || endAt > availableAt) return null;
  let right = 0,
    weighted = 0;
  for (let index = lastIndex; index >= 0; index--) {
    const trade = trades[index];
    const offset = trade.time - endAt + (trade.subMillisecond ?? 0);
    if (
      trade.time < completeSince ||
      trade.receivedAt > availableAt ||
      !Number.isSafeInteger(trade.id) ||
      (index < lastIndex && trades[index + 1].id !== trade.id + 1) ||
      !(trade.price > 0 && Number.isFinite(trade.price)) ||
      !(offset <= right && right - offset <= 5000)
    )
      return null;
    weighted += trade.price * (right - Math.max(-60000, offset));
    if (offset <= -60000)
      return {
        startAt,
        endAt,
        completeSince,
        firstId: trade.id,
        lastId: trades[lastIndex].id,
        price: weighted / 60000,
      };
    right = offset;
  }
  return null;
};

// Price proxy for a completed round with a known official strike. The
// opening and closing averages must use the same weighting convention.
export const anchorCoinbaseTwap = (target, open, close) =>
  [target, open, close].every((price) => Number.isFinite(price) && price > 0)
    ? target + (close - open)
    : null;
