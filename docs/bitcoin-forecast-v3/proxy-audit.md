# Coinbase settlement proxy audit

**Averaging explains most of the measured error.** On the same 564 verified Kalshi expirations, the saved late Coinbase price disagreed with the official result 24 times. The last Coinbase execution disagreed 31 times. Sampling Coinbase once a second for 60 seconds reduced that to four. That improvement concerns a **completed settlement window**. It supplies no estimate of improvement in a forecast issued before the round opened.

## Evidence and timing

The study reproduces the original issued-round cohort. Starts span 2026-12-05 13:15 through 2026-12-16 23:00 UTC. The last included expiry is 23:15 UTC and the official receipt cutoff is 23:16:35. Each latest eligible saved assessment was issued before expiry with a Coinbase anchor from the final 15 seconds. We checked market and round identity, source and version, target, receipt clocks, rule, published value, direction and pending journal refreshes. The reference is the verified Kalshi settlement value. Official direction is UP on equality.

This sample includes 561 opening-path V1 calls, two V2 calls and one unversioned call. It selects for monitoring availability. These are comparisons of market prices. They provide no matched prospective V2 versus V3 score.

[Kalshi's description](https://help.kalshi.com/en/articles/13823838-crypto-markets) and the [reviewed series and contract terms](README.md) specify averaging of the reference index. [CF Benchmarks](https://www.cfbenchmarks.com/blog/who-signs-the-price-the-cme-cf-real-time-indices-through-cfb-oracle) describes a composite of screened order books across multiple exchanges. A single venue's executions can differ even with perfect timing. Historical per-second BRTI observations were unavailable for this sample.

The [public Coinbase time query](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/public/get-public-market-trades) supplied only a paging cursor. We paged [Exchange trades](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-trades) backward across each boundary, requiring contiguous trade IDs and monotonic microsecond timestamps from before the minute through at least one later print. Later prices were excluded. All 638 distinct opening and closing tapes passed, including 815,846 executions in the 564 final minutes. Every saved anchor matched a historical print by millisecond and price. [One-minute candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) were fetched independently. The archive was retrieved after the rounds and cannot establish original receipt times or live feed availability.

## Price errors on all 564 paired rounds

Errors are in USD per BTC. Signed error is official minus proxy. Percentiles refer to absolute error with linear interpolation. Direction compares each unrounded proxy with the same published target. The official result already incorporates Kalshi's rounding.

| Proxy                               |      MAE | Median absolute |     RMSE | Mean signed |      p90 |      p95 |      p99 | Disagreements |
| ----------------------------------- | -------: | --------------: | -------: | ----------: | -------: | -------: | -------: | ------------: |
| Saved late trade                    |    14.52 |           10.40 |    20.56 |       +0.17 |    31.47 |    42.54 |    63.20 |    24 (4.26%) |
| Refreshed at saved observation time |    14.91 |           10.23 |    21.60 |       +0.23 |    31.90 |    43.34 |    67.93 |    22 (3.90%) |
| Last trade before expiry            |    17.68 |           13.06 |    24.12 |       −0.33 |    39.14 |    49.38 |    78.24 |    31 (5.50%) |
| Last one-minute candle close        |    17.66 |           13.03 |    24.12 |       −0.36 |    39.14 |    49.38 |    78.24 |    31 (5.50%) |
| Equal weight per execution          |     3.73 |            2.65 |     5.17 |       −0.17 |     8.27 |    10.36 |    19.32 |     5 (0.89%) |
| Mean of 60 one-second samples       |     2.78 |            2.27 |     3.58 |       −0.07 |     5.71 |     7.55 |    10.25 |     4 (0.71%) |
| Mean shifted one second earlier     |     2.66 |            2.22 |     3.45 |       −0.09 |     5.79 |     7.34 |     9.64 |     5 (0.89%) |
| Time-weighted average (TWAP)        |     2.71 |            2.24 |     3.50 |       −0.09 |     5.75 |     7.19 |     9.80 |     5 (0.89%) |
| Target plus change in sampled means |     2.75 |            2.16 |     3.60 |       −0.08 |     5.42 |     6.99 |     9.90 |     5 (0.89%) |
| Target plus change in TWAP          | **2.59** |        **2.05** | **3.36** |       −0.08 | **5.40** | **6.54** | **9.58** |     5 (0.89%) |

The last trade, execution mean and candle refer to the minute starting 60 seconds before expiry, excluding the expiry itself. The sampled mean uses the most recent trade at or before each whole second from expiry minus 59 seconds through expiry. The shifted diagnostic uses expiry minus 60 through expiry minus one. TWAP integrates the price in force over the full minute, including the price carried into its first fraction of a second. A missing bracket, ID gap, clock reversal or price held over five seconds can disqualify a window. The two target-based calculations use **published target + closing Coinbase average − opening Coinbase average**, applying the same method to both minutes.

## Where disagreements concentrate

Cells show MAE in dollars followed by the number of disagreements. Distance is absolute USD from the published target. The official distance is available only afterward. The separate saved-trade bands use information from the late observation.

| Group                        |   N | Saved trade | Final trade | Candle close | 60 samples |     TWAP | Target + TWAP change |
| ---------------------------- | --: | ----------: | ----------: | -----------: | ---------: | -------: | -------------------: |
| Low volatility               | 228 |   11.55 / 9 |  13.46 / 11 |   13.46 / 11 |   2.41 / 2 | 2.33 / 3 |             2.12 / 3 |
| Medium volatility            | 191 |   13.22 / 9 |  18.10 / 14 |   18.03 / 14 |   2.78 / 1 | 2.75 / 1 |             2.63 / 1 |
| High volatility              | 145 |   20.92 / 6 |   23.77 / 6 |    23.77 / 6 |   3.35 / 1 | 3.26 / 1 |             3.29 / 1 |
| Official under $10           |  36 |  11.05 / 12 |  15.19 / 12 |   15.19 / 12 |   2.64 / 3 | 2.53 / 4 |             2.35 / 5 |
| Official $10 to under $50    | 136 |  12.91 / 12 |  16.37 / 18 |   16.37 / 18 |   2.73 / 1 | 2.70 / 1 |             2.23 / 0 |
| Official $50 or more         | 392 |   15.40 / 0 |   18.36 / 1 |    18.33 / 1 |   2.80 / 0 | 2.74 / 0 |             2.74 / 0 |
| Saved trade under $10        |  35 |  10.52 / 13 |  14.28 / 15 |   14.28 / 15 |   2.26 / 0 | 2.24 / 1 |             2.14 / 2 |
| Saved trade $10 to under $50 | 124 |  12.54 / 10 |  16.73 / 14 |   16.73 / 14 |   2.86 / 4 | 2.78 / 4 |             2.35 / 3 |
| Saved trade $50 or more      | 405 |   15.48 / 1 |   18.26 / 2 |    18.23 / 2 |   2.80 / 0 | 2.73 / 0 |             2.70 / 0 |
| Sudden final-minute move     |  18 |   40.01 / 4 |   50.54 / 5 |    50.54 / 5 |   3.12 / 0 | 2.91 / 0 |             2.18 / 0 |
| Other moves                  | 546 |  13.68 / 20 |  16.60 / 26 |   16.57 / 26 |   2.77 / 4 | 2.71 / 5 |             2.60 / 5 |

Volatility is the root mean square of 30 adjacent one-minute log returns preceding the last minute. The first 376 rounds set the tercile cutoffs at 8.79 and 13.70 basis points per minute. A sudden move means the absolute final-minute log return reached twice that prior scale. The 18 events support only a descriptive comparison.

## Attribution and implementation

- **Averaging.** The aligned 60-sample mean cut MAE versus the saved price on all 11 represented UTC days. It corrected 21 of the 24 disagreements and introduced one. Compared with the actual final execution, it corrected 28 and introduced one. Equal execution weights leave more error because busy periods receive more weight.
- **Timing and freshness.** The median saved trade preceded expiry by 7.889 seconds and was 1.001 seconds old at observation. Only one of the 24 disagreements involved an observation older than five seconds. Refreshing from the archive at the recorded observation time corrected three and introduced one, with slightly higher MAE. Waiting until the final trade corrected five and introduced twelve. Shifting all 60 samples earlier reduced average absolute error by $0.11 and added a disagreement. These checks point to averaging as the larger effect.
- **Coverage.** The final trade was always less than one second old. The independent candles differed from the trade range in two minutes and from the closing price in one. At 2026-12-07 20:00 UTC the archive's last execution was $47,640.94 and a repeat candle query still returned $47,658.59. Excluding both disputed ranges left 562 rounds, the same disagreement counts and $2.59 anchored TWAP MAE. The archive supports all 564 comparisons but cannot rule out gaps in the original recorder.
- **Basis.** Carrying the opening difference into the TWAP estimate reduced MAE by $0.12 versus raw TWAP. It improved daily MAE on only five of 11 days. A signed average close to zero can hide varying venue differences. Without synchronous BRTI ticks, the residual cannot be uniquely attributed to venue, index construction, latency or rounding.
- **Chronological check.** The first 376 rounds had sampled, raw TWAP and target-anchored TWAP MAE of $2.97, $2.90 and $2.82. On the last 188, from 2026-12-12 04:15 UTC, these were $2.40, $2.35 and $2.13. All three disagreed once on those 188. The comparison spans four later UTC dates with serially related observations. Method selection is exploratory and requires prospective follow-up.

The recorder now integrates a [heartbeat-confirmed trade window](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/coinbaseTwap.utils.js). A complete reference window can store `coinbaseTwap` alongside the existing sampled mean. The [paired basis report](../../src/features/Forecasting/features/ProbabilisticForecast/utils/basis.utils.js) measures the price estimate anchored to the published target under `anchoredTwap` only when both completed TWAPs and the official outcome are available. The sampled mean remains the directional comparator because it had the fewest disagreements. Archived samples without TWAP stay unchanged. These additions never fill official BRTI gaps, change forecasts, supply pre-opening features or qualify for promotion.

An independent forward integration of all 564 closing tapes agreed with the live backward integration routine to within $0.000000001. In a separate spot check outside that cohort, all 180 saved live Coinbase samples at the 2026-12-17 00:00, 00:15 and 00:30 UTC boundaries matched the corresponding public executions by price and millisecond. Those receipts predated the new TWAP field. A controlled test also exercises stream ingestion, heartbeat delay, incomplete samples, legacy receipts and post-settlement cutoff checks. Actual prospective coverage of the new field still depends on uninterrupted capture across both windows.

## Reproduce

Use Node 24 with built-in SQLite and the [audit command](../../scripts/research/audit-settlement-proxy.mjs) from the repository root.

```powershell
pnpm --config.verify-deps-before-run=false exec tsx --tsconfig jsconfig.json scripts/research/audit-settlement-proxy.mjs --fetch
```

The command opens `data/bitcoin-research.db` read-only and closes it before fetching. Public requests are opt-in, rate-limited and cached under the system temporary directory in `BitcoinTracker-V3-Verification/public-proxy-v1`. Omit `--fetch` for a local rerun. Use `--database` or `--cache` for alternate paths. The JSON includes the full metrics per subgroup, matched denominators, lead and staleness bands, model-version strata and paired reversals. Check `validTapes`, `requestedWindows` and `matched` before comparing results. Future journal corrections or unavailable archives may change coverage. The command writes no journal, training data or production forecasts.
