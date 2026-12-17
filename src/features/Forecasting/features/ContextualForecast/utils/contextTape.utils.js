// Only a continuous, heartbeat-confirmed execution tape can supply subminute OHLCV.
// A candle is [start, end). A silent interval has no imputed close.
export const readContextTape = (tape, cutoff) => {
  if (!tape || tape.availableAt > cutoff || cutoff - tape.availableAt > 5000) return null;
  const { trades, completeSince, confirmedThrough, availableAt } = tape;
  if (![completeSince, confirmedThrough, availableAt].every(Number.isSafeInteger)) return null;
  const through = Math.min(confirmedThrough, availableAt);
  const eligible = trades.filter(
    (t) =>
      t.time >= completeSince &&
      t.time < through &&
      t.receivedAt <= availableAt &&
      t.price > 0 &&
      Number.isFinite(t.price) &&
      t.size > 0 &&
      Number.isFinite(t.size),
  );
  const frames = {};
  for (const seconds of [5, 15, 30]) {
    const width = seconds * 1000;
    const buckets = new Map();
    for (const trade of eligible) {
      const startAt = Math.floor(trade.time / width) * width;
      const endAt = startAt + width;
      if (startAt < completeSince || endAt > through) continue;
      const bar = buckets.get(startAt) ?? {
        startAt,
        endAt,
        availableAt,
        open: trade.price,
        high: trade.price,
        low: trade.price,
        volume: 0,
      };
      bar.high = Math.max(bar.high, trade.price);
      bar.low = Math.min(bar.low, trade.price);
      bar.close = trade.price;
      bar.volume += trade.size;
      buckets.set(startAt, bar);
    }
    const bars = [];
    for (
      let start = Math.floor(through / width) * width - width;
      buckets.has(start);
      start -= width
    )
      bars.push(buckets.get(start));
    frames[seconds] = bars.reverse();
  }
  const latest = eligible.findLast((t) => t.time <= t.receivedAt);
  const trade = latest
    ? {
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        time: latest.time,
        receivedAt: latest.receivedAt,
        availableAt,
        price: latest.price,
      }
    : null;
  return { frames, availableAt, confirmedThrough: through, completeSince, trade };
};
