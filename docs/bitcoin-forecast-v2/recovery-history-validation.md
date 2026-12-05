# Coinbase history verification

## Public market data

The price chart, chart-pattern forecasts and round recorder now read the same public Coinbase minute history. In a December 5 check against Coinbase using an empty isolated SQLite cache, three public requests returned all 720 completed candles for the preceding 12 UTC hours in 242 ms. A second server process read the same 720 candles in 7 ms with zero network requests. A separate public trade request supplied enough consecutive trades for genuine five-second candles in 404 ms. Both the 15- and 30-second forecasts returned an uncertain outlook on that sample. These timings measure the data services on one visit. [Chart history reader](../../src/services/coinbase/coinbaseStructureHistory.service.js) · [Short-horizon trade reader](../../src/services/coinbase/coinbaseTradeForecast.service.js)

A separate December 2026 capture covered 44,640 consecutive BTC-USD minute candles from November 4 at 06:00 UTC through December 5 at 05:59 UTC. The older 30,240-row file had SHA-256 `e1927fac8f6bafdbf784ac8e5978fcae303ddfcbac2dbf52e01debff0069b598`. The later 14,400-row file had SHA-256 `3c1955d9de795f3fca5dbdf4064932910e2981665b3843db296db6165c45dc65`. The original capture included the request receipt clocks. The candles downloaded in December were available to the application from that receipt onward.

## Current checks

The Coinbase history loader checks candle intervals and receipt times, and can restore previously received candles. The close-risk calculation uses a fresh native trade and at least 20 completed comparable windows. A gap, stale trade or small sample can leave the estimate unavailable. [History loader tests](../../src/features/MarketData/features/MarketFeeds/__tests__/StructureHistory/LoadCoinbaseRecoveryHistory.test.js) · [Close-risk calculation](exceptional-recovery.md)
