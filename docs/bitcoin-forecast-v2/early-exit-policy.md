# Early cash-out guidance

## Current dashboard

The dashboard can show **Consider an early sale** when the conservative lower bound on an unfavorable Coinbase close reaches 90% and the Kalshi market remains open. It checks the current trade and the remaining life of the market status. The opening call is scored against the result published by Kalshi. [Warning calculation](exceptional-recovery.md) · [Display thresholds](../../src/features/Forecasting/features/RoundForecast/utils/roundCallStatus.utils.js)

## Historical cash-out estimates

Earlier research priced a hypothetical one-contract sale. The original opening defined the held side. A verified book, sufficient bid depth, the market price grid and applicable fees were needed to estimate proceeds.

The displayed bids had to cover the entire contract. The policy takes the best available held-side bids in order, subtracts 1¢ in default slippage per contract and rounds each price down to a valid tick. It verifies the series fee and applicable event overrides, calculates quadratic direct-member taker fees per fill, and applies signed-revenue rounding and the order's rounding-rebate accumulator. The historical report expressed net sale proceeds in dollars. The quote expires at the earliest of 15 seconds after book receipt, fee expiry, 30 seconds after the fee check, market status expiry or trading close. A quote that expires before the recommendation is issued cannot trigger a sell. The estimate assumes the displayed liquidity is still available. [Order book](https://docs.kalshi.com/getting_started/orderbook_responses), [price and size precision](https://docs.kalshi.com/getting_started/fixed_point_migration), [fee schedule](https://kalshi.com/docs/kalshi-fee-schedule.pdf), [fee rounding](https://docs.kalshi.com/getting_started/fee_rounding).

The first eligible opening book observed during the first 60 seconds can establish a hypothetical one-contract entry. It prices the held-side ask, includes the same adverse slippage and taker fees, and retains the result across later checks. A late start, missing opening ask, unverified fee or insufficient opening depth leaves entry unknown. A trade print, chart price, later quote or opposite-side forecast supplies no substitute for an entry.

An archived quote can price a sale only at a time when the quote, fees and market status were known and still valid. An exit estimate with no entry price supports an estimate of sale proceeds only. [December 4 quoted exit](reversal-replay.md)

## Quantity and rule evidence

The live parser previously accepted explicit quantity and settlement-midpoint evidence as optional arguments. Fixtures supplied those arguments. Production supplied neither. Kalshi's April 17, 2026 changelog made fractional trading universal for active event markets. It later removed the redundant per-market flag. Counts use hundredths of a contract. The market parser now attaches that published rule to eligible active market captures. A contradictory flag or an unsupported historical date leaves size unverified. Prices come from the current market's `price_ranges`. [Kalshi API changelog](https://docs.kalshi.com/changelog), [fixed-point quantities and price grids](https://docs.kalshi.com/getting_started/fixed_point_migration).

The Kalshi market supplies the executable price grid. Each trade fee and cash credit has its own precision. The KXBTC15M contract terms specify rounding the official settlement average to the nearest cent and leave exact halfway rounding unspecified. [Contract terms](https://assets.kalshi.com/contract_terms/CRYPTO.pdf) · [Market metadata](https://docs.kalshi.com/api-reference/market/get-market) · [Direct-member fee rounding](https://docs.kalshi.com/getting_started/fee_rounding)
