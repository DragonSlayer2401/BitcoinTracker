# Next-round direction evaluation

[Market regime weighting](market-regime.md#opening-and-monitoring) ranks eligible projections using Coinbase price behavior and, during corroborated stress, fresh spot and futures pressure. The original priority choice is retained for comparison.

The live recorder can issue one immutable UP or DOWN prediction in the minute before each Kalshi round opens when [chart patterns support the projected side](ARCHITECTURE.md#immutable-round-openings). New predictions and their comparisons use Coinbase BTC-USD candles and trades. Kalshi supplies the contract target and verified outcome. The recorder saves research comparisons for the longer-lookback rule, the midpoint and flat-chart guards, and the observed-support correction. The dashboard and position guidance use the live call. The recorder evaluates corrections in the background. [Observed support trial](#observed-support-for-projected-up-calls)

The registered experiments in this document use the journal rule that was in effect at registration. That rule credits a side that traded at 85¢ or higher during the round or won at settlement. The dashboard’s current **85¢ hit rate** requires an observed trade at or above the threshold. [Forecast journal scoring](ARCHITECTURE.md#forecast-journal)

## Candidate rule

The longer-lookback study retains its registered price-based fallbacks as research controls. Only a qualifying chart projection can supply a new live prediction.

At the first usable cutoff in the pre-open minute, find the last closed UTC 15-minute candle. The candle ending at the upcoming open is still forming. The seven candles required for the trend span 105 minutes before that last close. Issuing at exactly one minute before the open requires 119 minutes of retained input. A later retry needs up to 120 minutes when rounded up to whole minutes. This calculation is independent of the visible chart range.

Both research rules use the same extended inputs and cutoff. The 15-minute **outlook** is the chart forecast for the next 900 seconds. The **longer trend** is the regime of the latest contiguous run of completed 900-second candles from the selected feed. It is uncertain when fewer than seven qualify. Each candle and its source receipt must be available by the price cutoff. The **short-term direction** compares the primary path's projected price at the upcoming open with its endpoint.

1. A bullish 15-minute outlook selects UP. A bearish outlook selects DOWN.
2. A neutral or uncertain outlook can use the short-term path when its direction agrees with the longer trend.
3. Otherwise use the existing observed-price comparison, candle-body fallback and cold-start rules. A single price or flat prices retain the existing UP tie.

The zone dominance threshold is fixed at 18 points. The research record stores the input cutoff, feed, lookback, candle count and availability, outlook, longer trend, short-term direction, fallback, selected rule and side. It also stores the incumbent rule’s decision on the extended inputs. The live incumbent uses its original one-hour inputs and can therefore differ from this paired incumbent.

The winning recorder commits the live call first. It saves the comparison in a separate pre-open transaction keyed by round and linked to the original technical record’s SHA-256. A restart or competing recorder cannot replace the pair or reconstruct one after the open. A missing comparison counts against coverage.

## Diagnostic results

The audit contains 56 original calls from December 2 at 07:45 UTC through December 4 at 16:45 UTC, 2026. These calls informed the change. All 56 used one hour of prices, with only three complete 15-minute candles at issue. The archive holds summarized forecast evidence for each call and lacks the earlier receipt-dated candles for a full replay. **Full candidate coverage is 0/56.** Its changed, corrected and spoiled counts are unknown.

| Rule on the 56 original rounds | Official direction correct | Journal 85¢ rule correct / scored | Journal pending |
| ------------------------------ | -------------------------: | --------------------------------: | --------------: |
| Recorded incumbent             |                      32/56 |                             36/56 |               0 |
| Always UP                      |                      21/56 |                             24/40 |              16 |
| Always DOWN                    |                      35/56 |                             39/45 |              11 |

Only 2 of the 11 UP calls selected by the primary price path settled UP. Under the original rule, an opposite settlement needed complete trade evidence to count as a loss. The recorder could stop checking prices once the original prediction succeeded. On the 29 rounds with known journal scores for both sides, the incumbent scored 9/29, always-UP 13/29 and always-DOWN 23/29.

### Direction rule on the original one-hour inputs

For 41 of the 56 calls, the archived 15-minute outlook or the recorded observed-price fallback determines what the new priority rule would have selected on the original inputs. The other 15 lack the unused fallback needed to decide. On these 41 rounds **four calls changed (9.8%)**.

| Target and paired rounds                | Incumbent | New priority rule | Misses corrected | Correct calls spoiled |
| --------------------------------------- | --------: | ----------------: | ---------------: | --------------------: |
| Official settlement, 41                 |     26/41 |             28/41 |                3 |                     1 |
| Journal 85¢ rule, 40 with both verdicts |     27/40 |             30/40 |                3 |                     0 |

Always-UP matched 16/41 official settlements and always-DOWN matched 25/41. One journal comparison was unresolved. On the 18 rounds where both sides' journal scores were known, the incumbent scored 5/18, the new priority rule 8/18, always-UP 7/18 and always-DOWN 14/18. The retained-history change could produce different outlooks and paths on any of these rounds.

## Fresh-round evaluation

The prospective window contains 96 consecutive scheduled opens from **December 5, 2026 at 00:00 UTC through December 6 at 00:00 UTC, end exclusive**. Include missing calls, missing comparisons, cold starts and unresolved outcomes in coverage. Score each target on common rounds and inspect the subset with seven usable candles. This window was selected before its first open. A deployment decision requires a separate review of fresh paired results.

Run either command against a local archive. Both open SQLite read-only. Add `--details` for the round-level decisions.

```sh
pnpm research:evaluate-next-round diagnostic --database data/bitcoin-research.db
pnpm research:evaluate-next-round forward --database data/bitcoin-research.db
```

Fresh comparison capture begins when the standalone recorder, Next server or continuous collector runs the updated code. A recorder process that already loaded the old code needs a normal restart to pick it up. The forward report keeps any missed opportunities in the denominator.

## Midpoint and flat-chart guards

The midpoint and flat-chart experiment registers three research decisions alongside each incumbent opening call. One requires evidence for a return to the range midpoint, one screens flat chart forecasts, and one applies both changes. All four use the winning recorder's original price history, selected feed inputs, one-hour chart and pre-open cutoff. The official opening strike and exchange result enter only when scoring the round. Each research comparison is immutable, linked to the live technical record's SHA-256, and saved before the open. The existing longer-lookback experiment has its own record.

The rules below were fixed on December 4, before scoring these variants.

- **Return to the midpoint.** For a primary `range_reversion` or `return_to_range` scenario, inspect the two latest consecutive, completed UTC one-minute candles on the chart feed. Both closes and the current price must be on the same side of the recorded range midpoint. The last close must be strictly closer than the preceding one, and the current price may be equally close or closer. Use the existing candle freshness allowance of less than five seconds at a new minute. A gap, stale candle, flat move, move away or crossing invalidates the scenario. Continue through the ordinary chart and observed-price rules.
- **Flat 15-minute forecast.** At the chart's usual place in the decision order, measure the absolute log change from the current price to its 900-second endpoint. An exactly unchanged endpoint is always neutral. A nonzero change at or below **0.25 times the 15-minute volatility scale** is also neutral. The scale is the chart's recorded `uncertainty.horizonLogScale`. A trained chart missing that field can use the price-path scale `log1p(scale / currentPrice) × sqrt(900 / frameIntervalSeconds)`. A chart with no usable scale has insufficient evidence to supply direction. The quarter-scale cutoff is a research choice, fixed before evaluation. A rejected chart goes directly to observed prices, the candle body or the usual UP tie. A primary path already selected earlier in the decision order retains precedence.

The observed fallback compares the first and last prices in its 15-minute window. When they are equal, it looks for the last different price, then a completed candle whose close differs from its open. A tie on the preferred feed can still use directional evidence from the eligible alternate feed. Each comparison uses prices from a single feed.

Evaluate all three variants against the actual incumbent on identical rounds. Report coverage for missing calls, missing comparisons and unresolved labels. Count changed sides independently of score. For the two scorecards, compare all four sides only where every required verdict is known. An official win is a match to the verified exchange settlement. The registered 85¢ rule also credits a side that traded at 85¢ or higher and needs complete trade coverage to call an opposite settlement a loss.

New guard comparisons enroll both sides for trade collection, including rounds where every rule agrees. The recorder keeps checking until it has all 15 completed Kalshi trade candles or both sides have traded at 85¢. The ordinary journal shows the original prediction. The evaluator reads the archive without modifying it.

The original 56 calls are the diagnostic cohort above. The first prospective check covers **December 4 at 18:00 UTC through December 5 at 00:00 UTC** (24 scheduled opens, end exclusive). Its interim counts verify collection and cannot trigger activation. The main fresh evaluation uses the 96 scheduled opens on **December 5 UTC**. Missing pre-open evidence stays missing. The [completed fresh comparison](#fresh-guard-results-for-december-6-2026) supports keeping the incumbent live.

### What the original 56 show

| Recorded signal used for the live call            | Calls | Official correct | Journal 85¢ correct |
| ------------------------------------------------- | ----: | ---------------: | ------------------: |
| Return toward the range midpoint                  |     5 |                1 |                   1 |
| Chart endpoint exactly equal to the current price |     5 |                2 |                   3 |
| Other chart moves within the fixed cutoff         |     4 |                3 |                   3 |

For all five exact-flat calls, the difference from the estimated opening price was $1.71–$15.88. The opposite journal and official verdict for one of these calls came from an 85¢ trade. The four nonzero near-flat cases include three correct calls. Suppressing those forecasts could cost correct calls, depending on what the fallback selects.

| Research variant | Determinable / 56 | Common rounds | Sides changed | Official misses corrected / correct lost | Journal misses corrected / correct lost |
| ---------------- | ----------------: | ------------: | ------------: | ---------------------------------------: | --------------------------------------: |
| Midpoint only    |                51 |            42 |             0 |                                    0 / 0 |                                   0 / 0 |
| Flat chart only  |                47 |            42 |             0 |                                    0 / 0 |                                   0 / 0 |
| Both guards      |                42 |            42 |             0 |                                    0 / 0 |                                   0 / 0 |

The 42 common rounds scored 26/42 on official settlement and 29/42 under the journal rule. The remaining 14 are precisely where the guards could matter. The archive omits the relevant closed-minute pair for the five midpoint cases and the unused observed fallback for nine chart cases. The full-cohort changes, corrections and losses are unknown. In the four additional calls from December 4 at 17:00–17:45 UTC, three could be compared and all three were unchanged. Those calls predate registration.

Run the read-only reports with the following commands. Add `--details` for per-round receipts, guard decisions and missing-evidence reasons.

```sh
pnpm research:evaluate-next-round diagnostic --weak-evidence --database data/bitcoin-research.db
pnpm research:evaluate-next-round forward --weak-evidence --database data/bitcoin-research.db --start 2026-12-04T18:00:00Z --end 2026-12-05T00:00:00Z
pnpm research:evaluate-next-round forward --weak-evidence --database data/bitcoin-research.db
```

### First prospective capture

The December 4 18:00 UTC round has a live prediction and no pre-open guard comparison. The development server that held the timer was still running the previous recorder. Its missing comparison counts against coverage in the 24-round window.

After that server adopted the updated recorder, the 18:15 UTC round issued DOWN at **18:14:00.047 UTC**. The recorder saved all three research decisions with an issue time of **18:14:00.092 UTC**, linked to the same original technical record. Each retained the downward trend path. At the pre-open check there was one paired round, zero side changes and no resolved verdict under either scoring method.

### Fresh guard results for December 6, 2026

The two read-only reports ran at 00:30 UTC. All 89 saved pre-open comparisons matched the original live forecast, including its hash, side, selected rule, price anchor and underlying decision evidence. Each used Coinbase BTC-USD prices. The registered journal rule credits either a trade at 85¢ or higher on the selected side or a win at official settlement.

| UTC window         | Scheduled opens | Live calls issued | Without live call | Issued without comparison | Paired and scored on both targets |
| ------------------ | --------------: | ----------------: | ----------------: | ------------------------: | --------------------------------: |
| Dec 4, 18:00–24:00 |              24 |                12 |                12 |                         1 |                                11 |
| Dec 5, full day    |              96 |                78 |                18 |                         0 |                                78 |

Every paired round had a known official and journal verdict for all four calls. In the early window, each variant changed **0** calls, corrected **0** misses and lost **0** correct calls on either target. The incumbent and all three variants scored **6/11** on each. The unpaired live call was the December 4 18:00 UTC opening.

The main comparison below uses the same 78 rounds in every row. “Corrected” counts incumbent misses that became wins. “Lost” counts incumbent wins that became misses.

| Rule on Dec 5  | Calls changed | Official correct | Official corrected / lost | Journal correct | Journal corrected / lost |
| -------------- | ------------: | ---------------: | ------------------------: | --------------: | -----------------------: |
| Live incumbent |             — |            37/78 |                         — |           43/78 |                        — |
| Midpoint only  |             6 |            39/78 |                     4 / 2 |           45/78 |                    4 / 2 |
| Flat only      |             2 |            35/78 |                     0 / 2 |           42/78 |                    0 / 1 |
| Both guards    |             8 |            37/78 |                     4 / 4 |           44/78 |                    4 / 3 |

All eight changes were from UP to DOWN. On five midpoint changes the price was moving away, and on one it had crossed the midpoint. Across the two windows, the flat guard rejected 11 exactly flat and two near-flat charts. The observed fallback retained the original side in 11 of those 13 cases. It changed one near-flat call and one exactly flat call. Both settled UP. On the exactly flat round, the fallback DOWN also traded at 85¢, so the journal credited both sides.

**Keep the incumbent live.** The midpoint gain of two official wins came from three corrections on the 36 calls issued by the earlier unversioned model. On the 42 calls from the then-current `coinbase-opening-path-v1` model, midpoint alone corrected one miss and lost two correct calls. Flat alone corrected none and lost two. Together they corrected one and lost four, reducing official wins from 27/42 to 24/42. Only eight calls changed across the full main comparison, and 18 scheduled opens had no live call to score. These results support continued research on the midpoint rule and give no basis for enabling either guard on the current model.

## Observed support for projected UP calls

The original diagnostic found that 2 of 11 primary-path UP calls settled UP. These diagnostic calls used the earlier mixed-source rules. The original Coinbase comparison paired `coinbase-observed-support-up-v1` with `coinbase-opening-path-v1`. New openings use `coinbase-observed-support-up-v2` and `coinbase-opening-path-v2`. Both require chart-pattern evidence. A previously recorded promotion or rollback retains its choice of rule. The recorder preserves archived versions and excludes old pairs from new promotion scores.

The UP support rule accepts a primary path projecting UP only when the last two consecutive completed one-minute closes rose and the current anchor is at least the latest close. A missing close delays issuance only when this rule is live. A failed confirmation immediately tries the chart forecast with the same pattern requirement. A candidate without a qualifying call is recorded as missing. The immutable guard record links the evidence to the original live forecast hash.

### Registered promotion rule

> Historical policy. The updated recorder preserves these evaluations and transitions. The [V3 prospective policy](../bitcoin-forecast-v3/README.md) governs new automatic promotion decisions.

The earlier December 4 and December 5 UTC evaluation windows retain their original hypotheses. This correction has a separate prospective registration starting **December 7, 2026 at 00:00 UTC**. Each consecutive four-day block contains 384 scheduled opens. The first block ends December 11 at 00:00 UTC, exclusive. A pair qualifies only when both recorded calls use Coinbase, the live call carries the registered Coinbase incumbent version, and the correction carries the registered Coinbase candidate version. Earlier model versions, diagnostic calls, and shadow predictions before December 7 cannot contribute to promotion. The first recorder review at least 24 hours after a block ends freezes that block's comparison. Scheduled rounds without a timely prediction or with unresolved results stay visible.

Promotion requires valid immutable live and candidate calls plus a verified official result for **all 384** opens, more correct candidate calls than each of the live model, always-UP and always-DOWN on those opens, and a significant one-sided exact McNemar test against the incumbent. For block number k (beginning at 1), the significance threshold is 0.05 / (k × (k + 1)). This allocation sums to 0.05 across repeated blocks. The test counts calls corrected and spoiled. The research scorecard includes two-sided 95% Wilson intervals for each observed accuracy. These statistics assume independent rounds. Serial dependence and market conditions can affect how well a result generalizes.

The decision uses official direction only. The 85¢ panel requires known verdicts for all four methods on the same round. Pre-close exit warnings have their own monitor score. The 75–80% target is measured separately across the live system's scheduled rounds.

After an inconclusive block the incumbent stays active and the recorder continues the next registered comparison. A qualifying block writes its scorecard and version transition in one transaction. The candidate takes effect at a future open whose prediction minute has yet to begin. Each issued call retains its version. To restore `coinbase-opening-path-v2`, run the following command against the recorder's configured research database. It appends a reason and future effective round to the version history. A rolled-back candidate requires a new registration before another deployment.

```sh
pnpm exec tsx --tsconfig jsconfig.json --conditions=react-server scripts/research/rollback-opening-model.mjs --reason "Reason for reverting the opening rule"
```

## Selling confirmation for DOWN continuation

On December 2–4, 2026, the live model correctly predicted official settlement on 16 of 20 DOWN calls made by its primary `trend_down` path. The December 5 observations that suggested the rule contained 3 wins in 15 such calls, including 2 of 10 from the earlier model and 1 of 5 from `coinbase-opening-path-v1`. These counts use the round's opening date in Chicago. December 5 is diagnostic. The prospective comparison starts **December 6 at 00:00 Chicago time (06:00 UTC)** and includes each scheduled open through the report's cutoff.

The research candidate `coinbase-down-continuation-v2` checks only a live DOWN call selected by the primary `trend_down` path. It accepts that path when the second of the two most recent consecutive, completed Coinbase BTC-USD minute candles closed strictly lower than the first and the latest price is at or below the second close. Both candles must have arrived by the live decision cutoff. The latest close must end at the most recent UTC minute boundary. An eligible Coinbase execution at or after that boundary supplies the latest price. Otherwise the latest completed close supplies it.

Fresh evidence that fails either test skips the downtrend path and lets the existing chart and observed-price rules choose a side immediately. The fallback can still choose DOWN. Missing or stale candles, or a newer execution that is already more than 20 seconds old, leave the candidate side and rule empty with a reason. The live call and midpoint comparison proceed independently. Every other live call keeps its side. [Pre-round readiness and deadline](ARCHITECTURE.md#immutable-round-openings)

The winning recorder saves the live decision, the candidate and an independent midpoint-only decision before the round opens. The receipt links to the original live forecast and records the live version, candle closes and their end and availability times, the latest price and its timestamps, and the check's reason. Each experiment changes one rule on top of the active live version. The DOWN candidate has no activation rule.

Run the report against the local archive. Add `--details` for individual decisions, confirmation evidence, official outcomes and trade coverage. To select a smaller prospective window, pass both `--start` and `--end` as UTC quarter-hour timestamps. The end is exclusive.

```sh
pnpm research:evaluate-next-round down-continuation --database data/bitcoin-research.db
```

The read-only report separates `fresh` calls with recorded timing or a v2 comparison from `legacy` calls. The earlier v1 experiment allowed a five-second grace period for the previous minute. Its original receipts remain readable. Missing confirmation evidence is excluded from the paired DOWN results in both groups. No later price or settlement can fill a pre-open gap.

Read `downContinuation` and `midpointOnly` separately under `fresh.overall` and `fresh.byLiveModelVersion`. Each shows how many live calls changed, including changes still awaiting a verdict. The `official` and `traded85c` panels compare the candidate and live call on identical rounds with both verdicts known. A correction turns a live miss into a hit. A spoiled winner turns a live hit into a miss. Their difference is the gain in correct calls on that panel. With no scored pairs, those counts are unknown (`null`).

An official hit requires the verified settlement direction. An 85¢ hit requires a qualifying trade on that side. A miss requires all 15 trade minutes through the close. Both sides can hit, or both can miss. `tradeEvidenceBySide` shows known and pending verdicts independently. `missingPreOpenComparisons` counts absent receipts. `missingEvidence` counts recorded DOWN checks that could not be evaluated. Each scoring panel distinguishes pending pairs from the subset still pending after close.

`fresh.overall.timing` reports calls ready on the first request, calls that needed a retry and calls without timing evidence. Retry wait is the time from the first actual check to the usable price cutoff, in milliseconds. The report gives minimum, mean and maximum waits, with individual waits under `--details`. A late start or time spent committing a ready call alone does not establish a retry.

`openedWithoutIssuedCall` covers the entire selected window. `fresh.noSupportingPattern` counts complete charts that lacked a qualifying setup separately from timing failures. `fresh.missedDeadline` and `fresh.missedByReason` cover pre-open attempts that ran out of time. `missedWithoutCheck` counts recorded gaps without a pre-open attempt, including downtime discovered on restart. The recorder cannot assign those gaps to a model version. Scheduled openings with no evidence at all appear separately as `unaccountedOpenings`.
