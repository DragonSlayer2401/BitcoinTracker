# Feature Intelligence audit

December 16, 2026 · America/Chicago · KXBTC15M

**V2 remains the active rule.** The only published statistical settlement fit in this store is the reconstructed V3 shadow. Its UP bias explains much of the poor historical result. No tested change has established an improvement. Native V3 and contextual V3.1 are collecting examples. No forecast, training counter, promotion rule or original fitted coefficient was changed.

The [pipeline inventory](feature-pipeline.md) covers all 16 stages and the exact family and variant filters. The [four-input investigation](archive-feature-audit.md) gives the complete coefficients, normalization, distributions, class counts, correlations, label checks and refits. The [research methods](feature-research.md) define the controlled comparisons and the [dashboard guide](feature-dashboard.md) explains the six views.

## Which measurements influenced a call?

The following snapshot uses the 9 p.m. Central opening and the 9:01 p.m. recorder review. A later review can legitimately show different counts. Coverage is for one observation. Eligibility is per candidate, before fitting. A registered key can have a missing value. The last column excludes keys outside the specification. Keys still waiting for a first fit have their own status.

| Model                      | Registered | Calculated | Available | Eligible inputs | Fitted | Active | Material | Excluded |
| -------------------------- | ---------: | ---------: | --------: | --------------: | -----: | -----: | -------: | -------: |
| Reconstructed V3           |        259 |        252 |       198 |               4 |      4 |      4 |        3 |      255 |
| Native V3, across variants |        253 |        246 |       192 |             202 |      0 |      0 |        0 |       51 |
| V3.1 expanded at T−60      |        323 |        317 |       244 |             277 |      0 |      0 |        0 |       46 |

- Both recorded V2 versions use a deterministic technical rule. They have no fitted settlement inputs, coefficients or calibrated probability. The technical evidence and the original direction are preserved.
- Reconstructed V3 reads only EMA9 acceleration, EMA9 change, OBV change and VWAP distance from the original five-minute chart. Of 19 confirmation fields, five had numerical values on all 655 compatible rows. The fixed mapping omitted the recent movement in true ranges before training. All four admitted variables passed preprocessing. Ridge shrinkage removed zero variables. The archive lacks full causal native inputs. Recreating those from today's feeds would give the learner information whose original availability cannot be verified.
- Native V3 has no fitted columns yet. Its candidate list includes numeric projections and disagreement with chart or path measurements. Its baseline, technical, regime, rolling, recency, pressure, boosted and warm-up experiments use [different restrictions](feature-pipeline.md#inventory-and-eligibility). The last V2 direction, technical labels, hand-selected rule weights and display series are outside the published statistical input list.
- None of the original V3.1 settlement or event models has a real fitted column yet. The compact settlement snapshot contains 38 possible learning inputs. G and its boosted control admit at most 28 before selection. The family budget initially limits G to eight additions to the baseline. A field later in the list can lose its place solely because of order. The [candidate table](feature-pipeline.md#contextual-measurements) separates this from a failed support check, a missed split or an unmeasured effect.
- The expanded boosted shadow reuses original inputs and adds a separately versioned projection. Selection still depends on support, variation and the actual tree splits. It has no authority to replace V2, V3 or G. The offline ridge comparisons do not issue calls.

### What the archive score means

The original fit used 286 training, 94 calibration, 94 transform-selection and 96 test rows after purging. The test had 41 UP outcomes. It predicted UP 91 times, won 38 of those and won two of five DOWN calls. **40/96 correct, Brier 0.25532**. A constant 50% forecast had Brier 0.25. The +0.155323 intercept outweighed negative combined feature effects in 47 cases. Training UP prevalence fell from 53.85% to 42.71% in testing. The four readings had overlapping information, weak or unstable marginal associations with UP and no verified label inversion or column-order defect. Anchor age was roughly one minute historically and under 0.4 seconds in the first eight live forecasts. Both satisfy the old cutoff. That shift weakens the case for extrapolation.

Adding the fifth chart measurement improved the in-sample count and reduced the original test count to 39. Reducing ridge strength tenfold scored 42, with no reliable paired Brier gain. Over 192 disjoint research test rows, including EMA readings corrected 21 and spoiled 13, changing Brier by −0.000974. Including OBV and VWAP corrected 11 and spoiled eight, changing Brier by −0.001691. Both block tests gave p ≈ 0.0872 before multiplicity adjustments. No feature has established a reliable incremental benefit. The archived chart cannot supply an independent raw-candle baseline or verified paper fills.

### Example from the immutable 9 p.m. prediction

| Component in original order            | Raw log-odds term |
| -------------------------------------- | ----------------: |
| Intercept                              |       +0.15532316 |
| EMA9 acceleration                      |       −0.06314124 |
| EMA9 change                            |       −0.09581208 |
| OBV change                             |       +0.00996799 |
| VWAP distance                          |       +0.05319166 |
| Total before rounding individual terms |       +0.05952950 |

The sigmoid gives 51.4878% UP. The artifact retained the raw estimate and selected UP. OBV fell below the display threshold of 0.01 absolute log odds. Across the first ten issued estimates the EMA pair supplied 65.63% of absolute attribution on average and at least half on nine. Removing the pair's terms and reapplying calibration changed one direction. Removing the two volume-related terms changed one. All four inputs shared a five-minute chart. The group calculations can overlap.

The [explanation worker](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/predictionExplanation.utils.js) checks agreement with the original score, raw and final probability to absolute tolerance 10⁻¹⁰ and verifies direction. Logistic terms are coefficient times standardized input. The additive baseline for boosted trees includes the root values. Child minus parent increments on the observed paths telescope exactly to the raw score. This method attributes path changes and is order dependent. It makes no causal claim. Removing those terms holds paths fixed. Only retraining the model on matched observations estimates the predictive cost of exclusion. Auxiliary event estimates use their own aligned features with positive class equal to event occurrence.

## Contextual measurement coverage and defects

The original checkpoint calculation built regime products before it merged pattern direction. It also lacked the five-minute EMA spread needed for the timeframe conflict. The supplemental projection repairs five pattern-by-regime interactions and one conflict measurement from the original packet. It also exposes trend formation through exhaustion, impulses and corrections, protected structure, boundary reactions, reversal and breakout detail, signed RSI divergence, pressure efficiency, frame disagreement, regime transitions, directional case feasibility, consolidation and analog rates, and remaining time. See the [complete definitions](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/contextMeasurements.utils.js). Frozen v1.1 payloads and all incumbent fit inputs retain their original meaning.

On 13 eligible T−60 rounds, 177 of 277 candidate measurements had multiple finite values, 77 had only one distinct finite value and 23 were always missing. Counting two distinct values indicates variation only. It does not establish sufficient coverage or reliable information.

- Of 49 additional contextual diagnostics, 31 varied, including trend maturity, correction change, impulse ratio, breakout quality, developing reversal, pressure efficiency, opposing frames, remaining seconds, regime transition and the bullish and bearish objective, invalidation and velocity measures.
- Eight had a single observed value. These were formation, breakout failure, bearish RSI divergence, sell absorption and both sides of boundary absorption and rejection.
- Ten were unavailable. These were both directional reach and invalidation-first probabilities, structural break, pattern and successful breakout probabilities, range, contraction and near-open estimates. The analog calculations require 40 effective comparable cases per metric. Missing inputs retain their missingness. A standardized numeric zero at the fitted mean is distinct from imputing an observed zero. An encoded absence indicator may have its own effect.
- The other eight checkpoints had two eligible rounds each except the target checkpoint with three. They cannot be pooled to create additional independent settlements. Fourteen family exclusions, a raw-market control and eleven predeclared interactions are available. Native V3 and V3.1 have no usable real test fold yet. The first scheduled split requires 480 eligible observations at that checkpoint, adequate class support and purging. The wider split search may require more training rows.

## Independence and observed failures

The historical 96-round evaluation against V2 path v1 had 45 agreements, 29 shared losses and κ = 0.0445. V3 corrected 24 and spoiled 27. Reproducing that fit without any V2 calls gave identical probabilities. V2 and V3 still share market information.

At the 9 p.m. snapshot, current V2 path v2 and reconstructed V3 had six shared issues, three agreements, κ = 0, five common verified settlements, two shared misses, two corrections by V3 and no spoils. V3 selected UP on all six. An uncalibrated rule direction cannot provide a probability correlation. No V3.1 pair or three-model comparison was available. Direct V2 decisions cannot enter the statistical fits. The projection ablation addresses indirect dependence on chart projections, scenarios and endpoints when the native cohort is ready.

| Issued model            | Settled | Correct | Incorrect |
| ----------------------- | ------: | ------: | --------: |
| V2 path v1              |     662 |     349 |       313 |
| V2 path v2              |      11 |       1 |        10 |
| V3 reconstructed shadow |       9 |       4 |         5 |

The ten V3 issues include one pending settlement at this cutoff. Among the five losses, three later closed below observed support, two touched the recorded invalidation and two had failed-continuation evidence. These events overlap. Regime changes appeared in three losses and two wins. Spot pressure reversed across all five losses and all four wins. All five losing calls missed the separate 85¢ threshold. Three wins had a confirmed 85¢ hit and the fourth lacked a definitive trade score. None of these observations establishes a dependable warning available before issuance.

The [post-settlement review](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/settlementReview.utils.js) separates original contradictions from later observations. Price excursions use available complete minutes after both issue and open. An objective touch is the observable scenario test. Bar extrema cannot always establish event order. Missing full paths, pre-issue scenarios, market regimes, executable quotes and trade histories stay unavailable. Older V2 records often support only a decision, technical evidence and official outcome. For example, 300 of the 662 v1 calls lacked an identified setup. A Coinbase close on the other side of the official threshold cannot isolate averaging from venue basis. No future event is attributed to pre-issue knowledge.

## Recorder and evidence preservation

Read-only checks compared the first backup, created at 8:39 p.m. Central, with the running store at 9:16 p.m. Training counts below use the latest completed recorder reviews at each check. Unsettled observations and late labels can make the number of saved rows greater than the count eligible in that review.

| Measurement                                 | Before | After |
| ------------------------------------------- | -----: | ----: |
| Historical reconstruction examples          |    655 |   655 |
| Native opening receipts                     |     13 |    16 |
| Settlement receipts                         |     12 |    15 |
| Native V3 eligible                          |     10 |    14 |
| Context receipts, all schema versions       |     40 |    67 |
| V3.1 T−60 eligible                          |     10 |    14 |
| V3.1 target eligible                        |      0 |     4 |
| Other seven V3.1 checkpoints, eligible each |      0 |     3 |
| Published native or contextual fits         |      0 |     0 |
| V3 deployment actions                       |      0 |     0 |

All prior rows matched the original snapshot in the pretraining, opening, settlement, training, deployment, review, contextual receipt, contextual run and round decision tables. The published artifact's SHA-256 remained `86796007a7464b4ce9ea968c050f8c931509554cef8ca27165f36e1ad7f5491f`. Both 9:00 and 9:15 received all nine checkpoints. At 9:15 the issue offsets ran from −58.955 to +30.161 seconds including target at +1.044. The automatic 9:16 review found zero damaged checkpoint records and saved 103 model and checkpoint entries. These include pending candidates. There were 2,228 derived pages with 1,642,097 compressed payload bytes.

The 9:16 update scored the previously pending V3 shadow issue as correct. It brought V3 to **5/10**, with another prediction pending, and current V2 to **1/12**. Seven calls were shared, four agreed, six had verified outcomes, two were joint losses and V3 corrected three and spoiled zero. These counts are too small to infer independence or superiority. A single newly verified round materially changed the rates.

The recorder continued running. Its existing [training subprocess](../../scripts/research/contextual.mjs) picked up the new review after normal training without a forced restart. The existing long-lived issuing process needs its next normal code reload to run a future expanded fit. No such fit is yet eligible. No synthetic data or manual verification run was written into the live history.

## Managed restart verification at 9:45 p.m. Central

On December 16, the running development server held the database's recorder lock even though the scheduled Windows worker was enabled. The managed restart preserved the startup task and configuration. Reloading the development server released the lock to the replacement managed worker. The development timer now checks the supplemental projection version when deciding whether to reload.

The 9:45 p.m. opening (`1797479100000`) produced nine prospective observations. Each replay was exact. The automatic 9:46 review reported zero damaged observations. For every checkpoint the stored `context-research-v1` vector matched a fresh projection from the original packet. All 277 candidate keys were present alongside 40 controls. Missing values stayed null.

| Checkpoint | Issue offset in seconds | Finite candidates |
| ---------- | ----------------------: | ----------------: |
| T−60       |                 −58.874 |               233 |
| T−30       |                 −29.907 |               233 |
| T−15       |                 −14.904 |               234 |
| T−5        |                  −4.851 |               234 |
| T          |                  +0.118 |               234 |
| Target     |                  +1.095 |               217 |
| T+5        |                  +5.228 |               218 |
| T+15       |                 +15.090 |               219 |
| T+30       |                 +30.317 |               219 |

The 10 p.m. opening also recorded all nine checkpoints. All 18 post-restart replays were exact. The 10:01 review showed 16 eligible examples at T−60, six at target and five at each remaining checkpoint. Its 277 candidates per checkpoint were still awaiting a first fit. At 10:05:20 the recorder verified the 9:45 settlement as DOWN. A read-only pass through the training reader then accepted all nine 9:45 observations with the original receipt hashes and the same verified settlement. Eligible counts rose to **17 at T−60, seven at target and six at each other checkpoint**. This is one additional round per checkpoint. The 10 p.m. observations were still open.

### Reconstructing the six missing measurements

The original [input assembly](../../src/features/Forecasting/features/ContextualForecast/utils/contextInputs.utils.js) passed `getRegimeFeatures(regime, features)` to the same `Object.assign` that merged `structure.features`. JavaScript evaluates the arguments before assigning them. Consequently all five products were calculated without `pattern_direction`. The [supplemental projection](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/contextMeasurements.utils.js) uses both operands from the frozen receipt.

| Key                               | Recovered value                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pattern_bullishInteraction`      | `pattern_direction × regime_bullish`                                                                    |
| `pattern_bearishInteraction`      | `pattern_direction × regime_bearish`                                                                    |
| `pattern_rangingInteraction`      | `pattern_direction × regime_ranging`                                                                    |
| `pattern_choppyInteraction`       | `pattern_direction × regime_choppy`                                                                     |
| `pattern_transitionalInteraction` | `pattern_direction × regime_transitional`                                                               |
| `conflict_timeframes`             | 1 if the one-minute and five-minute EMA spreads have opposite signs, otherwise 0 when both are observed |

The original structure comparison had only one-minute indicator values. Rebuilding the completed five-minute bars from the same cutoff packet supplied the second spread on all 75 current-schema receipts through the 10 p.m. opening. The five products were recoverable on 40 receipts. The other 35 genuinely had no pattern. This includes the last four observations at 9:45. The expanded projection preserves missingness even when the regime flag is zero.

All 75 stored vectors and compact inputs matched their source calculations. Nine pre-restart full replays differed only in the wording of a pullback explanation. The numeric inputs were identical. The 19 older v1 receipts remain outside the v1.1 training cohort. A chart-only historical example cannot supply the full contextual packet.

Comparison with a pre-restart SQLite backup verified preservation of all prior opening, settlement, contextual, training, source, decision and model records, including the 655-example artifact above. During verification the development-mode scheduler test launched three extra review cycles against the configured store. They recorded the same eligible cohort without new observations, fits or deployments. Those reviews were retained. An isolated reproduction confirmed the cause. The [training worker](../../src/services/research/probabilistic/trainingWorker.service.js) now checks the Jest worker environment independently of the simulated development setting. The [reload test](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningObserver/ScheduleRoundOpening.test.js) also intercepts child launches and asserts that none occur.

## Where the evidence lives

Open **Model research → Feature intelligence** in the journal. Choose a model and checkpoint, then use Model overview, Feature registry, Prediction breakdown, Feature effectiveness, Model independence or Failure analysis. The [read-only route](../../src/app/api/research/feature-intelligence/route.js) returns the index, a model page or one prediction by digest. It uses the existing research access checks. Refresh reads the latest stored report. It never triggers training. `pnpm research:features audit` computes a diagnostic report without persisting it. The worker's `train` mode saves derived research and belongs on an isolated copy for manual testing.

The [evidence store](../../src/services/research/featureIntelligence/featureIntelligence.repository.js) uses separate gzip-compressed pages. The original input receipt and model digest identify the issue. A per-issue explanation references a shared vector and optional event breakdown. Post-issue evidence has a separate revision pointer. A corrected or withdrawn label can change that pointer without editing the pre-issue record. The prediction view can only display archived details that were actually observed. A model mismatch, invalid digest or failed reconstruction prevents attributing an unsupported result.

The worker evaluates the contextual dataset over the existing 40-day study window. Verified accuracy and call counts use the full prospective checkpoint study, including expanded calls. The worker uses 72 hours for detailed contextual call comparisons, failures and drift, a maximum of 1,920 eligible rows for descriptive research and up to 672 for the controlled ridge comparisons. Earlier saved prediction breakdowns remain selectable. After a prolonged recorder outage, individual explanations or label corrections outside the active detail window can require retrospective review. The 72-hour limit bounds per-call work across 99 possible checkpoint and model combinations. It does not change the training, calibration or promotion evidence.

[Monitoring](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/featureMonitoring.utils.js) compares successive distinct fits and two chronological halves of calls. It checks selection turnover, coefficient direction, distribution and missingness, signed and absolute contributions, confidence, calibration, disagreement, group sensitivity and settlement association. Most rate warnings require 96 examples in each half. These are descriptive review thresholds. No warning alters the model, retraining schedule or original direction.

## Local performance

An isolated copy with 15 native opening records, 655 comparable archive inputs and 684 statistical or rule calls supplied the timing samples. For each per-call measurement, five warmups preceded 50 iterations on the last available T−60 packet or its corresponding opening. Timings exclude network retrieval and development compilation. The contextual timing used an empty analog history, consistent with the absence of a mature reference set. No trained live V3.1 inference latency is available.

| Operation                                     | Median ms | 95th percentile ms |
| --------------------------------------------- | --------: | -----------------: |
| Native opening feature extraction             |    3.7561 |             4.3904 |
| Build contextual observation                  |    6.8600 |             7.6967 |
| Supplemental projection                       |    5.9725 |             6.5406 |
| Archive four-value mapping                    |    0.0006 |             0.0025 |
| Fitted V3 inference                           |    0.0024 |             0.0031 |
| V3 explanation and sensitivity                |    0.0128 |             0.0247 |
| Read and expand one stored archive model page |    1.4594 |             2.2005 |

A separate end-to-end worker pass on that copy took 342 ms to read and verify evidence including the historical audit, 146 ms for the report calculations and 785 ms for storage, including 485 ms executing writes. A fresh local derived store with the full set of projections took 769 ms to populate, including 543 ms in short write batches. Its 2,209 pages used 1,573,614 compressed payload bytes and 2,367,488 bytes for the SQLite file including indexes and overhead. Repeating the identical review saved zero additional pages. These are local measurements of a small history. They give no upper bound for larger databases or remote storage.

Explanations, expanded fitting and family comparisons run outside authoritative issuance. Original V3 and V2 issuance paths retain their decision rules. Only an eligible supplemental checkpoint fit needs the extra projection at contextual inference. The checkpoint writer still checks both issue and precommit deadlines. The live observations above verify collection during this run. They cannot establish future deadline compliance under all loads.

## Verification

- The 30 targeted suites passed 207 tests. The [integration tests](../../src/features/ForecastResearch/features/FeatureIntelligence/__tests__) cover schema inventory, chronological splits, normalization, fit membership, ignored and missing columns, cutoff checks, replay, event and settlement attribution, tree paths, immutable storage, label corrections, model turnover, UI states and isolated database round trips.
- Synthetic samples exercised lifecycle, impulse deterioration, structural failure, breakout quality, frame opposition, nonlinear combinations and signal-free controls. In an isolated 672-row example, the expanded head selected the maturity signal and correctly classified all 96 held-out synthetic cases. Changing that signal reversed only the expanded estimate. Corrupting one projection withheld that fit and preserved G. This tests plumbing and learning capacity only.
- `pnpm test` passed 922 tests in 129 suites. The one optional historical structure replay skipped without `CHART_STRUCTURE_REPLAY_PANEL`. No synthetic substitute was supplied for the original recording.
- `pnpm build` succeeded and registered the dynamic Feature Intelligence route. The isolated route returned HTTP 200 with no-store for the index, model and individual prediction, and HTTP 400 for a malformed ID. The production formatting check covers the new sources and documents.
- Desktop and mobile browser checks used the actual modal, store, styles and backed-up research responses in an isolated local preview. The six views, registry search, prediction waterfall, pending model states and navigation from a historical V2 loss were exercised at desktop and phone widths, including a 390-pixel frame. No physical device, hosted application or remote database was tested. No real fitted contextual or auxiliary event estimate existed for a live browser check. Those states used isolated automated tests.
