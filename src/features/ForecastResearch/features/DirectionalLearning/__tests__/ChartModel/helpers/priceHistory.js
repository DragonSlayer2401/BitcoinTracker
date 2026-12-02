import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';

const minute = 60_000;
export const day = 24 * 60 * minute;
export const start = Date.UTC(2024, 0, 1, 12);
export const horizonSeconds = 60;
export const sourceId = 'coinbase-btc-usd';
export const provenance = 'synthetic-fixture';

// Each independent price path has a rising or falling chart. Its next candle
// closes above, below or at the last known price, with an explicit later receipt.
export const chartAtCutoff = (
  decisionAt,
  { terminalMove = 0, barCount = 30, trend = 1, issueDelayMs = 0 } = {},
) => {
  const base = decisionAt - barCount * minute;
  const rows = Array.from({ length: barCount + 1 }, (_, index) => {
    const startAt = base + index * minute;
    const endAt = startAt + minute;
    const open = 200 + trend * index;
    const close = open + (index === barCount ? terminalMove : trend);
    return {
      kind: 'candle',
      sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: 'fixture-' + decisionAt,
      provenance,
      id: String(startAt),
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt + (index === barCount ? 500 : 0),
      open,
      high: Math.max(open, close) + 0.25,
      low: Math.min(open, close) - 0.25,
      close,
      volume: 5,
    };
  });
  const replay = createMarketReplay({ observations: rows, provenance });
  return {
    input: { sourceId, snapshot: replay.asOf(decisionAt + issueDelayMs) },
    terminal: rows.at(-1),
  };
};
