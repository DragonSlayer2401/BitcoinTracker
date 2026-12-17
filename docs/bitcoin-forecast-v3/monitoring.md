# Monitoring an opening call and measuring paper fills

The round recorder saves a separate assessment while the contract is open. An assessment cannot
replace the opening direction or its probability. When V2 abstains and V3 issues a shadow call,
the recorder can still study that call. If both issue, live recovery follows the original production
side. Its change since opening uses the V3 probability of that side, even when V3 picked the other side.

## Inputs and settlement

Run one normal recorder with `pnpm forecast:record` on Windows, or use the existing long-running
collector. The optional authenticated [Kalshi CF Benchmarks stream](https://docs.kalshi.com/websockets/cfbenchmarks-value)
requires an authorized subscription. Enable it only with permission to receive and store that data.
Set `KALSHI_BRTI_ENABLED=1` in the recorder environment alongside the existing server-side Kalshi
credentials. Without this setting the application makes no request to that feed.

The recorder verifies contract identity, terms, window endpoints, target and availability clocks.
Each quarter-hour window excludes the tick 60 seconds before the boundary and includes the tick at
the boundary. The feed reader accepts whole-second BRTI values only. A delayed, off-grid, conflicting
or missing observation can prevent a complete prefix. The display distinguishes elapsed time from
the number of samples received. It never fills an official slot from Coinbase.

For a complete prefix of `n` BRTI observations totaling `S`, the remaining average needed to reach
the unrounded target `K` equals `(60 × K − S) / (60 − n)`. The recorded lower boundary for a
nearest-cent close uses `K − 0.005` instead. A value exactly on the boundary depends on the
verified midpoint convention. With no documented convention an exact half-cent remains ambiguous.
An exchange review, a source outage or a missing local tick can prevent agreement with the
[official result](https://assets.kalshi.com/contract_terms/CRYPTO.pdf). Only a verified Kalshi outcome
supplies the label. The contract's target remains authoritative even if a captured average differs.

The first minute of each new round can supply the completed opening window, also the previous
closing window. An independent Coinbase proxy uses actual trades at the benchmark times and retains
their event and receipt times. An incomplete proxy average cannot supply a matched 60-sample window.

The Coinbase parser allows the exchange clock to lead local receipt by at most two seconds. For a
clock-leading trade, the proxy window also requires a later heartbeat proving continuity through
the slot, with the trade, heartbeat and exchange confirmation all available by the assessment.
The recorded `coinbaseClockLeadCount` flags accepted slots with this clock difference. Older
clock-leading observations without confirmation stay ineligible. This rule is confined to proxy
research. The opening price and official index keep their own stricter receipt checks.

## What the recovery probability means

The model estimates the chance that the original side wins at settlement. It uses recorded Coinbase
trades within the current round and a verified target. The five-minute high/low Parkinson volatility
estimate scales with the square root of time from the last actual price observation. This benchmark
normalizes distances. It supplies no expected directional movement.

For each minute of remaining time, and each ten seconds within the final minute, the first usable
observation is eligible for future fitting and scoring. For example, the 120-second group includes
observations with more than 60 and at most 120 seconds remaining. Each group counts a round once.
The recorder fits a separate nearest-neighbour estimate per group using up to 2,048 preceding
settled rounds. It excludes future labels, overlapping rounds, pending review updates and mismatched
tickers or targets. The eligible history stays fixed for that checkpoint within a recorder process.

Distances use empirical ranks for numeric features and mismatches for categorical features. They
include normalized target distance, seconds left, volatility, momentum, movement toward the target,
regime, invalidation, distances to levels, pressure, liquidity and spread. When an official prefix
exists, the required remaining move and the observed average enter the comparison. Only observations
with the same availability of that prefix qualify. Missing current features contribute no distance.
Missing historical values of observed features count as mismatches.

With `N` eligible rounds the model takes `max(100, ceil(N^(2/3)))` neighbours plus ties. The minimum
of 100 comes from a worst-case independent Bernoulli standard error of five percentage points.
It is a design choice. With fewer examples the model withholds the probability. The estimate is
`(wins + 0.5) / (neighbours + 1)`. A descriptive two-sided 95% Wilson interval controls the labels.

- **High loss probability** requires the upper win bound at or below 10%.
- **Likely reversal** requires the upper win bound below 50%.
- **Deteriorating** means the upper win bound fell below the preceding lower bound.
- **Supported** requires a lower win bound above 50%.
- **Uncertain** means neither direction has sufficient support.
- **Insufficient evidence** covers missing inputs and too few comparable observations.

These labels are research estimates. Neighbour selection and serial dependence can invalidate
independent-sample coverage. The model remains marked unvalidated. Seven-day prospective scores
measure Brier score, log loss, probability calibration and warning errors per checkpoint. A false
alert is a reversal or high-loss warning on an eventual winner. A miss is an eventual loss without
either warning among scored cases. The earlier Coinbase close and Wilson warning remain separate
benchmarks. Their sample count or absence of an alert cannot establish support for settlement.

## Executable simulation

The independent paper policy uses V3's as-issued probability. It never sends orders. It requires
the [series](https://external-api.kalshi.com/trade-api/v2/series/KXBTC15M) quadratic fee multiplier
of one, valid quantity and price grids, and a fresh [market quote](https://docs.kalshi.com/api-reference/market/get-market)
with prices and sizes. A displayed YES bid supplies the complementary NO ask quantity and vice versa.
Only the best level is used. Deeper liquidity, queue position and hidden orders remain unknown.

The policy compares both sides' settlement values with their displayed cost and direct-member taker
fees. It attempts at most one contract on the predicted side only when that side has positive estimated
value. It uses the first quote within 15 seconds of open. The simulated fill uses the first later quote
received at least 250 milliseconds after the signal, with at most 15 seconds of additional observation
delay. A snapshot over five seconds old at observation cannot qualify. Reported latency includes
the sampling delay. Price changes between signal and fill measure slippage.

The first subsequently observed bid at or above 85 cents triggers one exit attempt under the same
latency policy. That fill may occur below 85 cents. Sizes cap both fills. The unfilled entry amount
is cancelled and remaining purchased contracts go to official settlement. No observed exit signal
means the position is held. Missing evidence for a triggered fill leaves profit unknown. The
journal's separate 85-cent trade-history metric never supplies an executable bid.

The [fee schedule](https://kalshi.com/docs/kalshi-fee-schedule.pdf) and
[rounding rules](https://docs.kalshi.com/getting_started/fee_rounding) use
`0.07 × quantity × price × (1 − price)` for this taker policy. Each fee rounds up to a microdollar,
then the signed balance change rounds down to the direct-member grid of 0.0001 USD. The fee helper
tracks per-order overpayment and rebate limits. The settlement fee is zero. These assumptions exclude
broker-specific fees and cannot establish real execution or profitability.

`recovery_observations` stores frozen input features, available quotes, window evidence and the
estimate. `recovery_simulations` stores the first paper evaluation once the verified result is
available. Both tables are append-only in the recorder. Missing observations remain missing. Run
`pnpm test RecoveryResearch RoundMonitoring RecordRoundOpening` against the isolated fixtures.
