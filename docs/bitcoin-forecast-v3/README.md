# BitcoinTracker V3 implementation and evidence report

December 16, 2026 · KXBTC15M · [File inventory](files.md) · [Live monitoring and paper execution](monitoring.md)

The [Feature Intelligence audit](feature-intelligence.md) reports the current model inputs, tests, recorder checks and measurements. See the [four-input fit](archive-feature-audit.md), [feature pipeline](feature-pipeline.md), [matched research methods](feature-research.md) and [dashboard guide](feature-dashboard.md) for details.

The [contextual settlement study](contextual.md) covers the V2 and V3 audit, nine opening checkpoints, experimental models A–H, technical measurements, live assessments and evidence requirements. It runs alongside the existing publication process.

The [prediction independence audit](independence.md) separates the current V2 calls from earlier versions, explains the published V3 coefficients and compares five shadow experiments. Run `pnpm research:independence --details` for a read-only snapshot with per-round evidence.

**V2 remains the incumbent.** The [post-implementation audit](audit.md) supersedes the initial evidence counts below. It covers the live training pipeline and a separately published, unvalidated historical model. See the [paired sequential promotion policy](promotion.md) and the [settlement comparison](proxy-audit.md) for the follow-up studies. The original implementation and first recording results below are dated observations.

| Evidence level                      | Result                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Implemented                         | Frozen input capture, model fitting, independent shadow calls, automatic reviews, recovery, simulation, research API and dashboard                                 |
| Exercised with isolated examples    | Replay, chronological fitting and publication, no-pattern calls, paired promotion and rollback logic, calibration, settlement math, recovery and quote-based fills |
| Observed in the existing archive    | Prior calls and verified outcomes, a mismatch between V2's projection horizon and expiry, and insufficient V3 inputs                                               |
| Statistically validated improvement | None established. Accuracy, probability quality, feature value, warnings and net execution results need new observations.                                          |

## 1. Findings in V2

- The primary technical path and chart alternatives use a 900-second outlook. A decision one minute before open must reach 960 seconds to cover expiry. Candle event time and the time it became available can differ.
- The log movement budget scaled by the square root of time describes an assumed size of variation. Taking that full step in the preferred direction has no demonstrated interpretation as a conditional mean.
- Chart pattern eligibility, path priority and heuristic regime weights restrict which signals or combinations can matter. Several momentum readings can reflect the same underlying move. Neither their agreement nor a regime confidence score estimates a settlement frequency.
- About an hour of minutes yields only about twelve completed five-minute bars. Some indicators cannot initialize. Most historical records lack the original history and receipt clocks needed to reproduce the full input.
- Coinbase spot, the official closing average, an 85-cent print and an executable bid answer different questions. A low lower bound on adverse moves cannot establish support for holding a position. Even 20 adverse outcomes in 20 give a one-sided 95% Wilson lower bound of only about 0.881.
- The former trial required every one of 384 scheduled comparisons despite legitimate pattern skips. This can prevent evaluation even when many common calls accumulate.

## 2. Mathematical changes

The model tracks three durations. For decision cutoff `D`, start `T`, expiry `E` and last observation `A`, the remaining forecast is `E − D`, the age is `D − A` and the observation horizon is `E − A`. The V2 path is an explanatory feature. V3 estimates outcomes at the contract horizon directly.

For the supported contracts the 60 whole-second samples occupy `(T − 60 s, T]` and `(E − 60 s, E]`. Each average is its sum divided by 60. The published target takes precedence. The official event is YES when the rounded closing average equals or exceeds the target. I checked the [series metadata](https://external-api.kalshi.com/trade-api/v2/series/KXBTC15M), [crypto contract terms](https://assets.kalshi.com/contract_terms/CRYPTO.pdf), [one-second feed](https://docs.kalshi.com/websockets/cfbenchmarks-value) and the archived market text for `KXBTC15M-26DEC161730-30`. The latter specifies nearest-cent rounding. The precise treatment of an exact half cent was unconfirmed. Unsupported terms, an ambiguous midpoint and incomplete official prefixes have explicit states. Final scoring requires Kalshi's verified outcome.

The classifier learns the probability of that official event. DOWN receives the complement. A separate estimator resamples historical opening and closing reference pairs relative to the observed Coinbase anchor. Paired sampling retains dependence and observed proxy error. It estimates the mean and dispersion of the log return separately, the distribution of closing minus opening, covariance and empirical 10th–90th percentile ranges. The direct classifier and the empirical scenario probability can disagree. They are reported separately.

Once the reference is published, monitoring uses the fixed target. With a complete prefix of `n < 60` official ticks summing to `S`, the raw remaining average is `(60 × target − S) / (60 − n)`. Nearest-cent rounding has a separate lower boundary. Missing elapsed ticks remain missing. See the [rounding and sample rules](monitoring.md#inputs-and-settlement).

## 3. Changed files

The [inventory](files.md) distinguishes new files from existing files and links to each one. The main entry points are the [round observer](../../src/services/research/openingRound/openingRoundObserver.service.js), [opening transaction](../../src/services/research/openingRound/openingRound.repository.js), [V3 inference](../../src/services/research/probabilistic/forecast.service.js), [training](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/training.utils.js), [deployment review](../../src/services/research/probabilistic/learning.repository.js) and [research dialog](../../src/features/ForecastResearch/features/ProbabilisticLearning/components/ModelResearch.jsx).

## 4. Storage and replay

The [opening schema](../../src/services/research/probabilistic/probabilistic.schema.js) and [monitoring schema](../../src/services/research/roundMonitoring/recovery.schema.js) are additive. Upgrading a complete V2 schema bypasses the legacy journal cleanup and rebuild. Existing model history, decisions, references and evaluations remain separate.

| Table                          | What the recorder appends                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probabilistic_sources`        | Gzip-compressed JSON keyed by SHA-256, including original inputs, cohort manifests and distribution history                                        |
| `probabilistic_attempts`       | Cutoff, observed input failure and source reference when readiness changes                                                                         |
| `probabilistic_openings`       | One decision packet per round, even for a final no-pattern skip, with original evidence, V2 result, V3 features, model identity and content digest |
| `probabilistic_settlements`    | Distinct official receipt versions and conflict evidence, separate from opening inputs                                                             |
| `probabilistic_pretraining`    | Separate historical model, artifact digest, feature lineage, test results and first eligible opening                                               |
| `probabilistic_reviews`        | Completed or failed worker reviews, counts and retry times                                                                                         |
| `probabilistic_progress`       | Counts for older inputs and recent integrity failures, refreshed by the worker                                                                     |
| `probabilistic_training`       | Readiness, splits, metrics, artifact, publication time and checksum                                                                                |
| `probabilistic_deployments`    | Frozen shadow registration, future effective round, promotion, rejection or rollback with reason and assessment                                    |
| `probabilistic_safety_reviews` | Closed post-activation cohorts and results so late data cannot reopen a completed look                                                             |
| `recovery_observations`        | Intraround features, window samples when available, quotes, checkpoints and estimates                                                              |
| `recovery_simulations`         | First paper result per round including insufficient execution evidence                                                                             |

Original chart snapshots, candle times and availability, trades, supplied depth and derivatives summaries, structure, paths, regime, indicator history configuration and input versions are retained as received. The recorder does not reconstruct a complete exchange tape from aggregates. The research journal and monitoring records supply subsequent reference, outcome, Kalshi trade and quote observations. The model reads only the packet frozen at the cutoff. Receipt changes get different hashes. The repository follows append-only writes. Hashes detect inconsistencies but do not protect against an administrator rewriting both data and digests.

Replay checks source and artifact hashes and the publication clock. It recomputes V3 features and forecast values from the frozen chart and market packet. The tolerance for those serialized outputs is zero on the same runtime and code version. V2 replay compares direction and rule. Replay does not rebuild every chart detector from a raw WebSocket stream. Retain the matching software version for later replays.

| Replay result         | Meaning                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `exact`               | Recomputed outputs and incumbent direction and method agree                                    |
| `mismatch`            | The recorded computation could be run but differed                                             |
| `input_unavailable`   | An observed failed attempt exists without a final forecast receipt                             |
| `no_original_receipt` | Historical or offline gap with no suitable recording                                           |
| Integrity error       | Missing, corrupt, incompatible or late artifact or source. Investigate instead of backfilling. |

## 5. Forecast architecture

1. The scheduler starts checking 60 seconds before open. It retries late or incomplete required inputs. A complete chart with no supporting pattern stops V2 for that round. The same cutoff still reaches V3.
2. The recorder accepts a fresh observed trade or a verified completed minute close and retains the clock difference. Unsupported, stale or inconsistent input yields a reason. An eligible model emits one UP or DOWN call, with UP at exactly 0.5.
3. The opening transaction records the common packet and candidate alongside the original call or skip. The recorder checks the deadline before commit. A later reference, quote, outcome or revised candle cannot replace that call.
4. The verified review links an exchange outcome to that round. Dirty, conflicting, mismatched or future outcomes do not enter training. The scheduler checks once per quarter hour outside the opening deadline and retries a failed review after a minute in the next safe window. Fitting runs in a child process outside the write transaction. A competing publication invalidates a stale job.
5. The first check records readiness. The next fit is due after 96 additional eligible examples or on crossing 480. Later fits cannot replace the candidate under review. A rejected or rolled-back trial needs a subsequent eligible fit for a new registration.

## 6. Retained and changed features

V2's pattern rule, chart projections, detectors, existing annotation controls, price outlook, regime analysis, original opening, 85-cent journal and legacy Coinbase recovery remain available. The updated recorder stops advancing the old four-day automatic promotion rule. It retains the historical decisions, code for the incumbent versions and their rollback history.

[Indicator history](../../src/features/Forecasting/features/TechnicalForecast/utils/indicatorHistory.config.js) defaults to 360 completed minutes from the longer structural history. The ordinary chart can warm up over the extended history while recent behavior has its own window. The incumbent and previously trained chart inputs keep their earlier conventions. The configurable range is 360–780 minutes. The short-history comparison uses the same cutoff. Missing indicators retain reasons and null values. A model can use training-only centering and separate availability flags.

V3 groups trend, momentum, volatility, efficiency, volume, structure, pattern, path, regime, conflict, pressure and timing features. It tracks pattern geometry, stage, age, confirmation, level distances, break and retest strength, opposing signals and timeframe agreement. Historical pattern hit rates are calculated separately from earlier outcomes. Regime categories interact with continuous observations. Disagreement is measured in volatility units when possible. Agreement is never counted as a number of independent votes.

Pressure research uses Coinbase trade flow and depth, Bybit futures flow and liquidations with freshness tests. Changes in displayed depth are proxies for replenishment. Persistence, acceleration, exhaustion, absorption and cross-market disagreement are candidates. No participant identity is inferred. An isolated imbalance cannot impose a direction.

## 7. Models and experiments

- **A** keeps `coinbase-opening-path-v2` as the direction-only comparison.
- **B** starts with L2-regularized logistic regression on a small set of returns, volatility, trend, efficiency, volume and timing inputs. Alternatives add regime interactions, broader technical features, pressure, a rolling 192-example window or two-day half-life weights.
- **C** is a local histogram gradient booster with a binary logistic objective, Newton leaf updates, 20 depth-two trees, shrinkage and minimum leaf counts. It uses the same JavaScript runtime and serialized feature transforms as inference. The [CatBoost Node interface](https://catboost.ai/docs/en/concepts/apply-node-js) focuses on applying models. [LightGBM](https://lightgbm.readthedocs.io/en/latest/Installation-Guide.html) and [XGBoost](https://xgboost.readthedocs.io/en/stable/tutorials/model.html) are viable external trainers. A small local implementation avoids another runtime or native installation. No parity or performance advantage over those packages was tested.
- The distribution estimator uses up to 960 prior eligible rows. It finds comparable observations by regime, horizon, realized volatility, efficiency and recent return. It retains at least 20 or the rounded-up square root of the available sample, whichever is greater, including ties. Low movement uses the earlier lower tercile of absolute log return. Larger moves split by sign. The exclusive groups supply historical weights and conditional UP rates. Their weighted sum is the empirical scenario estimate.
- Overlapping continuation, reversion, breakout, breakdown, retest, failure, rejection, reversal and return-to-range paths remain illustrative. The [event definitions](../../src/features/Forecasting/features/ProbabilisticForecast/utils/pathOutcomes.utils.js) use completed bars and predeclared levels. A break needs a close through a level. A failure finishes back across it. A retest touches the broken level and closes on the breakout side. Excursions, objective and invalidation touches use 15 complete later minute bars. Same-bar order is ambiguous. Conditional hit times use minute ends.
- Daily forward diagnostics compare square-root scaling, empirical horizon, rolling, exponentially weighted, regime, historical scaling, Student-t and empirical residual intervals by coverage, width and interval loss. The basis study compares matched BRTI seconds or paired official and proxy averages, including rolling dispersion, percentiles, UTC hour, shocks, volatility and a past-only mean correction. No correction is assumed beneficial. Additional authorized spot venues could be evaluated with synchronized receipts. The [licensed benchmark](https://www.cfbenchmarks.com/data/indices/BRTI) remains the relevant reference. No extra venue or paid subscription was enabled.

## 8. Probability calibration

A separate later block fits a monotone Platt transform to frozen model scores. A subsequent selection block compares raw and adjusted Brier losses. The improvement must exceed a block standard-error heuristic based on groups of eight observations. More complex variants must also improve on the small logistic model. Pressure must improve on the technical model without pressure. These are selection heuristics.

The later test block measures results without refitting. The report tracks raw, Platt and selected probabilities separately, with Brier score, clipped log loss, ten-bin expected calibration error, frequencies and descriptive Wilson intervals. A fitted transform has no prospective calibration guarantee. A historical bin interval describes the observed frequency in that bin. It is not a confidence interval for one individual contract.

## 9. Historical evidence available

An isolated snapshot on December 16, 2026 around 23:02 UTC contained 785 openings with 785 decisions and references, 635 recorded gaps, 1,420 reviews, 767 journal rows, 617 chart evidence events, 67,339 historical monitoring assessments, two old trial blocks and no old activation rows. Different tables have different retention and scoring rules. Only issued, verified reviews are counted below.

| Archived label                                | Verified calls | Correct | Awaiting official resolution |
| --------------------------------------------- | -------------: | ------: | ---------------------------: |
| Earlier calls without a version in the review |            101 |      47 |                            0 |
| `coinbase-opening-path-v1`                    |            662 |     349 |                            0 |
| `coinbase-opening-path-v2`                    |              3 |       0 |                            1 |
| All prior versions                            |            766 |     396 |                            1 |

These counts cover several recording versions and cannot estimate current V2 skill. A read-only follow-up at 23:16 UTC found that the remaining V2 call had settled. V2 then had zero correct calls in four verified rounds. There were still no V3 training examples. New receipts cannot retroactively qualify an old call.

### Historical proxy check

In **24 of 564 rounds (4.26%)** the last eligible Coinbase trade fell on a different side of the published target from the official settlement. The mean absolute gap from the official close was **$14.52**. The 90th percentile of the absolute gap was **$31.47**. The signed gap (official minus Coinbase) averaged +$0.17 with a median of −$0.42 and a population standard deviation of $20.56. A near-zero mean concealed meaningful differences in individual rounds.

This descriptive check used issued rounds with verified reviews, through the contract expiring December 16 at 23:15 UTC. For each round, join `round_monitoring_assessments` by round key and take the latest eligible pre-expiry issue with a `coinbase-minute-close-risk-v1` trade anchor inside the final 15 seconds. Require matching target and expiry, original trade time no later than its availability, availability no later than the observation, issue before expiry, a consistent KXBTC15M official receipt and no pending review refresh. Compare `currentPrice >= target` against the verified YES result. The median anchor was 7.89 seconds before expiry. Restricting those same trades to the final ten seconds gave 20 disagreements in 478 rounds.

Only two of the 564 observations were V2 calls. Missing snapshots and conditioning on an issued call limit representativeness. The gap combines exchange differences, price movement and the averaging rule. It cannot isolate synchronous BRTI basis, measure V3 performance or justify a fixed correction.

The opening at 21:45 UTC on December 16 (`1797457500000`) remained V2 UP by `primary_path_trend`. The Coinbase anchor was $43,955.52 at `1797457440000`, decision cutoff `1797457440214`, and issue time `1797457440251`. Its observation horizon was 960 seconds and decision horizon was 959.786 seconds. The published target was $43,966.83 and the close was $43,910.78, a DOWN result. The saved technical digest was `18d09c55467acb414a2893aad613146a41dd78791f88926e56450c9f69fd277b`. The regression reproduces the timing. No original complete receipt exists to run a counterfactual V3 forecast.

## 10. Walk-forward design and results

**The initial full-feature study had zero eligible folds.** The readiness floor is 480 distinct, verified, timestamp-valid observations. Each initial split reserves 192 training, 96 calibration, 96 selection and 96 later test examples before purging. Overlapping exposures and labels unavailable by the next decision are excluded. At least three quarters of each development stage must survive and the training and calibration blocks each need at least 12 observations of each class. A varying baseline feature is required.

The latest three complete folds are used when available. Preprocessing, feature availability and scaling are fit inside training. Calibration and selection consume their own later blocks. The published fit is frozen before opening its outer test. Future trials start after publication. Rolling and expanding fits, short versus extended initialization, grouped removals, training correlations, out-of-fold cyclic feature permutation and period stability are research comparisons. The evaluation includes constant directions, majority, a rolling base rate, zero drift, momentum, reversal, V2, logistic variants, boosting and a timely Kalshi midpoint when observable. Coinbase and official average price errors are scored separately.

An isolated 480-round generated fixture exercised fitting, automatic shadow registration, inference after publication and exact replay. It has no evidential value for market performance. No live accuracy, interval coverage, calibration, volatility, basis or feature rankings were inferred from it.

## 11. V2 versus V3

At the archive checkpoint there were **zero shared prospective forecasts** and **zero new V3-only forecasts**. Accuracy gain, Brier score, log loss, calibration error, reversal skill and simulated net profit are unavailable. Zero matched forecasts is not a zero percent win rate.

The research view separates scheduled, valid, skipped, unresolved, V2-only, V3-only and paired rounds. It shows direction disagreements, corrected and spoiled calls, and results by regime, pattern, confidence and UTC hour. Prospective comparisons use identical rounds. The summary of all candidates is descriptive. Each deployment decision uses a single frozen model. Paired accuracy and eligible probability-score differences include deterministic 95% percentile intervals from 1,000 resamples of entire two-hour UTC blocks when at least eight blocks exist. These intervals do not resolve all longer-term dependence.

## 12. Verification

| Check                | Result                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targeted behavior    | 130 tests passed across 20 suites for forecasting, learning, recovery, opening and monitoring                                                                                                                                                                                                                                                                                                                              |
| Full Jest regression | 746 passed in 105 suites. One pre-existing external chart replay suite with one test skipped because `CHART_STRUCTURE_REPLAY_PANEL` was absent                                                                                                                                                                                                                                                                             |
| Archive integrity    | The row-stream SHA-256 hashes of ten historical tables matched before and after initialization and the readiness check on an isolated snapshot. The snapshot already had V3 tables. Separate isolated tests cover the legacy upgrade.                                                                                                                                                                                      |
| Formatting           | `pnpm format:check` and `git diff --check` passed.                                                                                                                                                                                                                                                                                                                                                                         |
| Production build     | `pnpm build` passed with the protected research route. The build's TypeScript stage completed.                                                                                                                                                                                                                                                                                                                             |
| Browser              | Production server with separate temporary storage and headless Chromium at 1440 × 900 and 390 × 844. Opened Model research and Forecast details, checked Escape dismissal, document width and modal overflow. A populated browser fixture covered the calibration chart and keyboard scrolling inside the narrow table. Forecast components also used fixtures in Jest. No physical phone or authenticated live BRTI test. |
| Lint and type checks | The JavaScript project defines no standalone lint or type-check scripts or local ESLint or TypeScript executables. No separate lint or static type-check result is claimed.                                                                                                                                                                                                                                                |

The tests cover cutoff and observation timing, stale and missing information, corrected candles, indicator warm-up, missingness, regime and conflict inputs, synthetic fits, calibration, label purging, settlement arithmetic, model checksums, V2 fallback, skip independence, prospective reviews, warnings, fees, latency and partial fills. Tests used isolated storage. A pre-existing development server also picked up the working-tree changes while running and wrote new research tables, a readiness record and recovery observations into its configured database. The existing Windows worker recorded the 23:15 UTC no-pattern skip under its old code, with no valid V3 receipt. After rollover, the project's managed restart loaded the updated recorder, retaining the enabled scheduled task and configuration. Both the Windows worker and the development server were refreshed after the feature version change described below. The managed worker remained running. The paid index feed stayed disabled. No production model transition or order was initiated.

### First live recording and version check

The recorder captured a real no-pattern skip for the 23:30 UTC opening (`1797463800000`). It froze 360 one-minute candles, 71 completed five-minute bars, 241 fields and the input clocks. The forecast horizon was 959.794 seconds from the decision, or 960 seconds from the anchor. No probability was issued.

The first replay matched V2 but found a V3 mismatch. A development server timer retained an earlier build even after the standalone worker restarted. The recorded implementation used distances for two conflict fields and did not include reference trades in the anchor. The current implementation uses binary conflict flags and can admit timestamp-verified reference trades. The earlier calculation is preserved only for replay as `opening-features-v3.1`. A read-only replay then matched both versions exactly. The database record was unchanged. The current `opening-features-v3.2` training set excludes the earlier fields. The development recorder now uses the schema version when deciding whether to replace an old timer.

The next real opening at 23:45 UTC (`1797464700000`) replayed exactly with `opening-features-v3.2`. V2's DOWN decision and the V3 collection packet both recorded decision cutoff `1797464640210` and the issue clock was `1797464640230`. V3 retained 360 minute bars, 71 five-minute bars, a quoted market, pressure, 189 finite values and 53 unavailable fields. Its decision horizon was 959.790 seconds with a 210 ms observation age. The packet was valid but had no fitted model. The replay verified that outcome. Neither live recording was a scored V3 call.

The official target was attached 3.106 seconds after open. The saved direction still matched V2 and replay remained exact after that update. Monitoring stored price, quote and recovery checkpoints. With no comparable cohort yet, the live response correctly reported insufficient evidence. The recorder captured 60 raw Coinbase slots at the boundary, but the exchange times led local receipt by 824–962 ms. Those slots lacked recorded heartbeat proof and were excluded. The updated collector now retains the [confirmation clocks](monitoring.md#inputs-and-settlement) for the proxy window. Its acceptance and rejection cases passed an isolated stream test. No complete post-change live proxy average or authorized BRTI feed was verified. The managed Windows worker and local development recorder were reloaded to pick up this change.

At 23:50 UTC the scheduled retry had stored a verified Kalshi receipt for the 23:30 no-pattern round. The 23:45 call was still open. The local research endpoint reported two scheduled rounds, one current-schema packet, one V2 call, zero V3 calls and zero training-ready outcomes. Both recorded inputs remain available for replay. No new deployment was recorded.

## 13. Limitations

- Calendar time, autocorrelation, class imbalance, selective coverage and regime changes can all reduce effective sample size. The training minimum, 24-hour maturity lag, model variants, operating points and statistical assumptions are explicit design choices. They have not been validated on future markets.
- No continuous authorized BRTI subscription was exercised here. Even complete Coinbase proxy grids can disagree with BRTI. Without both, historical window comparisons have lower resolution. The model does not identify traders or infer missing liquidity.
- A shadow probability can be wrong even after calibration. Recovery estimates use earlier comparable checkpoints with a descriptive interval. The [paper policy](monitoring.md#executable-simulation) models best-level depth, latency, quantity limits, slippage, fees, a possible bid exit and settlement. Hidden depth, queues, broker-specific fees and true order execution are unknown.
- A running old process can still write old-format records. A scheduler outage or lost recording cannot be repaired with a later download. Time and storage scale with retained observations. Training runs off the opening process and reads are paged, but long-term memory use and throughput have not been measured at production scale.
- The dashboard preserves technical annotations and renders the estimated ranges separately in forecast details. Technical drawings and historical conditional rates remain explanatory. They do not establish a causal trading edge.

## 14. Data needed next

Collect the original candle, trade, quote and availability history on **all** scheduled rounds, including abstentions. At 96 scheduled rounds per day, 480 examples take at least five days before publication delays and exclusions. More history is needed for multiple outer tests. Recovery requires at least 100 eligible historical neighbours per comparable checkpoint and availability group. A complete path study needs the later 15 bars, a basis comparison needs matched index or window values, and an execution study needs fresh size-bearing quotes through the selected fills. Keep missing evidence visible in each denominator.

## 15. Running the recorder and research

Use the project's installed dependencies and Node 24. Start only one recorder owner. For an already configured Windows background recorder, use its normal restart command outside the decision minute to load changes.

```powershell
.\scripts\windows\enable-round-recorder.ps1 -Action Status
.\scripts\windows\enable-round-recorder.ps1 -Action Restart
```

For a foreground recording session use `pnpm forecast:record`. The local application can also own the scheduler. The [feed setup](monitoring.md#inputs-and-settlement) explains optional authorized index capture. Default verification requires no paid stream.

| Command                                                                                                                | Effect                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm research:v3 audit`                                                                                               | Check archived and live eligibility, original replay, settlement, optional paths and proxy coverage without writing                                                                                |
| `pnpm research:v3 report`                                                                                              | Read the current evidence, exclusions, training state, comparisons and recovery report                                                                                                             |
| `pnpm research:v3 replay 1797457500000`                                                                                | Read one quarter-hour start in Unix milliseconds. Expect `no_original_receipt` for this older example. Use `1797464700000` to check the current-version example on the original recorder database. |
| `pnpm research:v3 train`                                                                                               | Initialize storage and run the same due-training and deployment checks as the worker. This can append a fit, review or future transition.                                                          |
| `pnpm research:v3 rollback "Reason for returning to the incumbent"`                                                    | Record a reason and end the latest shadow or active deployment for a future full opening window                                                                                                    |
| `pnpm test ProbabilisticLearning ProbabilisticForecast RecoveryResearch OpeningObserver RoundOpenings RoundMonitoring` | Run the isolated targeted suites                                                                                                                                                                   |

For sandbox checks use separate file URLs in `TURSO_DATABASE_URL` and `KALSHI_RATE_LIMIT_DATABASE_URL`, with `KALSHI_BRTI_ENABLED=0`. Server credentials stay outside source control. The web view uses the existing research access checks on `GET /api/research/probabilistic` and its `?view=progress` summary. Open **Model research** from the forecast journal. Use **Forecast details** for the as-issued estimate, signs of disagreement, range and latest monitoring.

## 16. Future activation and rollback

The [current policy](promotion.md) defines the paired sequential evidence test, clock and integrity checks, benchmark comparisons and rollback criteria. The first trial can qualify before 17,442 matched calls. Only live predictions issued after a formal registration are admissible. The historical model is ineligible for promotion.

Activation and manual rollback take effect on future openings. A rejected or rolled-back trial does not alter prior calls. The recorder continues to measure the incumbent and can open a new trial with its own error budget after a later fit.
