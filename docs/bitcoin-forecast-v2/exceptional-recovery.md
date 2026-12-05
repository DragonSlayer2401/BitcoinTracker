# How the dashboard judges recovery before settlement

The live dashboard compares Coinbase BTC-USD with the issued round's verified Kalshi target. The estimate projects the close of the last Coinbase one-minute candle in the round. Kalshi supplies the official result separately. [Current risk calculation](../../src/features/Forecasting/features/RoundForecast/utils/coinbaseCloseRisk.utils.js)

## Coinbase closing-price comparison

The current price is the latest eligible public BTC-USD trade from the ticker or trade history. Its event, receipt and availability times must precede or equal the assessment cutoff, and the trade must be at most 20 seconds old. Conflicting prices at the same timestamp are excluded. The monitor uses completed Coinbase minutes available by the cutoff and can request up to 28 days of history. [Trade validation](../../src/features/MarketData/utils/coinbaseTrade.utils.js) · [History indexing](../../src/features/Forecasting/features/RoundForecast/utils/coinbaseRecoveryComparison.utils.js)

Each historical window starts at the same point in a minute and spans the same time until the final candle closes. Its five preceding completed candles must have volatility between one half and twice the current five-minute volatility. The calculation uses the root mean square of the candles' log high-to-low ranges. Windows are complete and disjoint, including their five-minute lookbacks. At least 20 comparable windows are required.

For a cutoff partway through a minute, the historical entry trade price is unknown. The central estimate interpolates between the entry candle's open and close, then applies the historical return to the current Coinbase price. The warning calculation allows every entry price between the candle's low and high. Only losses that hold throughout that range count toward the conservative risk estimate. A Coinbase close at the target favors UP for this proxy. The displayed percentage describes sampled spot moves. Its calibration against Kalshi outcomes has not been established.

**Recovery unlikely on Coinbase** requires an active warning and zero comparable windows where the original side could have won, allowing for entry-price uncertainty. Sparse history or a stale trade leaves the estimate unavailable. [Dashboard warning thresholds](FEATURES.md#round-warnings)
