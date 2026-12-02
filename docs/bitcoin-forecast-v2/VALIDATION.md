# Forecast V2 validation

## Phase 8A historical evidence

**Decision at checkpoint 8A.1.** Retain the incumbent and collect more evidence. The two Phase 5 development exports contained zero fitted directional artifacts. The two Phase 6 shadow windows contained zero paired V2 settlement probabilities. Incremental skill, probability calibration and the value of removing any feature group remain unmeasured. The historical review consumed zero looks at a new test cohort.

### Historical backtest

The command accepts the hash-pinned Phase 5 September and November reports and verifies their development features and label-file bytes. It reconstructs the chronological support from the pretest feature rows. It reads previously published holdout scores from the report. Raw holdout labels stay unopened. The settlement review separately verifies the Phase 1 panel and published quality report, plus the Phase 6 comparison rows and summaries reproduced at the Phase 7 checkpoint. Exact identity checks cover cutoff, target, event, issued probabilities and fallback metadata. Absences, unscored predictions and resolved labels retain separate denominators.

| Historical comparison                              | Measured result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent 3-minute BRTI displacement             | September 15 had 60 scheduled minutes. The split purged 45 and assigned the last 15 to the historical test. Both forward attempts retained zero validation minutes. Of the 45 pretest minutes, all 45 had chart inputs, all 45 had indicator or pressure inputs, none had eligible pressure-only inputs and one had conflict-free combined inputs. Input availability did not produce a trained artifact.                                                                                         |
| Previously scored September 16 directional holdout | At the primary horizon there were 60 matched baseline endpoints, with mean absolute displacement errors of **$51.91** for zero change and **$59.42** for three-minute momentum. The learned model issued zero times. Ten horizons share the same 60 decision minutes. The November empty panel had zero eligible endpoints at every horizon.                                                                                                                                                      |
| Settlement schedule                                | The archive contained **3,495** scheduled checkpoints for 699 contracts, 2,933 issued incumbents and 3,385 checkpoint rows with an official label. Of the 677 resolved contracts, 349 resolved YES and 328 NO. There were 96 unrecorded checkpoints and 466 outside the grace window.                                                                                                                                                                                                             |
| Settlement probability at nine minutes             | On 502 paired contract groups, zero-drift Brier loss minus incumbent Brier loss was **−0.001345**. Ten observed UTC days represented 7.69 effective daily blocks, below the descriptive interval floor of eight. The two-day sensitivity had 4.73 effective blocks. The report withholds both intervals.                                                                                                                                                                                          |
| Currently losing-side calls                        | Across the five checkpoints, the incumbent and current-side rule had 2,844 paired calls in 652 groups. The incumbent called against the current side 43 times, rescuing 21 wins and introducing 22 losses. At 12/9/6/3/1 minutes, rescues versus introduced losses were 5/7, 7/5, 5/5, 4/4 and 0/1. Repeated checkpoints in one contract share an outcome.                                                                                                                                        |
| V2 settlement and early reversals                  | The two hours each had 20 scheduled checkpoints, four contract groups, 20 incumbents and 20 official labels. September 16 had zero exact directional matches. September 17 had one match and was selected retrospectively for that match. All 40 used the incumbent fallback. V2 paired loss, rescues, calibration, interval coverage and lead time are undefined. Two current-side losses occurred in the first hour. The five checkpoints cannot establish continuous crossing or switch times. |

The JSON includes individual checkpoint metrics, equal-checkpoint and group-weighted averages, source/model attribution, the available margin and chart slices, and the frozen variant and ablation results. The 2,512 shared zero-drift and incumbent probability rows across 572 contract groups had group-weighted Brier scores of 0.142622 and 0.143455, respectively. Hard current-side calls have accuracy only. The historical incumbent issue delay from scheduled time was 477/961/1,013 ms at p50/p95/p99 over 2,933 issued records.

### Operational replay

On Windows x64 with an Intel Core i9-14900HX and Node 24.20.0, two fresh trackers replayed each panel in chronological order. The second pass timed the complete ten-horizon projection after snapshot decoding, including technical feature generation. Digests of the full ordered outputs agreed exactly between passes.

| Pinned market panel   | Timed snapshots | Horizon statuses              | p50 / p95 / p99 in ms | Projection SHA-256                                                 |
| --------------------- | --------------: | ----------------------------- | --------------------- | ------------------------------------------------------------------ |
| September 17, covered |              60 | 556 abstained, 44 unavailable | 40.22 / 48.82 / 52.78 | `54d6f233083305a8a5c3ba55a53a597056f90b791fa5054d226fb4252a1eb8b1` |
| November 4, empty     |              60 | 600 unavailable               | 0.34 / 0.43 / 0.59    | `9ce79735896449b8bb1143e71dd371045e4c63fbd641180b08f6c28c5983b6e0` |

At 60 observations, nearest-rank p99 is the slowest measured snapshot. Each panel covers one hour. Hardware load and warmup affect these timings. Capture, snapshot construction, transport, storage, settlement integration and fitted-model inference are outside the timer. These measurements establish local projection cost. Production deadlines, prediction flips, losses after reconnect and drift of fitted parameters still require an issuing model and a fixed prospective schedule.

### Frozen prospective design

The [versioned protocol](../../src/features/ForecastResearch/features/Backtesting/utils/backtestProtocol.utils.js) fixes the three-minute BRTI endpoint MAE against zero change and causal momentum, nine-minute official settlement Brier against the as-issued incumbent and zero drift, and a matched accuracy guard against the current side. Its JSON SHA-256 is `ccfd34c099db4f5b55d43fa136437be40747ed3f4dd1f62d8b00dbf606848e3d`. A registration time determines the 56-day development period, three 14-day expanding validation periods, a later 14-day calibration, seven days to lock the artifact, and one 56-day final window. Outcomes close seven days later. The protocol purges whole overlapping blocks and contracts using the maximum exposure, actual label availability and a 15-minute embargo. Each transform and confirmation adjustment belongs to its permitted earlier fold. An unsupported target stays closed. A later 8B shadow evaluation needs a separate, disjoint cohort.

The [paired estimator](../../src/features/ForecastResearch/features/Backtesting/utils/backtestUncertainty.utils.js) assigns one loss difference per scheduled market cutoff or intact settlement group on the shared labeled sample. Nearby market cutoffs can share prices. It retains missing-pair counts and reports the full paired mean. Uncertainty excludes and counts units spanning a UTC day boundary. It resamples intact occupied days, with a two-day sensitivity on the same units. The fixed seed, 10,000 replicates and five-comparison Bonferroni family give nominal 99% individual intervals. Only the prespecified primary comparisons participate in the family.

The engineering design assumes daily standard deviations of $4, 0.008 Brier and 0.04 accuracy for planning. The frozen gain margins are $1, 0.002 Brier and −0.02 accuracy. Precision and nominal power calculations require at least 48 effective daily blocks, with at least 24 effective two-day blocks and 200 paired decisions or groups. Coverage floors are 80% for issuance and pairing and 95% for final labels. Calibration, class support, interval width, feed and latency gates are specified in the protocol. These numerical choices are preregistration assumptions. Dependence or variance inconsistent with them on validation, inadequate support on the fixed schedule, or failure of the sensitivity check leaves the result inconclusive. The historical panels provide no measured power or promotion decision for a fitted candidate.

### Reproduction

From the repository root, use the frozen exports named in `--protocol`. Historical evidence and operational timings go into separate, new directories. The optional UTC timestamp previews calendar boundaries without enrolling a candidate.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
pnpm research:backtest --protocol --registered-at 2026-11-30T00:00:00.000Z
pnpm research:backtest --artifacts test-artifacts --output test-artifacts/v2-phase8-evidence
pnpm research:backtest --artifacts test-artifacts --benchmark --output test-artifacts/v2-phase8-benchmark
```

The previously opened panels are local research artifacts. A checkout without them can print the protocol and run the isolated test fixtures. To reproduce the measured historical results, restore the exact exports identified by the printed hashes. Regenerating a prior manifest with a different implementation can change its identity.

## Phase 7 presentation and monitoring

On November 30, 2026, both Phase 6 comparison exports reproduced their recorded SHA-256 digests. The 40 incumbent checkpoint records yielded one exact directional match and zero paired prospective settlement probabilities. The seven prerequisite suites passed 109 tests. The original hashes, commands and join denominators appear in the [Phase 6 record](#phase-6-settlement-integration--november-30-2026).

The [projection tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/ForecastPresentation/ObserveMarketOutlook.test.js) exercised causal receipt cutoffs, source revisions, warmup, target removal or mutation, pending targets, reconnect and the separation of settlement sensitivities from direction. A read-only check passed the 60 September 17 market snapshots through the Phase 7 directional projection. Of 600 horizon rows, 556 abstained and 44 were unavailable. All 60 fit the monitor's schema and 96 KiB payload limit in a no-contract presentation. These observations measure display compatibility and abstention coverage on a previously examined hour. No new model was fitted or scored.

To reproduce the directional counts using the frozen September 17 export, run from the repository root with Node 24. The panel reader verifies the manifest, cutoff order and source file digest.

```powershell
@'
import { readMarketManifest, visitMarketSnapshots } from '../scripts/research/frozenMarketPanel.mjs';
import { createPresentationDirection } from '../src/features/Forecasting/features/LiveEstimates/utils/presentationDirection.utils.js';
const panel = 'test-artifacts/v2-phase6-sep17-foundation';
const tracker = createPresentationDirection();
const counts = {};
await visitMarketSnapshots(panel, await readMarketManifest(panel), snapshot => {
  for (const { status } of tracker.observe(snapshot).horizons) counts[status] = (counts[status] ?? 0) + 1;
});
console.log(counts);
'@ | Set-Content -LiteralPath test-artifacts/v2-phase7-replay.mjs -Encoding utf8NoBOM
pnpm exec tsx --tsconfig jsconfig.json test-artifacts/v2-phase7-replay.mjs
```

The [monitor tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/ForecastMonitor/ReviewObservationHistory.test.js) exercised the actual HTTP route and isolated SQLite storage, including concurrent retries, conflicting evidence at the same cutoff, precise pagination, observer isolation, structured changes, projection failures, recovery and damaged records. The [live dialog](../../src/features/Forecasting/features/LiveEstimates/__tests__/Presentation/MonitorLiveComparison.test.jsx), [saved comparisons](../../src/features/Forecasting/features/LiveEstimates/__tests__/ForecastOutlook/InspectForecastOutlook.test.jsx) and [legacy journal](../../src/features/Forecasting/features/ForecastJournal/__tests__/History/ViewForecastHistory.test.jsx) cover freeze and resume, opt-in writes, archive failure, opposing forecasts, a point estimate without probability calibration and an empty exact-time lookup.

Chrome exercised the production dashboard at **1440 × 900** and **390 × 844** with synthetic exchange responses, intercepted external sockets and a real monitor endpoint backed by an isolated database. Both sizes passed live, frozen, stale, provider-unavailable, HTTP failure, reconnect and saved-history checks. The price age and the latest REST request status remained separately visible. The inspected dialog bodies fit both widths. The final two observation sessions recorded 14 issues, with local projection times of 24–50 ms and cutoff-to-server-receipt times of 38–163 ms, rounded to milliseconds. These timings describe this fixture and host. Physical devices, live exchange inputs and hosted persistence were outside this check.

No eligible directional artifact or validated joint BRTI path was available at the Phase 7 checkpoint. The normalized REST feed lacked the original decimals and amendment history required for exact closing-slot evidence. Qualitative chart strength, incumbent model sensitivity and archive coverage supplied no estimate of predictive improvement. Phase 7 ended pending separate authorization and an outcome protocol for Phase 8.

## Phase 6 settlement integration · November 30, 2026

**Rule audit.** Kalshi's fifteen-minute Bitcoin series names CF Benchmarks and links the CRYPTO terms. The November 30 17:30–17:45 EST market supplied a $58,872.49 opening target, inclusive comparison, and $58,906.69 final value with a YES result. The 18:00–18:15 EST market published the same averaging and nearest-cent rules with a $59,253.93 target. The per-market Eastern display times matched their UTC instants. The quarter-hour feed explicitly includes the close tick and excludes the tick 60 seconds earlier. Each market specified a latest expiration one week after close and omitted actual administrative expiration. These public reads verify the implemented contract interpretation. They supply no historical September issue-time inputs. [Series](https://api.elections.kalshi.com/trade-api/v2/series/KXBTC15M) · [17:45 market](https://external-api.kalshi.com/trade-api/v2/markets/KXBTC15M-26NOV301745-45) · [18:15 market](https://external-api.kalshi.com/trade-api/v2/markets/KXBTC15M-26NOV301815-15) · [Quarter-hour grid](https://docs.kalshi.com/websockets/cfbenchmarks-value)

The terms exclude underlying revisions made after expiration and permit exchange review. They specify a contingency for unavailable or incomplete source-agency data at expiration. A gap in a local recording does not establish that condition. A post-close amendment can have an unknown relationship to actual expiration. The adapter withholds a comparison if this changes slot eligibility. Disputed, amended and determined markets await verified final resolution. The reviewed sources leave exact halfway rounding unspecified. [CRYPTO terms](https://assets.kalshi.com/contract_terms/CRYPTO.pdf) · [Market lifecycle](https://docs.kalshi.com/getting_started/market_lifecycle) · [CF calculation, repeat and amendment fields](https://docs.cfbenchmarks.com/api/websocket/value/)

**Recorded comparisons.** The unit of comparison is an archived contract decision at the same millisecond cutoff and horizon as an independently issued market-grid forecast. Each hour has 60 scheduled directional decision times and 600 horizon rows. Counts below use settlement checkpoints. A model abstention can match a timestamp.

| UTC window                                                 | Scheduled | Incumbent issued | Exact directional matches | Prospective V2 probabilities | Paired probabilities | Incumbent fallbacks |
| ---------------------------------------------------------- | --------: | ---------------: | ------------------------: | ---------------------------: | -------------------: | ------------------: |
| September 16, 01:00–01:59, pinned Phase 5 holdout          |        20 |               20 |                         0 |                            0 |                    0 |                  20 |
| September 17, 00:00–00:59, retrospective integration check |        20 |               20 |                         1 |                            0 |                    0 |                  20 |

On September 16, the incumbents issued 22–1,002 ms after the corresponding grid minute. An archive-wide timestamp check found one minute-aligned issue among 2,933 issued checkpoints. We then selected its entire September 17 UTC hour to exercise that match. At 00:36 UTC, both nine-minute records used a $76,428.09 BRTI anchor. The incumbent assigned 0.7607250005021611 to YES. The directional forecast abstained on conflicting regime and confirmation evidence and had no joint path model. The archive lacked a per-market rule specification verified at that cutoff. The log retains both the incumbent and the reasons V2 was unavailable. Neither panel supports a settlement accuracy, calibration or improvement estimate.

**Controlled cases.** Synthetic BRTI trajectories exercise rounded equality, weighted probabilities and quantiles, exactly and just either side of half a cent, higher strikes on identical paths, and sufficient or insufficient moves from either side. Two ensembles with identical per-second marginals and different dependence produce different settlement probabilities. Partial windows use fixed observations and require joint support for every missing elapsed and future second. A one-second-to-close case isolates the last settlement reading from later movement. Other tests cover stale anchors, revisions, source disagreement, official resolution, chronological input matching and independent incumbent fallback. [Projection tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/ShadowSettlement/ProjectSettlementPaths.test.js) · [Evidence tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/SettlementEvidence/SelectSettlementSlots.test.js) · [Replay tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/SettlementShadow/ReplayIssuedCheckpoints.test.js)

**Reproduction.** Use the frozen Phase 1 and 5 exports from the [Phase 5 checkpoint](#phase-5-directional-learning--november-30-2026). Use a new output directory for each export. The supplemental market panel uses the original archive cutoff and sequence on an independent one-minute UTC grid. Its manifest also fingerprints the implementation at export time. Rebuilding the market panel from later code can change the manifest identity.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
pnpm research:settlement-shadow test-artifacts/v2-phase5-next-day test-artifacts/v2-phase5-verified --output test-artifacts/v2-phase6-sep16-shadow
pnpm research:market-foundation --start 2026-09-17T00:00:00Z --end 2026-09-17T00:59:00Z --as-of 2026-11-30T00:00:00Z --max-sequence 12418 --database data/bitcoin-research.db --output test-artifacts/v2-phase6-sep17-foundation
pnpm research:directional-learning test-artifacts/v2-phase1-covered --holdout test-artifacts/v2-phase6-sep17-foundation --label-database data/bitcoin-research.db --output test-artifacts/v2-phase6-sep17-directional
pnpm research:settlement-shadow test-artifacts/v2-phase6-sep17-foundation test-artifacts/v2-phase6-sep17-directional --output test-artifacts/v2-phase6-sep17-shadow
```

## Phase 5C event probabilities and timing

The historical replay uses the eight earlier BRTI panels and the October 10 panel already examined in the [5B displacement study](#phase-5b-multi-date-directional-comparison). The schedule covers 2,820 earlier decision minutes and 360 later minutes on one date. Each decision has ten horizons, and neighboring decisions can share prices and formations. The September and October recordings supply a retrospective check. Phase 8A.2 retains its separate registration and untouched evaluation window.

**Historical result.** Of 130 event-type and horizon combinations, 64 fitted occurrence models and 35 fitted conditional timing models. None qualified for issuance. The largest calibration sample for one event, horizon, side and feature mask contained seven resolved observations, below the probability floor of 12. Each of the 52 side and feature-mask groups with adequate timing training support had at most two hits in calibration, below the timing floor of three hits across two dates. On October 10 the 3,600 horizon rows exposed 75,373 opportunities, with 71,573 observed outcomes and 3,800 unresolved. No probability or timing estimate issued. Historical Brier score, log loss and time error are therefore undefined. Opportunities from the same decision can describe the same future prices.

An independent reader refitted all 130 combinations from the 28,200 earlier feature/label pairs and reproduced the ten fit-data hashes and support summaries. It rebuilt all 3,600 later forecast records from the issue-time features and reconciled the per-event evaluation counts with the labels. All six JSONL hashes matched the final report. Both label files were byte-identical to the 5B study. The development-label SHA-256 was `45b77f17137503f145c991e8a63154b1ab53c0b07173e820e360b6290faf9ec1` and the holdout-label SHA-256 was `2a0fb10ca37150e65463d2e7e6c0dde5308381d294fd7018fc2f01b4ddd59b6d`. The 5C `report.json` SHA-256 was `5ac330ca87f9757f4a7e4208add293e2508ed83db06c6aa7298137ed3c3bce8b`, with working-source digest `e092cf3020e9d81b34f6cdf33947a13d1796f7f8089911fc26a87d4b29b04a99`.

**Fit and calibration.** The trainer uses the existing chronological splits and embargo. For each event type it selects a single issued opportunity per separated window before reading that opportunity's label. A regularized logistic model fits occurrence on resolved opportunities. A second model fits time as a fraction of the reachable window on hits. Both use chart and pressure measurements, side, distance to the level and remaining exposure. Input normalization uses development observations. [Trainer](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalEventModels.utils.js)

Each fit requires 12 resolved opportunities on three development dates. Occurrence also requires three hits and three non-occurrences. Timing requires six hits on two dates. Calibration is specific to the opportunity's side and observed feature mask. Probability calibration requires at least 12 resolved opportunities on two calibration dates, including three hits and three non-occurrences. It chooses a temperature by binary log loss and shrinks toward the smoothed calibration frequency. Timing adjusts mean fractional hit time using three or more hits on two calibration dates. Both calibrations require training support on that side and mask and no unresolved selected calibration opportunities. Conditional timing and occurrence can qualify independently. These floors govern research issuance. [Support rules and portable scorer](../../src/features/Forecasting/features/TechnicalForecast/utils/directionalEventScoring.utils.js)

**Estimates and denominators.** Event probability is measured with Brier score, binary log loss and reliability bins on issued opportunities with observed outcomes. The baseline is the smoothed occurrence rate in the training sample. Conditional time to event is measured in seconds with mean absolute error and signed bias on issued timing estimates whose events occurred. The timing baseline is the training mean hit time bounded to the opportunity's exposure. Each comparison uses the same observed opportunities for its model and baseline. The report counts scheduled cutoffs, eligible opportunities, observed outcomes, issued estimates and scored estimates separately. Multiple formations can contribute opportunities at one decision. [Event evaluation](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalEventEvaluation.utils.js)

Controlled fixtures supply enough dated observations to fit, calibrate, serialize and replay both estimates. They exercise separate formation sides, sparse and unresolved labels, future artifacts, market inputs with conflicting evidence, the UTC-minute grid and inconsistent touch/hold probabilities. The paired-score test recomputes metrics from individual forecasts and verifies that changing later outcomes preserves the fit. [Calibration and support tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/Training/CalibrateEventOpportunities.test.js) · [Cohort and inference tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/Training/FitDirectionalCohort.test.js)

The final historical run is in `test-artifacts/v2-phase5c-validated`. To reproduce it, use the pinned foundation panels and SQLite copy from the 5B study. The command verifies the source digest, fits on the earlier panels and writes new local files. Choose a fresh output directory on each run.

```powershell
$study = 'test-artifacts/v2-phase5b-historical'
$panels = 'sep15','sep16','sep17','sep18','sep19','oct03','oct04','oct05' | ForEach-Object { Join-Path $study $_ }
pnpm research:directional-learning @panels --holdout "$study/oct10" --label-database "$study/bitcoin-research.db" --output test-artifacts/v2-phase5c-repeat
```

## Phase 5B multi-date directional comparison

**Historical result.** Nine learned variants issued forecasts at each of the ten horizons. Zero change had lower mean absolute displacement error on the matched decisions in all 90 comparisons. The combined model had zero to three independent confirmation examples per horizon, below the required eight. All fitted variants issued point forecasts and quantiles without calibrated class probabilities.

The historical schedule was recorded at 2026-12-01 02:46:57 UTC (November 30 Central), using recording clocks to choose the windows. The source was an isolated copy of the original BRTI archive, pinned at evidence sequence 12,418 and the November 30 00:00 UTC cutoff. Its 2,652 verified snapshot envelopes had source digest `4cc77e365fcc04eed51e961e65bd83aaaa61e40a7903ed6730107c2c6719d63b`. The primary measure was three-minute mean absolute displacement error in USD/BTC against zero change and trailing three-minute momentum, paired separately for every fitted model. The same procedure covered all ten horizons. This retrospective comparison is separate from the prospective Phase 8 evaluation.

Each panel used every UTC minute in the stated interval, inclusive, with one hour of input lookback and a new chart tracker per panel. The eight earlier panels supplied 2,820 decision minutes. The normal chronological split, purge and embargo selected training, calibration and internal test periods within that schedule. The external panel comprised 360 later minutes on October 10.

| Role                     | 2026 UTC date | First–last decision (UTC) |
| ------------------------ | ------------- | ------------------------- |
| Earlier panels           | September 15  | 02:00–07:59               |
|                          | September 16  | 03:00–08:59               |
|                          | September 17  | 09:00–14:59               |
|                          | September 18  | 00:00–05:59               |
|                          | September 19  | 00:00–05:59               |
|                          | October 3     | 19:00–23:59               |
|                          | October 4     | 18:00–23:59               |
|                          | October 5     | 00:00–05:59               |
| External historical test | October 10    | 03:00–08:59               |

The split retained 1,635 development minutes on five UTC dates, 525 calibration minutes on three dates and 570 internal test minutes on two dates. It purged 90 minutes at the boundaries. All 360 external decisions had matured endpoints and both baselines at every horizon. The table reports external MAE in USD/BTC for two prespecified models. Each model has its own matched zero-change and momentum errors because its coverage can differ.

|   Horizon | Chart pairs | Chart only | Zero change |  Momentum | Indicator/pressure pairs | Indicator/pressure | Zero change |  Momentum |
| --------: | ----------: | ---------: | ----------: | --------: | -----------------------: | -----------------: | ----------: | --------: |
|      15 s |         244 |       7.22 |        4.38 |      4.72 |                      360 |              10.31 |        4.34 |      4.69 |
|      30 s |         244 |      11.65 |        5.58 |      6.70 |                      360 |              13.83 |        5.64 |      6.74 |
|     1 min |         274 |      12.87 |        8.65 |     10.56 |                      360 |              16.88 |        8.57 |     10.73 |
|     2 min |         274 |      19.15 |       13.12 |     18.26 |                      360 |              15.84 |       12.70 |     17.87 |
| **3 min** |      **51** |  **23.43** |   **15.88** | **22.53** |                  **360** |          **20.49** |   **15.33** | **23.10** |
|     5 min |          51 |      30.13 |       21.30 |     31.47 |                      360 |              27.82 |       19.94 |     34.28 |
|     6 min |          51 |      38.58 |       22.39 |     34.40 |                      360 |              67.92 |       22.53 |     39.83 |
|     9 min |          51 |      49.18 |       26.45 |     46.05 |                      360 |              38.53 |       28.32 |     55.51 |
|    12 min |          51 |      47.15 |       31.24 |     59.35 |                      360 |              60.66 |       33.96 |     71.68 |
|    15 min |          51 |      74.87 |       35.84 |     70.00 |                      360 |              95.88 |       38.34 |     87.11 |

At three minutes the base fit used 39 separated observations on five dates. Its chart folds produced 37 earlier out-of-fold predictions. Zero qualified for combined confirmation after checking input coverage and conflicts. The combined model requires eight separated examples across two dates and contributions from two forward folds. The pressure-only fit had zero eligible training rows. The indicator/pressure model's calibration mask had nine separated outcomes (one down, zero unchanged, eight up). Calibration requires twelve and at least three per class. The boosted-tree comparator also fell below its development floor of 48 separated observations across six dates.

The other seven fitted variants removed structure, patterns, pressure, or one of four pattern families. The report includes their matched baselines, support, calibration and quantile scores. The 360 holdout minutes span six hours on one date. Adjacent decisions and horizons share prices. This study measures historical displacement error. It supplies no prospective skill or probability-calibration estimate.

**Reproducibility.** The verified development dataset ID is `feba922a0721d38a6b5c10b9712c2c1d7a5aac6e3e50bf00687dee012584c39f`. Refitting all ten cohorts from the 28,200 archived development feature/label pairs reproduced all 90 supported fit IDs and the internal scores. An independent reader checked the six export hashes, rebuilt the 3,600 combined forecast records from issue-time inputs, and reproduced external comparison counts and MAEs from the recorded predictions. The registration SHA-256 is `859ba5e165add25f2c03623de6ca39b4cb21eebd4a4d097148f5faf851ed374d` and the completed `comparison/report.json` SHA-256 is `cbdc3a3d283ae99de8f04e98b5b291331d907816a8cfc93aa40e92e8de7fc544`. Each foundation manifest also includes a working-source fingerprint. Rebuilding a panel from a different working tree can change its manifest ID.

To reproduce, build one foundation panel for each date above with `pnpm research:market-foundation --start START --end END --as-of 2026-11-30T00:00:00Z --max-sequence 12418 --database DATABASE --output NEW_PANEL`. Use the pinned SQLite copy for both commands. The completed local study uses the following panel names.

```powershell
$study = 'test-artifacts/v2-phase5b-historical'
$panels = 'sep15','sep16','sep17','sep18','sep19','oct03','oct04','oct05' | ForEach-Object { Join-Path $study $_ }
pnpm research:directional-learning @panels --holdout "$study/oct10" --label-database "$study/bitcoin-research.db" --output "$study/comparison-repeat"
```

## Phase 5 directional learning · November 30, 2026

**Historical result.** No learned directional artifact qualified at any of the ten horizons. The September 15 development hour contained 60 decision times in four UTC blocks. Applying the common label-vintage protection and embargo purged 45 rows per horizon and left the final 15 for internal scoring, with zero independent development or calibration rows. The November 4 panel again had 60 decisions per horizon and zero eligible endpoints. These results apply to the specified grids. Other hours in the archive were outside this experiment.

The external check used September 16, 01:00–01:59 UTC, the same hour on the day after the development panel. This window was fixed before inspecting its outcomes. Every horizon had 60 matched frozen baseline forecasts, 60 matured endpoints and 60 complete BRTI paths in each September hour. The formal holdout therefore has 600 endpoint scores per baseline across **60 distinct decision times**. The learned model issued zero calls. Its accuracy, probability calibration, comparative gain and interval coverage are unmeasured. The table gives external mean absolute endpoint displacement error in USD/BTC. Momentum had lower error at 15 seconds and higher error at the other nine horizons.

| Horizon | Paired decisions | Zero change | Three-minute momentum |
| ------: | ---------------: | ----------: | --------------------: |
|    15 s |               60 |       16.21 |                 15.95 |
|    30 s |               60 |       20.04 |                 21.18 |
|   1 min |               60 |       30.91 |                 35.14 |
|   2 min |               60 |       45.10 |                 49.60 |
|   3 min |               60 |       51.91 |                 59.42 |
|   5 min |               60 |       76.63 |                107.74 |
|   6 min |               60 |       86.40 |                127.50 |
|   9 min |               60 |      102.93 |                200.01 |
|  12 min |               60 |      117.73 |                264.74 |
|  15 min |               60 |      127.69 |                318.10 |

**Sampling and fit.** All horizons use the same chronological split of scheduled 15-minute UTC blocks, approximately 60/20/20 for development, calibration and test. Remove earlier blocks if a decision's maximum 15-minute outcome window plus ten-minute revision allowance and 15-minute embargo reaches the next split. A later actual label-availability time extends protection. Select separated observations within fit periods. A base fit requires at least 12 separated examples on three UTC dates. Forward chart predictions use three expanding-window folds and require eight separated training observations on two dates. Confirmation learns residual displacement, magnitude and class logits from earlier out-of-fold predictions. At least two qualifying forward folds must contribute. Class calibration uses a later block with at least 12 separated observations, two dates and three observations of each class on the same availability mask. These are engineering support floors. A powered efficacy or promotion decision remains a Phase 8 requirement. [Split implementation](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalFolds.utils.js) · [Trainer](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalTraining.utils.js)

**Comparisons.** Compare regularized linear displacement and magnitude, pinball regression at 0.1/0.5/0.9, and multinomial logistic direction heads. Training-only means, scales, missing indicators, bounded standardized features and L2 slope shrinkage are frozen into each fit. Per-mask temperature fitting and shrinkage toward smoothed class frequencies use the calibration block. A point forecast can have an unavailable probability. Candidate reports include chart-only, indicators and pressure, pressure-only, chart plus learned confirmation, and removal of each major feature group and each of the four pattern families. The report preserves overall and paired coverage, baseline errors, direction, multiclass Brier/log loss, reliability counts, pinball loss, empirical interval coverage and width where available. Descriptive formation cells use the first observed issue per stable ID and horizon, with geometry band, timeframe, regime, confirmation, movement, censoring and conditional time to event. [Numerical fits](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalModels.utils.js) · [Scoring and formation archive](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalEvaluation.utils.js)

The fixed-budget gradient-boosted stump comparator first requires 48 separated development examples on six dates and chart-only out-of-fold MAE at least as high as matched momentum MAE. Neither September development support nor a measured simpler-model limitation warranted a library trial. LightGBM, XGBoost and CatBoost were deferred. No Python runtime, conversion layer or new model dependency is required. [Boosting comparator](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalBoosting.utils.js)

**Reproduction.** Start with the [frozen Phase 1 panels](#reproducing-the-two-panels). The commands below use the same local archive cutoff and sequence. Choose fresh output directory names for additional runs. Archive access is read-only. Omitting `--label-database` retains the separately verified endpoints and censors second-by-second paths. A Phase 1 manifest also fingerprints the implementation, so recreating the September 16 export from a later working tree can change its manifest ID even with identical input files. The final output digests are recorded in [State](STATE.md).

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
pnpm research:market-foundation --start 2026-09-16T01:00:00Z --end 2026-09-16T01:59:00Z --as-of 2026-11-30T00:00:00Z --max-sequence 12418 --output test-artifacts/v2-phase5-next-day
pnpm research:directional-learning test-artifacts/v2-phase1-covered --holdout test-artifacts/v2-phase5-next-day --label-database data/bitcoin-research.db --output test-artifacts/v2-phase5-verified
pnpm research:directional-learning test-artifacts/v2-phase1-empty --output test-artifacts/v2-phase5-empty-verified
```

The historical panel tests coverage and denominators. Separate synthetic workflows exercise reproducible fitting and scoring where adequate class, date and feature support can be controlled, including sign reversals against recent price movement and later changes to holdout outcomes. Sparse-event probabilities, forecast timing, synchronized cross-venue effects and a joint price process lacked independent validation at this checkpoint. Adjacent horizons and repeated formation observations share prices. This experiment yields no estimate of trading profitability.

## Phase 4B recorded absorption responses

The [recording study](../../scripts/research/absorptionResponses.mjs) runs the frozen Phase 4B policy on native Coinbase BTC-USD executions and heartbeats, observed Bybit BTCUSDT trades and separately recorded official BRTI readings. It accepts completed recording directories, verifies their native manifests and hashes the raw files. Coinbase and Kalshi normalizations must reproduce. Each UTC minute issues a 30-second window per venue using the same tape checks as technical confirmation. After freezing all decisions, the study joins the BRTI anchor known at each decision to the exact BRTI second one minute later. A label matures ten minutes after that second.

The first grid covered December 1 at 01:43–01:54 UTC. Both venue recorders finished. The all-market Kalshi recorder closed with an incomplete manifest after 398,403 records, and replay rejected that input directory. A separate audit of the two completed venue archives found 12 measured noncandidate windows per venue and zero BRTI outcomes. The original files, schedule and `venue-report/` are retained in `test-artifacts/v2-phase4b-20261201T014108Z`. The SHA-256 of the 24 venue-only observation rows is `7d36212ecc0b5e050005964294cf40452983cbbfcd2bed2d448303d593c84b48`.

At 01:56:15 UTC a second schedule was fixed for **12 consecutive UTC minutes from 01:58 through 02:09**, with a final revision cutoff of 02:20 UTC. The decisions correspond to 7:58–8:09 p.m. Central on November 30. This run used the BRTI-only recording option. Both grids used the same absorption and label rules.

**One bearish Bybit absorption candidate was scored.** At 02:05 UTC, net aggressive buying was 23.711 BTC. Buy-side imbalance was +0.578 and +0.672 in the two halves of the 30-second window, while the venue price fell 0.537 bps. BRTI rose from $59,503.24 at 02:04:59 to $59,542.83 at the exact 02:06:00 endpoint. The forward log return was +6.651 bps, giving a direction-adjusted return of **−6.651 bps**, against the candidate.

| Venue and flow quality     | Scheduled | Eligible windows | Scored candidates | Noncandidate controls, BRTI up / down / flat | Excluded     |
| -------------------------- | --------: | ---------------: | ----------------: | -------------------------------------------- | ------------ |
| Coinbase BTC-USD, verified |        12 |               12 |                 0 | 7 / 5 / 0                                    | 0            |
| Bybit BTCUSDT, observed    |        12 |               11 |                 1 | 5 / 5 / 0                                    | 1 stale tape |

All 12 distinct BRTI endpoints matured. The venues share the same decision minutes and index labels. This closes the first recorded candidate-response measurement. Predictive value and comparison with matched baselines require independent periods containing more candidates.

Two complete replays produced identical `report.json` and `observations.jsonl` files. Their SHA-256 values are `a33eabbc643852543896961fca6d20e2ed4dfbc793f6b8ac705bbdf0bf5646d6` and `7807b15eafc835f810642562e714b45af7a75d5fce8da8e0fd98aa224cff07bb` respectively. The frozen decision digest was `509584cf6325e61ead1b84e9c000ce015917faeb37aeb86bfe8b196aacb57e79`. A separate read of the three raw recordings reproduced their file hashes, all 23 measured tape windows and the candidate's BRTI return.

```powershell
$recording = 'test-artifacts/v2-phase4b-20261201T015615Z'
$env:pnpm_config_verify_deps_before_run = 'warn'
$output = Join-Path $recording ('replay-' + [guid]::NewGuid().ToString('N'))
pnpm research:absorption --directory $recording --start 2026-12-01T01:58:00Z --end 2026-12-01T02:09:00Z --as-of 2026-12-01T02:20:00Z --output $output
```

Use a new output directory for each replay. `report.json` identifies source digests, decision times, policy, denominators and the digest of `observations.jsonl`. Each audit row gives the venue window, flow quality, signed BTC, both half-window imbalances, venue price change, candidate direction or exclusion, and available BRTI prices and clocks. Positive direction-adjusted log return means BRTI moved with the nominated absorption direction. A missing return carries its reason.

For another cohort, choose the UTC grid before observing outcomes. Start the [Coinbase recorder](../../scripts/capture-spot.mjs) in `coinbase-spot`, the [Bybit recorder](../../scripts/capture-market-foundation.mjs) with `--source bybit-btcusdt` in `market-raw`, and the [Kalshi recorder](../../scripts/capture-kalshi.mjs) with `--reference-only` in `kalshi-market` under a fresh parent directory. Run them concurrently with bounded durations. Allow at least 30 seconds plus a fresh boundary trade and, for Coinbase, an earlier heartbeat before the first decision. Keep the index recorder running through the last revision cutoff. Set `KALSHI_RATE_LIMIT_DATABASE_URL` to a separate file in the run directory. Use recordings bounded to the study period because the offline replay retains projected market observations in memory. It can also read a single venue and retains missing-source counts.

## Phase 4 confirmation replay · November 30, 2026

The [confirmation verifier](../../scripts/research/verify-technical-confirmation.mjs) compares every complete issued decision three ways. It reads the archived snapshot, rebuilds that decision from its isolated receipt prefix, and replays the union of retained market receipts through the same decision. This time the reconstruction includes every venue and receipt-only book baseline. SHA-256 and byte counts bind the inputs to the Phase 1 manifest. The original Phase 3 verifier still reproduces both hashes recorded below. A v1 export may omit original messages behind an exclusion counter. A disagreement between the archived and reconstructed confirmation fails verification.

The September 15 hour contains 7,139 distinct BRTI receipt objects and 40 Coinbase quote receipts. The quotes lack the executions and heartbeat proof required for flow. Neither venue supplies an eligible 30-second absorption window. All 60 exact one-minute BRTI endpoints matured. The November 4 hour has no retained market receipts or eligible endpoints. Both panels therefore have **zero scored absorption candidates**. The [recorded absorption study](#phase-4b-recorded-absorption-responses) uses a separate grid and original venue executions.

| Frozen panel              | Decision cutoffs | Cutoffs with hypotheses | Distinct formations | SHA-256 over ordered confirmation decision hashes                  |
| ------------------------- | ---------------: | ----------------------: | ------------------: | ------------------------------------------------------------------ |
| September 15 covered hour |               60 |                      60 |                 255 | `eaeb478267eadd5549db2968505a8680f6c7c9d622a8b1935d185769d5635c10` |
| November 4 empty hour     |               60 |                       0 |                   0 | `30ea5c7c936e4a0ff2351ae34169ad50357b73ff357ecc97fbe992995c4842cd` |

Across the covered decisions, 49 regime assessments were corroborated, 76 abstained, 45 were unconfirmed and 190 were directionless. Formation assessments comprised 20 corroborated, 145 abstained, 23 unconfirmed, 352 directionless and 249 closed. Each active formation can appear at multiple cutoffs. There were 88 observations of RSI divergence across 47 distinct pivot pairs. On the one-minute chart the MACD histogram showed fading bullish momentum at 19 decisions and fading bearish momentum at seven. These are frequencies of observable states in one hour. No predictive accuracy or confidence interval follows from them.

The [evaluation policy](../../src/features/ForecastResearch/features/EventDatasets/utils/absorptionEvaluation.utils.js) joins one 30-second venue window per decision to the separately matured BRTI endpoint 60 seconds later, with the Phase 1 ten-minute revision allowance. Only the index anchor and index endpoint enter its log return. Report counts per venue and flow quality, candidate direction, with/against/unchanged responses, missing labels, noncandidate controls and coverage exclusions. Report mean direction-adjusted log return in bps when candidates have labels. These are overlapping grid observations. Estimating an incremental effect requires independent periods, paired baselines and the chronological validation protocol.

Run both commands from the repository root against the frozen exports. They read local files and print the digest, source inventory, per-interval feature coverage, hypothesis statuses and absorption denominators.

```powershell
node --import tsx scripts/research/verify-technical-confirmation.mjs test-artifacts/v2-phase1-covered
node --import tsx scripts/research/verify-technical-confirmation.mjs test-artifacts/v2-phase1-empty
```

The [technical suites](../../src/features/Forecasting/features/TechnicalForecast/__tests__) exercise parity with the existing chart, RSI divergence clocks, causal ranks, flow and book resets, qualified quiet windows, event-only futures observations, contradictory evidence, neutral formations and closing invalidation levels. The [absorption tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/AbsorptionResponses/EvaluateAbsorptionResponses.test.js) include an end-to-end export with sustained selling at a stable venue price. Changing only the later BRTI endpoint reverses the measured response while preserving the full confirmation digest. Additional fixtures retain flat, adverse, missing and immature endpoints.

## Phase 3 chart-pattern replay · November 30, 2026

The verifier runs three independent trackers on the same pinned UTC decision grid. One observes the archived snapshots, one observes snapshots rebuilt from each isolated receipt prefix, and one replays all retained receipts through each cutoff. Each serialized decision, including transition history and overlap membership, matched across all three runs. Phase 2 also reproduced both of its original hashes after sharing its closed-bar preparation with Phase 3. The verifier checks the Phase 1 manifest identity and the market input's byte count and digest. [Shared replay](../../scripts/research/verify-market-panel.mjs) · [Pattern verifier](../../scripts/research/verify-chart-patterns.mjs)

| BRTI input panel          | Decisions | Decisions with formations | Distinct formation IDs | SHA-256 over the ordered decision hashes                           |
| ------------------------- | --------: | ------------------------: | ---------------------: | ------------------------------------------------------------------ |
| September 15 covered hour |        60 |                        60 |                    255 | `a11a264b5ac16bf0a9753b9709feec4a40a05b5fda9c6248fcd612dc1b773e30` |
| November 4 empty hour     |        60 |                         0 |                      0 | `69e38f7cfd15385a10913b5dc2516c8ff25a914fb68d4479fd50f2756d304153` |

The covered hour used 7,139 distinct retained receipt objects. Its 24 observed types contributed 72 IDs on 5s bars, 66 on 15s, 57 on 30s, 38 on 1m, 15 on 3m and 7 on 5m. No 15m or 1h formation qualified. The last state per ID was expired for 115, invalidated for 98, failed after confirmation for 36, formed for five and confirmed for one. The tracker recorded 117 closing confirmations, 13 advances in geometry stage and five ambiguous two-edge observations. At 24 decisions at least one overlap group contained opposing biases. The empty panel retained the coverage reason for every interval.

The [four pattern suites](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Patterns) cover the full catalog with synthetic source data, including flags, pennants, wedges, triple extrema, shoulders and failed continuations absent from the covered hour. They exercise expected and mirrored shapes, near misses, provisional swings, delayed or amended receipts, the same-bar confirmation boundary, sampled decisions that skip several closes, expiry and cross-timeframe dependence. The historic decision grid samples once per minute. Short-lived shapes between observations may never be nominated. Repeated cutoffs and multiple timeframes reuse the same prices, and the six formations still open at panel end have incomplete lifecycles. These counts measure observable geometry on one covered hour. Estimating accuracy or objective-hit probability requires independently matured path labels and the chronological evaluation described below.

Run from the checkout root. Default operation reads the exports and prints aggregate counts and the digest. Add `--output NEW.jsonl` to retain each decision after verification. The output path must be new. No live feed or research database is needed.

```powershell
node --import tsx scripts/research/verify-chart-patterns.mjs test-artifacts/v2-phase1-covered
node --import tsx scripts/research/verify-chart-patterns.mjs test-artifacts/v2-phase1-empty
```

## Phase 2 market structure replay · November 30, 2026

The two pinned Phase 1 exports supply 120 UTC decision cutoffs for replay comparisons, 60 in each panel. The cutoffs within each hour share market history. For each cutoff the [offline verifier](../../scripts/research/verify-market-structure.mjs) analyzes the archived BRTI market snapshot. It reconstructs the same cutoff twice with the Phase 1 projector, first from that snapshot's receipt slice and then from the union of retained BRTI observations through the panel's final decision. The full serialized structure result must have the same digest in all three cases. This exercises later receipt availability and rolling lookbacks. Synthetic amendment tests exercise revisions explicitly. The verifier checks the manifest identity and the market snapshot file's SHA-256 and byte count. It reads the exported market inputs locally.

```powershell
node --import tsx scripts/research/verify-market-structure.mjs test-artifacts/v2-phase1-covered test-artifacts/v2-phase1-empty
```

All 120 decisions matched across the three reconstructions. The verifier hashes each serialized result and then hashes their ordered, newline-separated hex digests.

| Phase 1 panel             | Phase 2 structure SHA-256                                          |
| ------------------------- | ------------------------------------------------------------------ |
| September 15 covered hour | `237bbc92c13a94e44d397bf6cb137dea0ec4f33feacc4adbea0d06c9df59b189` |
| November 4 empty hour     | `46110b44be7f4ce4ca0465e067bc9af11a604dfa562da8945897e3cdade75b7d` |

On the covered one-minute series, 40 of the 60 decisions had conflicting evidence. The engine also reported two strong bullish, 15 weak bullish and three weak bearish regimes. Concurrent descriptors included 20 consolidations, ten breakouts and four breakdowns. These are counts of as-of descriptions on the fixed grid. They do not count independent trading opportunities.

The September 15 panel has 7,139 distinct retained BRTI receipt objects. At all 60 cutoffs the 5s, 15s, 30s, 1m, 3m and 5m intervals had a warmed seven-bar regime, a confirmed pivot and a zone. The 15m series supplied at least one closed bar at every cutoff but could not warm seven bars. No 1h bar qualified. At minute boundaries the Phase 2 publication grace can select the preceding complete bar; each result records its actual end time. Phase 1's current-bucket coverage table uses the bucket due at the cutoff. The November 4 panel contained zero BRTI receipts and produced eight unavailable timeframes and empty context at every cutoff.

The automated fixtures separately cover mirrored trends and reversals, flat and ranging states, equal extrema, tentative pivots that fail, late proof, independent and parallel line fits, wick-only crossings, retests, failed breaks, conflicting timeframes, ambiguous OHLC order, gapped warmup, amended receipts and contract-field mutations. Execution-stream isolation and an eight-hour native-minute fixture cover paths absent from the historical sample. Each descriptive label may coexist with others. Frequencies across overlapping snapshots measure feature availability and behavior. Forecast skill and prospective event probabilities remain unmeasured. [Feature tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__) · [Frozen policy](FEATURES.md)

## Phase 1 measured baseline report · November 30, 2026

### Phase 1A replay and inventory verification

A synthetic raw Kalshi capture passed through the market-foundation command twice. At the scheduled cutoff, each export retained exchange sequence `42`, connection `7` and recording ordinal `2`, and the inventory dated the preceding stale-feed status by its receipt. The two exports were byte-identical. Both original Phase 1 panels also passed their manifest and individual file checksums. The [capture tests](../../src/features/MarketData/features/MarketFeeds/__tests__/KalshiIngestion/RecordKalshiMarket.test.js) cover sequence resets after reconnect, unknown sequences in older captures and REST history. The [inventory tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/MarketInventory/InventoryMarketArchives.test.js) cover saved collector snapshots, dated feed and read failures, and recorded or unknown retention.

### Historical baseline results

The Phase 1 run used the local SQLite archive through November 30 at 00:00 UTC and evidence sequence 12,418. It covered 9,458 evidence records and 2,652 saved input envelopes. The default Coinbase, Kalshi and V2 raw recording directories were absent. No remote research database was configured. These measurements describe historical captures on this checkout. Live deployment, prospective accuracy and cross-venue continuity remain unmeasured.

The machine-readable inventory has 149 rows. The counts below are stored appearances across overlapping histories. Daily distinct slots and unobserved interior slots are available for fixed-cadence observations in `quality.json`. An interior gap in a local capture cannot establish a provider outage.

| Source and interval                                            | UTC dates with observations |              Archived appearances | Receipt eligibility                                                                               |
| -------------------------------------------------------------- | --------------------------- | --------------------------------: | ------------------------------------------------------------------------------------------------- |
| BRTI, canonical second, WebSocket                              | 7 dates, Sep 15–Oct 10      |                4,045,803 accepted | Per-message receipt. Another 146,754 failed a reference or clock check.                           |
| BRTI, canonical second, regular REST                           | 14 dates, Sep 14–Nov 4      |                4,600,371 accepted | Available at the batch receipt.                                                                   |
| BRTI, canonical second, REST history seed                      | 9 dates, Sep 14–Oct 10      |                  529,875 accepted | Available after the seed batch arrived.                                                           |
| Coinbase, event-time BTC-USD quote                             | 10 dates, Sep 15–Nov 4      |                    1,350 accepted | Quote and receipt clock verified. A further 1,302 failed quote or clock validation.               |
| Coinbase, native 1-minute OHLCV                                | 15 dates, Sep 14–Nov 4      |                  476,460 excluded | Batch receipt absent.                                                                             |
| Coinbase and Bybit, trade flow, depth or liquidation snapshots | 12 dates, Sep 15–Nov 4      | 2,652 per recorded aggregate type | Aggregates lack the original executions, book frames or liquidation frames needed for raw replay. |
| Bybit, ticker and open interest                                | 12 dates, Sep 15–Nov 4      |          2,641 per field excluded | Individual ticker receipt absent.                                                                 |

### Settlement on the archived contract schedule

The archive identified 699 contracts and 3,495 scheduled checkpoints. There were 96 missing checkpoints and 466 with a capture only outside the five-second grace. The other 2,933 had an issued production estimate. Official labels covered 3,385 scheduled rows, including rows without calls. Five issued forecasts lacked a verified outcome, leaving 2,928 scored production forecasts. The panel retains requested time, actual cutoff, issue time, latency, source, available probabilities, missing reasons and label identity. Every comparison below uses each pair's intersection.

| Paired metric                                                       | Same timestamps | Overlapping-window groups with support | First baseline | Second baseline |
| ------------------------------------------------------------------- | --------------: | -------------------------------------: | -------------: | --------------: |
| Hard-call accuracy, current-side / issued production                |           2,844 |                                    652 |         79.50% |          79.47% |
| Accuracy, equal weight per group, current-side / issued production  |           2,844 |                                    652 |         79.03% |          78.90% |
| Brier score, zero-drift / issued production                         |           2,512 |                                    572 |        0.14029 |         0.14118 |
| Brier score, equal weight per group, zero-drift / issued production |           2,512 |                                    572 |        0.14262 |         0.14346 |

| Minutes before close | Scheduled | Issued production | Scored production | Scored current-side | Scored zero-drift |
| -------------------: | --------: | ----------------: | ----------------: | ------------------: | ----------------: |
|                   12 |       699 |               589 |               587 |                 575 |               501 |
|                    9 |       699 |               586 |               585 |                 569 |               502 |
|                    6 |       699 |               579 |               578 |                 561 |               499 |
|                    3 |       699 |               592 |               591 |                 571 |               508 |
|                    1 |       699 |               587 |               587 |                 568 |               502 |

Current-side uses a fresh, receipt-verified official reference, the cent comparator and YES equality. An undocumented exact-half-cent rule withholds the call. Current-side contributes hard-call accuracy. For probabilistic models, an issued 0.5 contributes to probability scores and abstains on the hard call. Log loss clips at `1e-6` and `1 − 1e-6`. Zero-drift uses the contemporaneous settlement-only variant after its saved input, model version and output reproduce. The production comparator always uses the issued probability. Of 2,650 referenced checkpoint snapshots, 2,613 reproduced, 26 were marked unreplayable at capture and 11 differed on replay. The JSON includes coverage, version and application status, calibration support, per-checkpoint and group-weighted metrics. Neighboring contract windows may remain serially dependent. These descriptive results provide no confidence bound or promotion evidence. [Settlement scoring](../../src/features/ForecastResearch/features/EventDatasets/utils/settlementBenchmarks.utils.js)

### Movement on an independent UTC grid

The first grid ran every minute from November 4 at 00:00 through 00:59 UTC, the first hour on the last archive date. All 60 decisions lacked an eligible BRTI anchor. The local November 4 history begins later in the day. At all ten horizons, both issued-call and scored counts were zero. The benchmark returns null for losses without observations.

The coverage example uses September 15 at 01:00 through 01:59 UTC, the first full UTC hour after timestamped BRTI WebSocket coverage began. The grid uses no contract schedule. Its input archive was historically assembled during contract-triggered captures, which limits generalization to other periods. All 60 decisions had a fresh index anchor and an observable three-minute lookback. All ten exact endpoint cohorts matured. The price-to-price span runs from the actual anchor event to the scheduled endpoint, so it may exceed the requested horizon by up to five seconds. The two predictors share the anchor and endpoint. The table reports mean absolute displacement error in USD/BTC.

| Horizon | Matched rows | Zero change | Three-minute momentum |
| ------: | -----------: | ----------: | --------------------: |
|    15 s |           60 |       12.68 |                 13.83 |
|    30 s |           60 |       19.34 |                 22.74 |
|   1 min |           60 |       26.39 |                 32.64 |
|   2 min |           60 |       39.19 |                 56.35 |
|   3 min |           60 |       46.31 |                 78.55 |
|   5 min |           60 |       56.95 |                103.71 |
|   6 min |           60 |       56.46 |                116.90 |
|   9 min |           60 |       57.67 |                164.81 |
|  12 min |           60 |       65.86 |                215.11 |
|  15 min |           60 |       68.39 |                263.71 |

These 600 rows reuse 60 decision minutes and overlapping future windows within one hour. Existing archived 15/60/180-second contract-triggered labels remain separately identifiable. Phase 1 creates its own labels from timestamped underlying observations at each required horizon. Neither this coverage example nor the empty grid estimates out-of-sample forecasting performance.

At these minute-aligned decision times, the BRTI bar ending at that instant still awaited its closing second. None of the 60 decisions had a complete latest 5s, 15s, 30s or 1m bar. The most recently closed 3m, 5m and 15m bars were complete at 40, 48 and 56 decisions respectively. No decision had a complete latest 1h bar. The movement benchmarks require price endpoints, so their eligibility can exceed bar warmup eligibility.

### Reproducing the two panels

From this checkout, use Node with `node:sqlite`, the same offline archive and its pinned sequence. The output parent must exist. Omit `--output` to compute the same hashes without writing the artifacts. Each output directory must be new.

```powershell
$common = @('--as-of', '2026-11-30T00:00:00Z', '--max-sequence', '12418')
pnpm research:market-foundation --start 2026-09-15T01:00:00Z --end 2026-09-15T01:59:00Z @common --output test-artifacts/v2-phase1-covered
pnpm research:market-foundation --start 2026-11-04T00:00:00Z --end 2026-11-04T00:59:00Z @common --output test-artifacts/v2-phase1-empty
```

`quality.json` contains the per-source, date, interval, clock-provenance and gap inventory, bar warmup for each construction, directional attrition and all settlement comparisons. `manifest.json` binds the report and row files. A fresh export with identical inputs and implementation should reproduce the hashes. The standalone recorder also supports a bounded explicit capture of Bybit public frames or Coinbase minute responses, with live snapshot projection available via `--snapshot`. These captures are optional and the two measured runs use only saved evidence. [Offline command](../../scripts/research/market-foundation.mjs) · [Capture command](../../scripts/capture-market-foundation.mjs)

| Frozen identity                        | SHA-256                                                            |
| -------------------------------------- | ------------------------------------------------------------------ |
| September 15 covered dataset           | `26743a81c801c228b6d71f56699a3e0707e022414428eb82ca96cab2caeb453d` |
| November 4 empty directional dataset   | `24a2372697e6b217da0a0700b7357a16dc8343549cf2bcec898cc456c479db76` |
| Selected input-snapshot source         | `4cc77e365fcc04eed51e961e65bd83aaaa61e40a7903ed6730107c2c6719d63b` |
| Settlement evidence and replay results | `0c122ab32c4a25361c15146de33b1abd4e9929782a2c9a450c2a366361978f30` |

## Phase 0 evidence and limits

Phase 0 inspected source, tests and an existing local SQLite archive. The new directional engine, V2 datasets, evaluation runs and promotion criteria have no measured results yet. The executable regression checks for this documentation checkpoint are recorded in [STATE.md](STATE.md). Passing those checks establishes implementation behavior on fixtures. It does not measure price predictability.

Inventory on November 30, 2026 covers the Documents checkout's local `data/bitcoin-research.db`. It does not establish what a running service has loaded, what a remote archive contains or whether a saved row meets Phase 1 inclusion rules. The file was 1,892,597,760 bytes, with no adjacent WAL at inspection. The largest saved evidence sequence was 12,418. Evidence record times span September 10 through November 4, 2026 UTC.

| Stored item                                     |       Count | Scope                                                                                                                                          |
| ----------------------------------------------- | ----------: | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Evidence events                                 |       9,458 | 4,065 decisions, 1,145 observations, 4,036 outcomes, 212 restored. The raw outcome rows span 694 distinct non-null tickers, before validation. |
| Forecast snapshots                              |         126 | Journal archive rows                                                                                                                           |
| Research input snapshots                        |       2,652 | Saved contract-scoped replay envelopes. Validate the versions, timing flags and per-source coverage of each snapshot.                          |
| Research forward labels                         |       7,953 | 2,651 distinct capture IDs have a label record. Counts include explicit missing observations.                                                  |
| Model artifacts / activation rows / retirements | 71 / 0 / 44 | Stored research artifacts and history. Do not infer global deployment state from a local archive.                                              |
| Challenger trials / pattern paper observations  |     0 / 772 | Trial records and paper observations have different units from forecast samples.                                                               |

| Future BRTI horizon | Observed | Explicitly missing |
| ------------------- | -------: | -----------------: |
| 15 seconds          |    2,446 |                205 |
| 60 seconds          |    2,439 |                212 |
| 180 seconds         |    2,423 |                228 |

The existing label builder uses the first whole second **at or after** the requested end timestamp. It requires an exact BRTI reading at that second and records the starting reference's price, calculation time and receipt time. A valid reference with a missing future sample can wait ten minutes. Displacement is relative to the observed reference, whose age can make the effective price-to-price span longer than the requested horizon. Preserve these fields and impose an explicit maximum reference age. Only these three forward horizons appear in this table. Endpoint labels alone cannot resolve intervening touches, invalidations or the order of two hits. [Forward label builder](../../src/features/ForecastResearch/features/EvidenceCollection/utils/researchForwardLabels.utils.js)

To reproduce the inventory, run this **read-only** PowerShell command at the root of the audited checkout. It uses Python's standard SQLite driver and does not run application migrations. Use a consistent offline copy of a changing database for reproducible comparisons. The aggregate queries print no raw payloads.

```powershell
@"
from pathlib import Path
import sqlite3

archive = Path('data/bitcoin-research.db').resolve()
db = sqlite3.connect(archive.as_uri() + '?mode=ro', uri=True)
try:
    db.execute('PRAGMA query_only=ON')
    db.execute('BEGIN')
    print('bytes', archive.stat().st_size)
    for table in ('evidence_events', 'forecast_snapshots', 'research_input_snapshots',
                  'research_forward_labels', 'model_artifacts', 'model_activations',
                  'model_retirements', 'challenger_trials', 'pattern_paper_observations'):
        print(table, db.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0])
    queries = [
        "SELECT MAX(sequence), datetime(MIN(recorded_at)/1000,'unixepoch'), datetime(MAX(recorded_at)/1000,'unixepoch') FROM evidence_events",
        "SELECT json_extract(payload,'$.event'), COUNT(*) FROM evidence_events GROUP BY 1",
        "SELECT COUNT(DISTINCT json_extract(payload,'$.kalshiMarket.ticker')) FROM evidence_events WHERE json_extract(payload,'$.event')='outcome'",
        "SELECT COUNT(DISTINCT snapshot_id) FROM research_forward_labels",
        "SELECT json_extract(payload,'$.horizonSeconds'), json_extract(payload,'$.status'), COUNT(*) FROM research_forward_labels GROUP BY 1,2 ORDER BY 1,2",
    ]
    for query in queries:
        print(db.execute(query).fetchall())
finally:
    db.close()
"@ | python -B -
```

Two frozen metadata fields materially limit what these snapshots can establish. Of 2,652 snapshots, 2,626 passed the capture-time replayability guard and 26 failed it. **Zero** had `timing.receiptTimeVerified = true`. A replayable snapshot can reproduce a calculation despite missing raw flow or incomplete receipt provenance. That aggregate flag leaves open the possibility that a narrower, timestamped set of inputs qualifies. Phase 1 must verify that set independently. The stored expected production records identify `kalshi-brti-derivatives-v2` on 1,604 snapshots and `kalshi-brti-derivatives-v1` on 1,048. Both groups have a null model ID. This describes the recorded incumbent versions in this archive through November 4; the presence of a derivatives policy version does not prove that its pressure adjustment applied on a particular call. [Snapshot timing and capture](../../src/features/ForecastResearch/utils/researchExperiments.utils.js)

Run these two aggregate queries in the same read-only transaction as the inventory above:

```sql
SELECT json_extract(payload, '$.timing.replayable'),
       json_extract(payload, '$.timing.receiptTimeVerified'), COUNT(*)
FROM research_input_snapshots GROUP BY 1, 2;

SELECT json_extract(payload, '$.expectedExperiment.production.modelVersion'),
       json_extract(payload, '$.expectedExperiment.production.modelId'), COUNT(*)
FROM research_input_snapshots GROUP BY 1, 2;
```

## Existing validation machinery

- The event dataset reads verified recording sources, disambiguates by receipt time and stable source order, builds as-of snapshots, and stores official labels and their revisions separately. The existing entry point expects contracts and targets. Reuse the replay clock and source integrity logic behind a market-only projection. Retrospective history observed after a decision cannot establish that the data was available then. [Source adapter](../../src/services/research/eventDatasets/eventDatasetSources.service.js) · [Event dataset](../../src/features/ForecastResearch/features/EventDatasets/utils/eventDataset.utils.js)
- Outcome learning pairs contemporaneous decisions with verified official results and rejects conflicting records. It selects matching baseline version and feed source, groups overlapping windows, deduplicates checkpoints, and assigns total training weight one per group. The full classifier uses regularized logistic regression, training-only standardization, held-out Platt calibration, and chronological 50/25/25 partitions with outcome-publication boundary purges. Current minima of 120/60/60 independent groups are gates for that existing experiment. Full and early candidates can activate in the leased analysis cycle after prospective checks. Keep V2 out of this automatic activation path. [Training and splits](../../src/features/ForecastResearch/features/ModelLearning/utils/training.utils.js) · [Learning service](../../src/services/research/learning.service.js)
- Existing metrics include Brier score, log loss, calibration bins, call accuracy, same-timestamp current-side accuracy, coverage and central 80% interval coverage where recorded. Prospective monitoring distinguishes a used artifact from a baseline fallback. Pattern research compares a combined regularized fit, a baseline control and five leave-one-family-out variants. The target label is the official settlement result. Pattern activation requires an explicit action. [Metrics](../../src/features/ForecastResearch/features/ModelLearning/utils/statistics.utils.js) · [Pattern training](../../src/features/ForecastResearch/features/PatternStudies/utils/patternTraining.utils.js) · [Pattern promotion](../../src/features/ForecastResearch/features/PatternStudies/utils/patternPromotion.utils.js)
- The exploratory directions command compares six frozen settlement-side rules on selected historical release/source versions. It keeps the earliest contract/checkpoint capture, scores grouped contracts, and reserves the final third of groups, purging earlier groups whose outcome was not yet published. Its `momentum3` tie falls back to the **contract** current side. The `forward-pressure` challenger does fit one-minute normalized BRTI return from pressure, then maps its bounded displacement into a settlement probability. Neither supplies V2's independent multi-horizon evaluation. Pattern comparison distinguishes saved holdouts, contemporaneous predictions and paper books. [Directional rules](../../src/features/ForecastResearch/features/ModelLearning/utils/exploratoryDirections.utils.js) · [Challenger training](../../src/features/ForecastResearch/features/ModelLearning/utils/challengerTraining.utils.js) · [Pattern comparison](../../scripts/research/compare-patterns.mjs)

For **later, separately authorized** exploration of this archive snapshot, the existing read-only commands accept a pinned cutoff and sequence. They require Node with `node:sqlite`. Supply the same snapshot copy when reproducing a result. These commands do not produce the Phase 1 benchmark suite. Phase 0 did not run them or adopt old exploratory reports as V2 results.

```powershell
pnpm research:compare-directions --database data/bitcoin-research.db --as-of 2026-11-30T00:00:00Z --max-sequence 12418
pnpm research:compare-patterns --database data/bitcoin-research.db --as-of 2026-11-30T00:00:00Z --max-sequence 12418
```

## Frozen evaluation design for subsequent phases

**Sampling unit and eligibility.** Form the directional sample on a predeclared UTC decision grid or an explicitly versioned sampling schedule independent of target, trade, outcome and model output. Evaluate the market on that grid even without an eligible contract. For settlement, also build a paired panel of actual contracts at 12, 9, 6, 3 and 1 minute before close. Record requested and actual cutoff, production output timestamp and observed latency. An absent checkpoint is an exclusion with a reason. Never substitute a later, better-informed forecast. Report counts by checkpoint and equal-weight checkpoint averages, as well as contract-group-weighted pooled results. Keep dense intrawindow decisions as a separate panel for lead-time analysis.

**Dataset identity.** Freeze feed/source/venue, currency and basis definition, source archive/content digests and sequence cutoff, event/receipt chronology, label revision cutoff, feature and rule versions, code commit, folds, clock convention, seeds, candidate configurations and model hashes. Publish scheduled/eligible/issued/labeled/scored counts, missing inputs and reasons by source, horizon, time period and regime. Keep the production forecast exactly as issued with its version and `modelUsed` or equivalent applied/fallback metadata. Separate any deterministic reconstruction and record replay mismatch. Synthetic and retrospective supplements get separate provenance and eligibility reports. Frozen manifests identify the dataset used for each reported score.

**Observation integrity.** Only admit facts known by the decision cutoff. Verify exchange and ingestion times, source identity, freshness, gaps, revisions, duplicate IDs and clocks. A later receipt, corrected candle, completed candle at a still-open cutoff or later-confirmed swing cannot enter an earlier feature vector. Archive immutable issued forecasts and labels separately. Compare live and replay snapshots at the same as-of time, including outage and restart cases. Preserve source-specific price and quote currency. Any spot-to-BRTI mapping uses only earlier, contemporaneously observable pairs and carries basis uncertainty.

**Targets.** Fix the price series, horizon and time tolerance before fitting. Report signed log return, displacement in USD, absolute move, and up/down/neutral endpoint events with a predeclared tie/deadband convention. Learn any neutral band on training data or freeze an ex ante rule. Touch uses the first observable hit in the interval, while persistence requires the declared dwell time or consecutive observations beyond a level. Define reversal against the pre-existing trend, its required counter-move and confirmation, and breakout against the pre-existing zone, tolerance and holding rule. Freeze these definitions, pattern completion/invalidation/expiry rules and competing-event/tie policy before seeing outcomes. Missing or interval-censored paths stay labeled as such. An OHLC bar touching both levels does not identify the first hit. MFE/MAE, objective reach and time-to-event need sufficient path coverage. The contract outcome uses its official rule version and verified resolution. An observed candle close, endpoint direction and average settlement value have distinct labels.

**Leakage and uncertainty.** Split chronologically by whole contract and intersecting outcome/path windows, also across horizons and non-contract snapshots. Purge any training label whose observation/publication crosses the next fold, including open pattern outcomes. Size an embargo for overlapping horizons and empirically justified dependence, and freeze it before final evaluation. Fit transformations, feature selection, class thresholds and basis/error models on training periods only. Use later validation/calibration blocks for candidate selection, abstention rules and probability calibration. Roll forward through multiple validation periods, then score the frozen selection once on untouched, later data. Report independent contracts, periods, both classes and rare-event counts; estimate paired uncertainty using contiguous time blocks that keep grouped contracts and market dependence intact. Archive the block length/seed. Count repeated lookups, candidates and subgroup tests; predeclare primary comparisons and apply multiplicity control to confirmatory claims.

### Phase 1 benchmarks and Phase 5/8 comparisons

| Comparator                               | Outputs that qualify for scoring                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current winning side                     | Use the price/reference available then and the verified settlement comparator, rounding and tie rule for each contract. Score hard-call accuracy including the exact timestamps where V2 issued a call. This rule supplies no calibrated probability or continuous level. Do not feed its 0/1 calls into log loss as if fitted probabilities. A probabilistic historical frequency baseline, if fitted on training data, is a separate comparator. |
| Existing zero-drift volatility estimator | Reuse the same-cent, known-window, source/version-aware settlement-only variant where reproducible. Score its probability, quoted intervals and average where available. Keep missing or approximate-input cases visible.                                                                                                                                                                                                                          |
| Existing production prediction           | Use frozen probabilities and actual fallback/model status at the same decision time. Report the product served, underlying model-use coverage, version and data source.                                                                                                                                                                                                                                                                            |
| Simple momentum                          | Freeze a causal recent-return lookback, projection across horizons and treatment of zeros (e.g. predeclare a 3-minute log-return extrapolation and exact-zero change). Forecast future price movement independently. To compare settlement, pass its defined coherent paths through the same settlement adapter; absent that mapping, publish only supported directional metrics.                                                                  |
| Zero-change future price                 | Predict the cutoff reference price at each horizon, giving zero displacement. Score endpoint/return MAE. If a degenerate constant path is also evaluated on settlement, label it as deterministic and include observed window readings.                                                                                                                                                                                                            |
| Technical components                     | Evaluate structure/pattern-only, indicator/pressure-only, pressure-only and combined chart-led models. Compare matched data, identical folds and equivalent tuning budgets. Remove structure, patterns, indicator, pressure, individual pattern families and correlated groups in turn. Compare learned confirmation adjustment with frozen chart-only hypotheses. Record supported horizons and failed experiments.                               |

Publish metrics on the intersection where both forecasts have valid labels for paired comparisons. Also publish each model's overall coverage on the same full universe. Requiring full features of every challenger for the headline would hide abstentions and selection bias. Never impute missing probabilities from winners or outcomes. Report forecast-only, fallback-only and full served-system results separately. Compare call accuracy at the same coverage using thresholds selected solely in validation.

### Metrics, slices and evidence of anticipation

- **Endpoint and distribution.** Report future-return and price MAE, settlement-average MAE, expected absolute move error, signed displacement bias, direction accuracy and class balance at each horizon. Use pinball loss for predicted quantiles and report actual central interval coverage alongside mean width; wide intervals can attain high coverage trivially. Evaluate directional and settlement probability Brier scores and log loss separately, with explicit event definitions and documented numerical clipping only for probabilistic outputs. Show count-weighted reliability curves/bin support, calibration error, classwise scores for neutral outcomes and errors by regime.
- **Events.** Report reversal precision/recall, breakout and completion accuracy, class prevalence, confusion counts, false alarms, endpoint versus touch and hold reliability, measured objective versus invalidation, and timing against the horizon. Track failed, invalidated and expired candidates alongside completed patterns. Use minimum sample requirements or pooled/shrunk estimates with uncertainty for sparse patterns. Pattern geometry quality has no probability metric until related to observed outcomes and calibrated.
- **Subsets.** Prespecify near/far signed target margin relative to as-of forecast scale, currently losing-side calls, developing reversals, continuation, unconfirmed versus confirmed formations, futures support versus contradiction, high/low volatility, and disagreement across timeframes. Derive thresholds from training data or fixed domain units. Report counts, coverage, paired uncertainty, wins rescued and losses introduced. Evaluate close-to-target conditions across every checkpoint; avoid averaging late high-accuracy calls into a claim about early forecasting.
- **Lead time.** Use timestamped issued calls on the same sampling schedule with a preregistered decision threshold and persistence requirement. For each candidate episode record first actionable call, first later observed price crossing, first observable pattern confirmation, incumbent's first switch to the same side, and official settlement. Report each event time minus V2 call time, including negative leads, misses, false early calls and switches that later reverse. Separate success-conditioned lead-time distributions from coverage and precision across all opportunities. A missing crossing or incumbent switch is censored; report its count separately. Gaps between sampled observations impose timestamp bounds. Five checkpoints alone cannot establish second-level anticipation.
- **Operations.** Track flip rate at fixed horizons, forecast changes under identical replay inputs, inference p50/p95/p99 latency including feature generation, missed deadlines, service errors, freshness, source gaps, out-of-domain rates, model/fallback attribution and version coverage. Deterministic replay and identical model/feature digests must agree within declared numerical precision.

### Phase 6 independence and settlement gates

Use fixtures and matched replay captures. Vary only target, winning side, quotes or stored settlement probabilities at identical market snapshot, horizon, version and random seed. Compare all directional fields, including distributions, patterns and evidence, and run the same forecast with the entire contract removed. Nested objects, feature vectors, cache keys and UI/collector call paths must respect the boundary. With identical price paths and verified greater-or-equal rules, higher targets cannot increase YES probability. Mirror bullish/bearish cases against the current side. Test small and large cushions, insufficient displacement, early/late arrivals, partial/complete official window, cent ties, gaps, repeated/amended timestamps, stale input, and conflicting sources. Hold known valid window contributions fixed across scenarios. Use correlated paths for the remaining readings; check that the implemented settlement procedure reproduces a fully known official average and does not add an already-modeled volatility/drift term twice. A deterministic official result follows verified settlement/rounding rules. Baseline fallback must be visible and preserve the old response.

### Promotion decision

Before final testing, freeze a limited set of supported horizons, primary endpoint and settlement losses, uncertainty method, minimum independent sample and rare-event counts, latency/freshness budgets, coverage floor, calibration tolerances and non-inferiority margins. Determine sample needs from precision/power against a predeclared useful effect; old settlement experiment minima do not qualify V2. Log all gates, revisions and permitted exploratory analyses.

For directional improvement, require a paired gain on the declared directional metric over zero change and the corresponding momentum comparator on unseen periods at comparable coverage. For settlement require improvement on the declared probabilistic metric versus the production and zero-drift forecasts, assess side accuracy versus current side on the same calls, and report losing-side rescues, false reversals and lead times with uncertainty. Require the preregistered confidence bound to establish the primary benefit and respect any non-inferiority margins. Require a calibrated uncertainty range and acceptable interval width, feed reliability and inference latency. Retain or remove a feature group on validation evidence, then freeze that decision before the final test. If chart features add no measured value or rare patterns remain underpowered, record that result and limit claims and eligible releases accordingly.

After offline evaluation, collect a fresh, fixed-version shadow cohort with immutable prospective predictions and source snapshots. Compare outcomes after they mature. A failed, inconclusive or underpowered gate retains comparison/research status. A new tuned candidate needs fresh evidence. Explicit approval is required to change the served forecast. Trading execution has a separate authorization boundary.
