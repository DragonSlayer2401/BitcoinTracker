export const selectDashboardPrice = (coinbase) => ({
  ...coinbase,
  sourceId: 'coinbase-btc-usd',
  sourceLabel: 'Coinbase BTC/USD spot',
  readingLabel: coinbase.observationKind === 'candle' ? 'Minute close' : 'Last trade',
  transport: coinbase.current
    ? {
        ticker: 'Streaming ticker',
        trade: 'Streaming trades',
        'trade-history': 'Recent trades',
        rest: 'REST ticker',
        candle: 'Completed candle',
      }[coinbase.observationKind]
    : null,
});
