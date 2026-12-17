# Does V3 add information beyond V2?

December 16, 2026 at **19:49 Central** · KXBTC15M · [V3 evidence reports](README.md) · [Reproduce this snapshot](#reproduce-this-snapshot)

**The published V3 model makes its own decision, but it has a pronounced UP bias.** It issued UP on all five live calls. V2 called UP three times, DOWN once and skipped once. Agreement on the four shared calls was 75%, exactly the rate expected from their UP frequencies. Even a model that always called UP would have produced the same live directions.

The evidence for **additional predictive value** is weak. The six current-V2 retrospective pairs and four live pairs are too few to establish it. In the larger historical comparison, almost entirely against an older rule, V3 called UP on 168 of 175 rounds. Its probabilities showed some ability to rank outcomes within the same incumbent side, but the uncertainty includes chance. Its direction was right 76 times, one fewer than always calling UP.

Keep V2 as the incumbent and V3 experimental. The audit changes no live prediction, parameter, eligibility requirement or promotion decision. All scores below use verified official settlement direction. An 85¢ print, proxy move and trading return are different outcomes.

## Which calls actually overlap?

The [archive reader](../../src/services/research/probabilistic/archive.repository.js) found 655 compatible original inputs among 1,421 historical reviews. The audit checks the decisions against the original records and matches input hashes, settlement hashes, clocks and reconstructed measurements to the published training manifest. Of these, **651** used `coinbase-opening-path-v1` and only **four** used `coinbase-opening-path-v2`. “Incumbent” below means the version actually recorded on the round. Replaying today's V2 from incomplete old inputs would misrepresent those decisions.

The original test covers December 14 at 09:30 through December 15 at 19:00 Central. The next 79 usable records, December 15 at 19:15 through December 16 at 17:00, were outside the original completed blocks. Both groups follow all fitting and selection. V3 scores on both are retrospective. The combined 175 and its slices overlap. Two additional native packets had a V2 call before publication and support a separate retrospective calculation. They are outside the 655. The 655-row line includes development data and serves only to describe agreement.

| Population                              | Pairs |         Same |     Opposite | Incumbent UP |        V3 UP | Expected same |      κ |
| --------------------------------------- | ----: | -----------: | -----------: | -----------: | -----------: | ------------: | -----: |
| Original archive, including development |   655 | 346 (52.82%) | 309 (47.18%) | 341 (52.06%) | 614 (93.74%) |        51.80% |  0.021 |
| Original test                           |    96 |  45 (46.88%) |  51 (53.13%) |  42 (43.75%) |  91 (94.79%) |        44.40% |  0.044 |
| Later unused archive                    |    79 |  41 (51.90%) |  38 (48.10%) |  43 (54.43%) |  77 (97.47%) |        54.21% | −0.050 |
| Combined historical evaluation          |   175 |  86 (49.14%) |  89 (50.86%) |  85 (48.57%) | 168 (96.00%) |        48.69% |  0.009 |
| ↳ Earlier v1                            |   171 |  83 (48.54%) |  88 (51.46%) |  82 (47.95%) | 164 (95.91%) |        48.12% |  0.008 |
| ↳ Current V2                            |     4 |      3 (75%) |      1 (25%) |      3 (75%) |     4 (100%) |           75% |      0 |
| Before publication, native V2           |     2 |      1 (50%) |      1 (50%) |      1 (50%) |     2 (100%) |           50% |      0 |
| All current V2 retrospective            |     6 |   4 (66.67%) |   2 (33.33%) |   4 (66.67%) |     6 (100%) |        66.67% |      0 |
| Live current V2                         |     4 |      3 (75%) |      1 (25%) |      3 (75%) |     4 (100%) |           75% |      0 |

| Population                     | Settled pairs | Both right | Both wrong | Incumbent only right | V3 only right | Incumbent accuracy | V3 accuracy |
| ------------------------------ | ------------: | ---------: | ---------: | -------------------: | ------------: | -----------------: | ----------: |
| Original archive, descriptive  |           655 |        180 |        166 |                  166 |           143 |             52.82% |      49.31% |
| Original test                  |            96 |         16 |         29 |                   27 |            24 |             44.79% |      41.67% |
| Later unused archive           |            79 |         21 |         20 |                   23 |            15 |             55.70% |      45.57% |
| Combined historical evaluation |           175 |         37 |         49 |                   50 |            39 |             49.71% |      43.43% |
| ↳ Earlier v1                   |           171 |         37 |         46 |                   50 |            38 |             50.88% |      43.86% |
| ↳ Current V2                   |             4 |          0 |          3 |                    0 |             1 |                 0% |         25% |
| Before publication, native V2  |             2 |          0 |          1 |                    0 |             1 |                 0% |         50% |
| All current V2 retrospective   |             6 |          0 |          4 |                    0 |             2 |                 0% |      33.33% |
| Live current V2                |             3 |          1 |          1 |                    0 |             1 |             33.33% |      66.67% |

The first five native packets had no V3 call. Three had no V2 call either. At 17:45, V2 said DOWN and reconstructed V3 gave 54.07% UP (settled UP). At 18:00, V2 said UP and reconstructed V3 gave 52.77% UP (settled DOWN). Both had a choppy market regime. Neither reconstruction counts as a live call.

The next five used the published model. One of those five lacked a qualifying V2 pattern and one shared round was still open. All five verified against their original saved forecasts through exact replay. Across **all** V3 calls, three of four settled correctly. Across **paired** calls, V3 got two of three right. These counts cannot establish live performance.

Cohen's κ is (observed agreement − expected agreement) / (1 − expected agreement), where expected agreement is the product of the two UP rates plus the product of the two DOWN rates. A constant V3 side gives κ = 0 when V2 varies. κ is undefined if both are constant on the same side. Agreement does not establish that one classifier uses the other. In the 175, V3 agreed with **82/85 incumbent UP** calls and **4/90 incumbent DOWN** calls.

### Agreement by regime and confidence

Cells show identical calls / shared calls. Dashes indicate no pairs. The chart's frozen market-regime label is available for the archive. The current V2 historical column includes all six retrospective pairs. The newer market-regime classifier was unavailable on all 175 historical evaluation rows. Its live agreement was **2/3 transitional** and **1/1 bullish**. The two classifications are kept separate.

| Chart regime      | All 655 | Evaluation 175 | Current V2 historical | Current V2 live |
| ----------------- | ------: | -------------: | --------------------: | --------------: |
| Strong bullish    |   47/58 |           9/13 |                   2/2 |             1/1 |
| Weak bullish      |   39/54 |          10/11 |                   1/1 |               — |
| Strong bearish    |   22/55 |           5/19 |                     — |               — |
| Weak bearish      |   18/65 |           6/23 |                     — |               — |
| Consolidation     |  85/163 |          21/47 |                   0/1 |               — |
| Exhaustion        |  63/116 |          18/28 |                   1/1 |             0/1 |
| Compression       |   26/50 |           6/10 |                     — |             1/1 |
| Possible reversal |   17/38 |            4/8 |                     — |             1/1 |
| Conflicting       |   10/21 |            4/7 |                     — |               — |
| Uncertain         |   19/35 |            3/9 |                   0/1 |               — |

| V3 probability of called side | All 655 | Evaluation 175 | Current V2 historical | Current V2 live |
| ----------------------------- | ------: | -------------: | --------------------: | --------------: |
| 50% to <52.5%                 |  86/171 |          19/46 |                   0/1 |             1/1 |
| 52.5% to <55%                 | 165/316 |          46/90 |                   4/5 |               — |
| 55% to <60%                   |  85/156 |          21/39 |                     — |             2/3 |
| 60% to 100%                   |   10/12 |              — |                     — |               — |

Confidence means max(P(UP), 1 − P(UP)) before display rounding. V2 has no comparable probability. Regime confidence describes a classification. By the recorded decision method, historical agreement was 41/81 on primary paths, 24/56 on chart projections and 21/38 on legacy observed-price calls.

## What reaches the score?

The [opening observer](../../src/services/research/openingRound/openingRoundObserver.service.js) freezes a common pre-open observation. [V2](../../src/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils.js) selects a pattern-supported path or chart projection and can use regime weighting. The [V3 service](../../src/services/research/probabilistic/forecast.service.js) builds the broad feature packet even for this reduced model, then explicitly selects [four reconstructed chart measurements](../../src/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils.js) for this artifact. Reading the full saved feature vector as the fitted inputs would give the wrong conclusion.

| Suspected input             | Published V3 logistic | Other V3 processing                                                                                                                                            |
| --------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Final V2 side               | Excluded              | Stored as comparison metadata. Absent on a skip.                                                                                                               |
| Selected directional thesis | Excluded              | The chart's hypothesis is retained for explanation. V2's winning thesis is outside the scoring vector.                                                         |
| Primary path                | Excluded              | The broader feature builder uses the primary endpoint, objective, invalidation and disagreement. It can reconstruct paths if the V2 packet is absent.          |
| Chart direction             | Excluded              | The broader builder stores the outlook and uses the projected price relative to the anchor.                                                                    |
| Regime-weighted choice      | Excluded              | No direct winner input. Full variants can consume regime readings and interactions.                                                                            |
| Supporting pattern          | Excluded              | The chart or path's selected formation, direction, alignment and support/opposition counts can enter full variants. These differ from V2's final pattern gate. |
| Directional fallback        | None                  | Missing inputs, an invalid model or incompatible archive chart produce no V3 side. V2 can remain official.                                                     |

The [chart confirmation calculation](../../src/features/Forecasting/features/TechnicalForecast/utils/chartConfirmation.utils.js) uses the same technical measurements to describe agreement with a chart hypothesis. Their numerical values come from bars before the cutoff. The reduced model receives the measurements without the selected side. Historical sample eligibility still depends on what the earlier recorder captured. A V2 pattern skip can coexist with a live V3 forecast. That actually happened at 19:15.

Future [candidate fitting](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/experiments.utils.js) needs its own audit. Baseline, rolling and recency fits use a small list. The regime variant admits pattern interactions. Technical, pressure and boosted variants can draw on [selected projections and formations](../../src/features/Forecasting/features/ProbabilisticForecast/utils/structureFeatures.utils.js). This audit identifies the artifact by hash and excludes other artifacts.

**Display and controls.** The [opening repository](../../src/services/research/probabilistic/opening.repository.js) stores a separate hashed V3 row. The [round reader](../../src/services/research/openingRound/openingRound.repository.js) loads it with `readShadow`. [OpeningComparison](../../src/features/Forecasting/features/ProbabilisticForecast/components/OpeningComparison.jsx) renders its own `direction` and probabilities. An [isolated test](../../src/features/ForecastResearch/features/ProbabilisticLearning/__tests__/Deployment/ReadIndependentOpening.test.jsx) issued opposing sides in both directions, reloaded and rendered them, and rejected a damaged V3 receipt while retaining V2.

On copies of all four live paired packets, removing the V2 technical record, regime and chart selections left the published probability unchanged. With V2 fixed and the other three inputs at their training means, moving EMA change from −2 to +2 training standard deviations moved P(UP) from **45.94% (DOWN call)** to **61.62% (UP call)**. These are controlled feature probes, excluded from every score. The actual 19:00 call also opposed V2.

## The published logistic model

Artifact `86796007a7464b4ce9ea968c050f8c931509554cef8ca27165f36e1ad7f5491f` was published at 18:35:11 Central and first eligible at 18:45. The [chronological split](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/walkForward.utils.js) used 286 training examples, 94 for calibration, 94 for selection and 96 for testing. Six earlier boundary rows were purged for overlap, delayed labels and embargo. The final 79 were unused. Training had **154 UP (53.85%) and 132 DOWN (46.15%)**.

The [ridge logistic fit](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/logistic.utils.js) uses L2 strength 0.05 on the average loss, no penalty on the intercept and at most 40 iterations. The uncalibrated model won selection. Its stored Platt intercept −0.290786 and slope 0.025403 are inactive. For each input, z = (value − training mean) / training standard deviation. Each contribution is z times its coefficient. P(UP) is the sigmoid of **0.15532316** plus those contributions. The threshold is 0.5 inclusive.

| All four features        | Training mean | Training SD | Coefficient per SD | Mean signed contribution, 175 | Mean absolute, 175 | Mean absolute, live |
| ------------------------ | ------------: | ----------: | -----------------: | ----------------------------: | -----------------: | ------------------: |
| `chart_ema9Change`       |   0.000188410 | 0.001255683 |          +0.159091 |                      −0.04079 |            0.08364 |             0.14361 |
| `chart_ema9Acceleration` |   0.000032689 | 0.000738692 |          +0.129326 |                      +0.00491 |            0.06398 |             0.11725 |
| `chart_vwapDistance`     |   0.000515863 | 0.004335309 |          −0.118049 |                      +0.02333 |            0.05869 |             0.10592 |
| `chart_obvChange`        |      9.659453 |  156.360597 |          −0.047535 |                      +0.00200 |            0.02184 |             0.02337 |

These are five-minute chart readings. EMA change and acceleration are divided by the frozen price. VWAP distance is the log of price divided by the five-bar volume-weighted average of (high + low + close) / 3. OBV is the change in on-balance volume. Contributions use log-odds units. The negative coefficients partially offset momentum. A coefficient alone cannot establish a useful relationship.

**Why so many UP calls?** At the training means the model gives 53.88% UP. Across the 175, the four terms summed to −0.01055 on average with a standard deviation of 0.08781. Their sum was negative 94 times, but the intercept outweighed the negative evidence in 87. That leaves seven DOWN calls. The actual UP rate was 77/175 (44%). The model's mean probability was 53.61%. Even the seven DOWN calls included four UP outcomes.

| V3 P(UP)                   | Minimum | 10th percentile | Median |   Mean | 90th percentile | Maximum | Mean absolute distance from 50% |
| -------------------------- | ------: | --------------: | -----: | -----: | --------------: | ------: | ------------------------------: |
| All 655, descriptive       |  38.48% |          50.72% | 53.67% | 53.72% |          56.57% |  79.35% |                         3.97 pp |
| Original test 96           |  48.23% |          50.81% | 53.52% | 53.61% |          56.12% |  59.67% |                         3.75 pp |
| Later 79                   |  44.67% |          50.94% | 53.64% | 53.61% |          56.04% |  59.12% |                         3.77 pp |
| Combined 175               |  44.67% |          50.89% | 53.59% | 53.61% |          56.06% |  59.67% |                         3.76 pp |
| Current V2 retrospective 6 |  50.58% |          51.67% | 53.98% | 53.48% |          54.79% |  54.97% |                         3.48 pp |
| Live 5, including V2 skip  |  50.65% |          52.65% | 55.70% | 55.55% |          58.14% |  59.16% |                         5.55 pp |

### Every live V3 prediction

All times are Central on December 16. Each row called UP. The bold value is the largest feature contribution by absolute magnitude. The common intercept is additional.

| Opening | V2      | Official outcome |    P(UP) |   EMA change | EMA acceleration | VWAP distance | OBV change |
| ------- | ------- | ---------------- | -------: | -----------: | ---------------: | ------------: | ---------: |
| 18:45   | UP      | DOWN             | 50.6543% |     +0.14667 |     **−0.16331** |      −0.14585 |   +0.03334 |
| 19:00   | DOWN    | UP               | 56.6175% | **+0.09765** |         −0.03240 |      +0.05404 |   −0.00836 |
| 19:15   | Skipped | UP               | 55.6461% | **+0.12872** |         −0.07235 |      −0.00759 |   +0.02271 |
| 19:30   | UP      | UP               | 55.6969% |     +0.05389 |     **+0.07930** |      −0.05115 |   −0.00851 |
| 19:45   | UP      | Pending          | 59.1558% | **+0.29112** |         +0.23886 |      −0.27096 |   −0.04393 |

## Matched shadow experiments

The [experiments](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/independenceExperiments.utils.js) use one chronological schedule. Missing inputs never move split boundaries. B through E are offline research replays, including on packets that contain genuine prospective A and V2 calls.

- **A** uses the stored V3 fit on reconstructed inputs and the persisted probabilities on live rounds.
- **B** independently refits logistic regression using only the four numerical measurements above. All directional choices, paths, pattern identities and selection outputs are excluded. Its preprocessing, coefficients, intercept and calibration choice reproduce A exactly. It produced **zero probability differences** on the evaluation and live rows.
- **C** uses the same fitting policy with [15 raw-market measurements](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/independentMarket.utils.js). The older packets lack a continuous raw tape immediately before the decision. For both cohorts, use the last 15 minutes of the previous completed UTC hour plus the frozen pre-open Coinbase close. The hour must pass its digest, receipt, availability and cache-clock checks by the cutoff. This tests a lagged market window. No later download fills a gap.
- C measures one- and five-minute log returns, realized volatility, candle body and both wicks, log volume, five-minute volume share, high-low log range, anchor position in that range, trend efficiency, five-minute variance share, return since the hour close, log distance from the 15-close mean and elapsed minutes. It receives no selected chart, path, pattern or regime label.
- **D** follows the price change from the hour close to the anchor. **E** points from the anchor toward the prior 15-close mean. Each uses prices directly and leaves ties uncalled. A separate five-minute check on fresh native bars is recorded under `fresh` and excluded from the common experiment.

The verified hour was available for 282 of the 286 training examples, 94/94 calibration, 90/94 selection and **172/175 evaluation**. The three unavailable evaluation inputs were December 15 at 09:15, 09:30 and 09:45 Central. No candidate received credit for them in the common comparison.

| Method                | Original test, 93 | Later, 79 | Correct / 172 |  UP | Fixed / lost vs incumbent | κ vs incumbent |   Brier | Log loss | Within-side AUC |
| --------------------- | ----------------: | --------: | ------------: | --: | ------------------------: | -------------: | ------: | -------: | --------------: |
| Incumbent             |                42 |        44 |   86 (50.00%) |  84 |                         — |              — |       — |        — |           0.500 |
| A · published V3      |                37 |        36 |   73 (42.44%) | 165 |                   37 / 50 |          0.010 | 0.25553 |  0.70423 |           0.565 |
| B · measurements only |                37 |        36 |   73 (42.44%) | 165 |                   37 / 50 |          0.010 | 0.25553 |  0.70423 |           0.565 |
| C · raw market        |                44 |        37 |   81 (47.09%) | 137 |                   38 / 43 |          0.071 | 0.25811 |  0.70963 |           0.512 |
| D · momentum          |                41 |        45 |   86 (50.00%) |  72 |                   32 / 32 |          0.253 |       — |        — |           0.500 |
| E · mean reversion    |                49 |        36 |   85 (49.42%) | 105 |                   52 / 53 |         −0.215 |       — |        — |           0.498 |

**Comparability check.** A and B retain the original training dates so A remains the existing model. Repeating the four-input fit on exactly C's training, calibration and selection rows gave 74/172 and Brier 0.25490. Against that refit C fixed 24 and lost 17. Against A it fixed 23 and lost 15, with worse probability loss. Neither logistic specification beat a constant 0.5 on Brier score (0.25000). Direction-only baselines receive no artificial probabilities.

**Version and time checks.** On 168 earlier-version pairs, correct counts for incumbent/A/B/C/D/E were 86/72/72/80/86/81. On the four current-V2 pairs in the original archive they were 0/1/1/1/0/4. The two additional prepublication packets gave 0/1/1/1/1/1, bringing the six-round totals to 0/2/2/2/1/5. E's five wins are especially easy to overinterpret. Its first-period advantage reversed in the next 79. D and E disagreed on 161/172, with κ −0.807, so these are largely opposing views of the same price move. A and C agreed 134/172 times, but κ was only 0.029 given their UP skews.

On the **three settled live pairs**, correct counts were 1/2/2/2/2/1 in the same order. On all four settled V3 packets including the V2 skip, A through E scored 3/3/3/3/1 correct respectively. A, B, C and D all pointed UP on all five packets. Only A and the incumbent were actually issued by the recorder.

### Does V3 add information conditional on the incumbent?

The [conditional ranking calculation](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/predictionAgreement.utils.js) compares each UP outcome with each DOWN outcome **within the same incumbent version and predicted side**. Higher P(UP) for the actual UP earns one, ties half. A value of 0.5 is chance. A direction-only candidate uses its binary side. The reported AUC weights each eligible pair equally.

- Across the 175, AUC was **0.575**, with an approximate 95% interval of **0.492–0.658**. The earlier incumbent's UP and DOWN strata scored 0.569 and 0.580. Neither current-V2 historical side had both outcome classes, so the estimate comes entirely from the earlier version.
- On the common 172, A/B gave 0.565 (0.482–0.648), C 0.512 (0.435–0.589), D 0.500 (0.421–0.578) and E 0.498 (0.427–0.570). B duplicates A. C behaves differently but has no demonstrated incremental skill. D and E show no reliable ranking improvement. The three live pairs provide only one comparable UP/DOWN outcome pair.
- V3's historical accuracy difference across 175 was **−6.29 percentage points** (approximate 95% interval −15.66 to +3.53). Brier was **0.25440**, log loss **0.70195**. On the 172 matched rounds, the Brier difference versus 0.5 was +0.00553 (+0.00055 to +0.01038), where positive means worse.

Uncertainty uses whole two-hour UTC blocks. Accuracy and Brier differences use the project's [1,000 paired bootstrap resamples](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/probabilityScores.utils.js). The AUC interval uses a leave-one-block-out jackknife with a normal approximation. Comparisons with fewer than eight blocks have no interval. These are exploratory checks over short, potentially dependent periods, without adjustment for multiple comparisons. A promising ranking estimate alone does not validate a calibrated model or a new rule.

## Shared failures versus shared wins

The [diagnostics](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/sharedFailures.utils.js) read only timestamp-checked evidence frozen before the call. Outcomes assign the comparison groups after measurement. Rates are the fraction of each group with a signal, **not** the chance of losing when the signal occurs. Missing evidence stays out of its own denominator.

| Pre-cutoff observation, 175 historical evaluation rounds   | Both wrong | Both right | Difference in percentage points |
| ---------------------------------------------------------- | ---------: | ---------: | ------------------------------: |
| Prior directional leg exhausting                           |      18/49 |      13/37 |                            +1.6 |
| EMA slope with call but acceleration against               |       8/49 |      10/37 |                           −10.7 |
| Explicit failed breakout or breakdown in both-zone records |       0/49 |       0/37 |                             0.0 |
| Possible reversal on path timeframe                        |       5/49 |       5/37 |                            −3.3 |
| Within 0.35 ATR of support                                 |      16/49 |      14/37 |                            −5.2 |
| Within 0.35 ATR of resistance                              |      24/49 |      12/37 |                           +16.5 |
| Directional higher timeframe opposed                       |      11/24 |       8/16 |                            −4.2 |
| True range expanding                                       |       2/49 |       2/37 |                            −1.3 |
| Conflicting regime evidence                                |      22/49 |      19/37 |                            −6.5 |
| Call followed latest three-bar move                        |      23/49 |      14/37 |                            +9.1 |
| Selected projection was a continuation                     |      27/41 |      15/24 |                            +3.4 |
| Opposing 15-second Coinbase trade imbalance                |      20/46 |      23/35 |                           −22.2 |

**Resistance deserves a prospective check.** Of the shared calls, 82 were UP and only four DOWN. Within shared UP calls, resistance was close on **24/47 misses (51.1%) versus 11/35 wins (31.4%)**. The difference persists descriptively within earlier v1 alone (21/44 versus 11/35). In 24/47 shared UP misses and 11/35 shared UP wins the sum of V3's four terms was negative but the intercept kept the score above half. Those are separate counts, not necessarily the same rounds. Opposing spot flow appeared more often on wins. Exhaustion, continuation and opposing higher timeframes did little to distinguish the groups.

**Current V2 retrospective evidence.** The three shared archive misses (14:00, 15:45 and 16:45 Central) were UP continuation calls near resistance. Two had slowing EMA momentum. The additional 18:00 prepublication miss was near resistance with exhaustion and no continuation flag. Across the six, both disagreements went to V3. There were no retrospective shared wins on current V2 for comparison.

**Live evidence.** The 18:45 shared UP miss and the 19:30 shared UP win both followed a recent rise with a continuation projection and opposing spot flow. The miss showed slowing EMA momentum. The win showed nearby resistance, exhaustion and a pending regime change. Neither showed a pre-cutoff range re-entry or opposing futures pressure. The 19:45 agreement was still unscored.

**Limits.** The old records do not support a separate minute-by-minute reconstruction of recent false breaks, a pending regime switch or reliable futures pressure. Zero explicit zone flags does not rule out other false breakouts. Higher-timeframe comparisons require a directional parent. The original path descriptors can identify conflict, but a true market regime label is unavailable. A later reversal cannot prove a regime was misclassified at the cutoff. These comparisons are exploratory and do not justify a filter, inversion or override.

## Reproduce this snapshot

Use a Node runtime with `node:sqlite` (verified on Node 24) in the project root.

```sh
pnpm --config.verify-deps-before-run=false research:independence --as-of 1797472140000 --details
```

The pnpm flag uses the existing installation without starting automatic dependency installation. Omit `--as-of` for the latest snapshot. The [command](../../scripts/research/auditIndependence.mjs) opens local SQLite snapshots read-only with query-only mode and prints JSON. It accepts `--database` and `--cache` file paths, defaulting to `data/bitcoin-research.db` and `data/coinbase-recovery-cache.db`. Use `--cache none` to inspect A and the measurement refit without raw comparisons. The cache can expire. Preserve the JSON if exact later comparison matters.

The [evidence reader](../../src/services/research/probabilistic/independence.repository.js) checks the archived manifest, the live V3 receipt and its source, publication and effective-open clocks, V2 decisions, and current verified outcomes available by the cutoff. The [report](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/independenceAudit.utils.js) keeps the two prepublication comparisons, live entries and synthetic controls separate. `--details` adds the 175 evaluation rows with provenance, raw measurements, standardized values, signed contributions, shadow scores and cutoff signals. In JSON, `v2Direction` means the actual incumbent identified by `v2Version`. In the prospective section, `probabilities` includes all V3 issues, while `shared` requires an incumbent and `scored` also requires a verified outcome. The study never writes to the recorder, fetches market data or activates an experiment.

For the next review, keep the published identity and cutoff rules fixed. Track both UP and DOWN incumbent strata, changes that correct a miss versus lose a win, and probability quality against 0.5. Archive any new candidate predictions before settlement to obtain a genuine prospective comparison. Keep the [existing promotion safeguards](promotion.md) in force.
