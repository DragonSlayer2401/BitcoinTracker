export const eventStart = Date.UTC(2026, 10, 6, 12);
export const eventEnd = eventStart + 900_000;

export const createSpotCandles = (now, price = 50_000) =>
  Array.from({ length: 120 }, (_, index) => {
    const open = price * Math.exp(Math.sin((index - 120) / 5) * 0.0005);
    const close = price * Math.exp(Math.sin((index - 119) / 5) * 0.0005);
    return {
      time: Math.floor(now / 60_000) * 60_000 - (120 - index) * 60_000,
      open,
      close,
      high: Math.max(open, close) * 1.0002,
      low: Math.min(open, close) * 0.9998,
      volume: 5 + (index % 7),
    };
  });
