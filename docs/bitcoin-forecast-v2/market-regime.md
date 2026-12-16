# Market regime and evidence weighting

The [regime engine](../../src/features/Forecasting/features/MarketRegime/utils/marketRegime.utils.js) describes the latest completed Coinbase BTC-USD minute. Its confidence measures how well observations fit a regime. It has no settlement probability and cannot propose an UP or DOWN call. The [opening selector](../../src/features/Forecasting/features/RoundForecast/utils/regimeOpening.utils.js) uses its weights only on projections that pass the existing opening checks.

## Reading the dashboard

Open **Indicators & changes** in **Market regime** for the measurements, interpretation and latest confirmed changes. A delayed reading is labeled with its last close time for up to one missing minute. Older readings clear. **Overlay settings** controls the blue transition markers and optional Supertrend line. Focused mode limits the markers. Detailed mode exposes earlier transitions. Reviewing a recorded round hides both live overlays.

The chart reconstructs changes from the available price history. Each point keeps its bar end and the latest required availability time. A historical marker on this live view does not establish when a recorder first saw that change.

## Inputs and warm-up

The server uses the existing recent candles and up to 12 completed hours of history, retaining at most 780 minutes including the current hour. Only complete, contiguous, unambiguous minutes available by the cutoff qualify. A missing minute, malformed price or conflicting duplicate breaks continuity. The default classifier starts after 31 bars. Missing longer measurements remain unavailable and cannot delay issuance.

[Indicator settings](../../src/features/Forecasting/features/MarketRegime/utils/regimeIndicators.config.js) and [classification thresholds and weights](../../src/features/Forecasting/features/MarketRegime/utils/marketRegime.config.js) are research assumptions. The evaluator passes overrides without editing live settings.

| Evidence    | What is measured                                                                                                                                                                                                            | How it matters                                                                                                                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direction   | Positive and negative directional movement over 14 minutes and [Supertrend](https://www.tradingview.com/support/solutions/43000634738-supertrend/) with a 300-minute ATR and multiplier 2                                   | Short price movement must agree with directional movement. The broader line starts after 601 consecutive candles, including 300 updates after the first ATR. Sustained agreement can slightly favor continuation. |
| Strength    | Wilder ADX over 14 minutes and [Kaufman efficiency](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/kaufmans-adaptive-moving-average-kama) over 8 and 30 minutes | Efficiency divides absolute net movement by total movement. Falling ADX and fading efficiency can release a prior trend. ADX has no sign.                                                                         |
| Structure   | [CHOP](https://www.tradingview.com/support/solutions/43000501980-choppiness-index-chop/) over 14 minutes, efficiency, reversals and level tests                                                                             | The first half of a 30-minute window defines two edges. A range needs later, separate tests and a return inside at both edges. Frequent reversals without respected edges favor a choppy reading.                 |
| Volatility  | 14-minute ATR divided by close and 20-minute Bollinger width divided by its midline                                                                                                                                         | Each ranks against the preceding 180 readings, excluding itself and giving ties half weight. ATR ranks start at 195 bars and width ranks at 200. Expansion needs directional evidence to support a breakout.      |
| Persistence | [Lagged relationships](https://www.itl.nist.gov/div898/handbook/eda/section3/eda35c.htm) between log returns, using lags 1, 2, 5 and 15 in windows of 60 and 180 returns                                                    | Require at least 45 pairs, sufficient moving prices, magnitude of at least 0.15 and a significant common lag above one in both windows. Conflicting significant signs cancel the adjustment.                      |

The [return screen](../../src/features/Forecasting/features/MarketRegime/utils/returnAutocorrelation.utils.js) uses approximate Newey–West standard errors with a white-noise floor and a two-sided Bonferroni correction across the eight comparisons at one cutoff. It does not correct for continuous repeated inspection. Overlapping windows serve as a stability check. A one-minute effect alone can reflect trading noise.

## Regime changes and crisis evidence

A single bounded average combines scaled efficiency, inverse choppiness and ADX. The efficiency component enters once, even though it describes both strength and structure. A trend normally enters at 0.64 and can persist down to 0.48 while price and directional movement agree. A separate noise measure includes reversal frequency. Three matching minutes normally confirm a new regime and two confirm an exit to transitional. Confidence falls during a pending change. A directional breakout with extreme, sudden volatility expansion can accelerate entry.

Volatility is independent of direction. Initial ATR rank boundaries are 15%, 80% and 96% for normal, elevated and extreme. Exit thresholds are six percentile points lower. A change normally needs two readings. A sudden expansion to extreme can take effect immediately.

A crisis requires extreme volatility and at least two agreeing pressure measurements with a directional majority. The local recorder reuses the Coinbase aggressive-trade and depth feed and the public Bybit BTCUSDT feed for futures imbalance and reported liquidations. A stale, disconnected or incomplete source cannot confirm a crisis. Bybit contributes pressure only. Its prices never replace BTC-USD. A crisis label describes corroborated market stress without attributing a cause. A heartbeat can return fresh pressure separately from any saved assessment. With unavailable streams, extreme volatility can remain unconfirmed.

## Opening and monitoring

The [pre-open deadline and supporting-pattern requirement](ARCHITECTURE.md#immutable-round-openings) still apply. A trained chart normally leads, otherwise the primary price path leads. Each eligible projection receives one family weight. Trend conditions favor aligned continuation and momentum. Ranges favor repeated rejection and reversion. In chop, a competing projection needs confirmation to displace the original choice. A crisis discounts chart patterns and favors eligible projections aligned with observed pressure. Small projected moves are discounted relative to recent ATR. A challenger must exceed the original score by more than 0.08. A single eligible projection retains its side. No Kalshi odds enter these scores.

The existing decision and technical records remain immutable. The technical record stores the regime, readings, weights, eligible projections and unweighted choice when available. The separate optional research comparison keeps the exact minute receipts for replay after the call commits. A missing comparison cannot undo the live call.

Monitoring rechecks the current regime and records changes immediately. A volatility-scaled buffer applies to structural breaches. Less reliable patterns need sustained evidence for structural failure. The remaining ATR scale and distance to the target describe the size of a possible recovery. Neither modifies the [existing Coinbase recovery distribution](exceptional-recovery.md) or issues a sale warning. HOLD remains the default. The original conservative loss bound, sample requirement and freshness gates still control early-sale guidance.

The active recovery estimate is a Coinbase closing-price proxy. The verified contract uses the final minute of BRTI for official settlement. The monitor tracks scheduled averaging slots and acknowledges that it lacks the elapsed BRTI average. It does not fill those slots with Coinbase prices. Official results alone resolve the settlement comparison.

## Historical evaluation on December 16, 2026

Run the local read-only evaluator with Node 24 and pnpm. The first command checks saved evidence. The second also checks the hourly cache and emits a separate retrospective reconstruction.

```powershell
pnpm --silent research:evaluate-regimes --database data/bitcoin-research.db
pnpm --silent research:evaluate-regimes --database data/bitcoin-research.db --cache data/coinbase-recovery-cache.db --reconstruct
```

The archive covered 764 verified Coinbase calls from December 2 through December 16 and 37,152 cached minutes. The journal's 85-cent trade target is excluded. **Zero calls had a complete history available at the decision cutoff**. Nine lacked the anchor minute and 755 lacked timely history. Saved regime receipts begin with this implementation.

Reconstruction used only candles ending by the recorded anchor, treating them as available at close. It excluded 9 missing anchors, 12 changed closes and 59 incomplete warm-ups. The 684 remaining cases included 101 unversioned calls, 582 opening-path v1 calls and one pattern-gated v2 call. Historical corrections to earlier bars are possible. The streaming replay can initialize earlier than the live history limit. Older unused chart projections can require a straight segment from anchor to endpoint. This exercise cannot establish live performance.

### Walk-forward comparison

Each version trains separately on at least 96 earlier outcomes already available at the test cutoff. The evaluator selects the highest training accuracy, preferring the recorded model on ties, then scores the next block of up to 96 cases. The largest version, v1, supplied 485 held-out calls. The selected rules got **252/485 (52.0%)** correct versus **253/485 (52.2%)** recorded. Two calls improved and three worsened. Only four unversioned calls and no v2 calls qualified for held-out evaluation. The data do not establish a better configuration.

| Default classification of held-out v1 calls | Recorded correct | Selected correct |
| ------------------------------------------- | ---------------: | ---------------: |
| Bullish trend                               |            16/39 |            16/39 |
| Bearish trend                               |            24/43 |            23/43 |
| Range                                       |             6/20 |             6/20 |
| Choppy                                      |          162/296 |          163/296 |
| Transitional                                |            45/87 |            44/87 |

The [fixed alternatives](../../src/features/ForecastResearch/features/DirectionalLearning/utils/marketRegimeTrials.config.js) scored 251 correct with default settings, 251 with shorter windows, 249 with longer windows, 250 with stricter thresholds, 252 with quicker transitions, 249 with slower transitions, 251 with lighter weights and 250 with stronger weights. These results do not automatically update the recorder.

Removing efficiency, CHOP or ADX individually reduced the default score from 251 to 249. Removing ATR ranking and scale corrected one call and spoiled one. Removing bandwidth, Supertrend or autocorrelation individually changed no held-out sides. Auxiliary ATR calculations inside other indicators remain intact during ATR ablation. Across the 582 v1 observations, slow efficiency correlated 0.63 with ADX, fast efficiency correlated −0.41 with CHOP and ATR percentile correlated 0.44 with bandwidth. No reconstructed crisis qualified. No independent gain from each indicator or crisis weighting has been established.

### Recorded warnings and probabilities

Warnings apply to the original calls. Of 442 rounds with any warning, 138 still won. One fully monitored loss had no warning and 63 other losses lacked enough observations to classify a miss. Of 281 confirmed reversal warnings, 22 still won. There were 22 covered misses and 87 losses with insufficient coverage. Of 178 rounds with an early-sale warning, all 178 later lost at official settlement and 50 first warned in the last minute. This measures warning direction only. A fill, available sale price or profit cannot be inferred.

Openings recorded no settlement probability, so their Brier score and calibration are unavailable. On 612 rounds the first valid Coinbase loss estimate from minutes seven to eight scored **0.1698 Brier** against official settlement loss. The five equal-width probability bins had the following mean estimates and observed frequencies.

| Probability band | Rounds | Mean estimate | Observed loss |
| ---------------- | -----: | ------------: | ------------: |
| 0–20%            |    130 |          9.5% |         10.0% |
| 20–40%           |    121 |         28.8% |         30.6% |
| 40–60%           |    113 |         50.6% |         44.2% |
| 60–80%           |    121 |         69.7% |         63.6% |
| 80–100%          |    127 |         88.3% |         89.0% |
