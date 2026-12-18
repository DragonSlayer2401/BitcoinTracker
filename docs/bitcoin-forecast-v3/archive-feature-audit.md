# Why the reconstructed V3 model used four inputs

[Forecast research](README.md) · [Feature research methods](feature-research.md) · [Previous independence study](independence.md)

**An explicit archive mapping fixed the input count at four before fitting.** All four survived validation and received nonzero ridge coefficients. The main problem in the original test was directional bias. The model called UP on 91 of 96 rounds, while only 41 settled UP. Adding a fifth available chart confirmation improved the training score but reduced the test score from 40 to 39 correct.

This audit uses an isolated copy of the local KXBTC15M evidence read at a December 17, 2026 02:47:38.653 UTC cutoff. The original `bitcoin-probabilistic-v3` artifact was published at 00:35:11.013 UTC on December 17 (18:35:11 Central on December 16). Its ID is `86796007a7464b4ce9ea968c050f8c931509554cef8ca27165f36e1ad7f5491f`. The [reproduction check](../../src/features/ForecastResearch/features/FeatureIntelligence/utils/archiveAudit.utils.js) matched the fitted model and original validation results exactly. No retrospective score was recorded as an issued prediction.

## What survived the feature pipeline

The [archive reader](../../src/services/research/probabilistic/archive.repository.js) found 1,421 earlier reviews. It excluded 654 without opening inputs, 101 with invalid or incomplete input clocks and 11 without a compatible chart. The remaining 655 matched the original source and official settlement manifest. There were no full native V3 packets in that archive. Today’s larger registry cannot establish what was observable then.

The [900-second chart confirmations](../../src/features/Forecasting/features/TechnicalForecast/utils/chartConfirmation.utils.js) had 19 named fields across those 655 rows. Exactly five were finite numeric readings, one was a formula identifier and 13 were null throughout. The last column checks the same five-minute chart in the eight actual post-publication packets available at this snapshot, including three V2 skips.

| Confirmation               | Archive present / 655 | Live present / 8 | Treatment in this artifact                   |
| -------------------------- | --------------------: | ---------------: | -------------------------------------------- |
| `ema9Acceleration`         |                   655 |                8 | Divide by anchor                             |
| `ema9Change`               |                   655 |                8 | Divide by anchor                             |
| `obvChange`                |                   655 |                8 | Use signed BTC change                        |
| `candleVwap`               |                   655 |                8 | Natural log of anchor divided by VWAP        |
| `recentMoveInTrueRanges`   |                   655 |                8 | Available but outside reconstruction mapping |
| `vwapBasis`                |                   655 |                8 | Required text validating the VWAP formula    |
| `adx`                      |                     0 |                0 | Missing                                      |
| `awesomeOscillatorChange`  |                     0 |                0 | Missing                                      |
| `bollingerBands`           |                     0 |                0 | Missing                                      |
| `bollingerBandwidth`       |                     0 |                0 | Missing                                      |
| `bollingerBandwidthChange` |                     0 |                0 | Missing                                      |
| `diSpread`                 |                     0 |                0 | Missing                                      |
| `emaSpread`                |                     0 |                0 | Missing                                      |
| `kstChange`                |                     0 |                0 | Missing                                      |
| `macdHistogram`            |                     0 |                0 | Missing                                      |
| `macdHistogramChange`      |                     0 |                0 | Missing                                      |
| `relativeVolume5To30`      |                     0 |                0 | Missing                                      |
| `rsi`                      |                     0 |                0 | Missing                                      |
| `rsiChange`                |                     0 |                0 | Missing                                      |

These counts refer to the confirmation object only. The records also contain the anchor, clocks, chart regime, hypotheses, projected prices and other technical context. The full API can independently calculate indicators that are absent from this particular chart. The older archive cannot establish all of their input vintages.

The [reconstruction function](../../src/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils.js) requires the original Coinbase series, anchor, interval, horizon, formula identifier and four finite measurements. It returns exactly four keys under `coinbase-chart-300-v1`. Thus **one of the five finite confirmations was excluded before training, four entered, four passed and zero were eliminated during fitting**. No numeric cap, recursive feature selection, coefficient threshold or missing-value substitution reduced this model. The [trainer](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/pretraining.utils.js) sorts the reconstructed keys, checks at least 12 finite training readings and positive variation, then uses every surviving column. All four were available on every eligible row. No missingness flags were fitted.

The omitted reading measures the three-bar close change divided by ATR, with recent mean true range as a fallback. The code records no statistical rationale for omitting it. Its presence disproves the idea that only four numeric readings could be recovered. The new research view evaluates it and anchor age separately. Neither has been added to published inference.

## Timing, labels and unchanged fitted model

Of 655 eligible settlements (322 UP), 576 completed full 96-row blocks. The [last chronological fold](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/walkForward.utils.js) purged six observations from the first three stages for overlapping exposure, revision, late label or embargo windows. The final 79 unused rows are separate from the 96 original test rounds. The two-fold diagnostic further below also differs from the published validation.

| Stage               | UTC decision range, nearest minute | Rows | Actual UP / DOWN | Predicted UP / DOWN | Correct |    Brier |
| ------------------- | ---------------------------------- | ---: | ---------------: | ------------------: | ------: | -------: |
| Training            | Dec 5 13:29 – Dec 9 15:44          |  286 |        154 / 132 |            261 / 25 |     157 | 0.245966 |
| Calibration         | Dec 9 16:29 – Dec 11 03:29         |   94 |          40 / 54 |              87 / 7 |      39 | 0.261437 |
| Transform selection | Dec 11 04:14 – Dec 14 14:44        |   94 |          47 / 47 |              92 / 2 |      47 | 0.252246 |
| Original test       | Dec 14 15:29 – Dec 16 00:59        |   96 |          41 / 55 |              91 / 5 |      40 | 0.255320 |
| Unused tail         | Later compatible openings          |   79 |          36 / 43 |              77 / 2 |      36 | 0.253275 |

The target is verified official settlement UP, encoded as one. DOWN is zero. The archive checks the contract, official result, comparison of settlement price to target including equality, and availability clock. The last label in each development stage preceded the next stage's first decision. The chart and forecast compare the same scheduled round. The anchor event and receipt were available by each decision. No reversed target, shifted round, swapped column, incompatible normalization or training/inference discrepancy was observed. [Replay](../../src/services/research/probabilistic/independence.repository.js) also verified the live issues against frozen packets.

There is a material freshness difference. The decision followed the anchor event by 60.000–60.151 seconds in training and 60.000–61.670 seconds in the test. Across the entire archive 651 of 655 were at least 60 seconds old. The eight new live anchors were just 108–378 milliseconds old. Both vintages satisfy the original eligibility rule. This difference limits extrapolation to new issues. It cannot explain a major change between training and test by itself.

The [ridge fit](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/logistic.utils.js) used policy `opening-learning-v3.2`, at most 40 iterations and penalty 0.05 times the squared weight norm divided by two, added to mean binary cross-entropy. The unpenalized intercept was **+0.155323162310**, equivalent to 53.8753% UP at the training means. Each transformed input is standardized by subtracting the training mean and dividing by its population standard deviation. The last two columns give effects over the 96 test rows in log-odds. They are descriptive fitted associations.

| Fitted key in order      |               Mean |                SD | Coefficient per SD | Mean signed effect | Mean absolute effect |
| ------------------------ | -----------------: | ----------------: | -----------------: | -----------------: | -------------------: |
| `chart_ema9Acceleration` | 0.0000326886750225 | 0.000738691569933 |    +0.129326304262 |          +0.010703 |             0.067265 |
| `chart_ema9Change`       |  0.000188409506480 |  0.00125568312092 |    +0.159090904907 |          −0.047977 |             0.080920 |
| `chart_obvChange`        |      9.65945323983 |     156.360597082 |    −0.047534867358 |          −0.001012 |             0.021819 |
| `chart_vwapDistance`     |  0.000515862884245 |  0.00433530943153 |    −0.118049150328 |          +0.027735 |             0.058849 |

Raw UP probability is the sigmoid of the intercept plus the sum of standardized value times coefficient. The candidate Platt transform applied the sigmoid to −0.290786451 + 0.025403194 × raw logit. Its selection Brier was 0.255072 versus 0.252246 raw, so the artifact retained **uncalibrated** probabilities. A probability of at least 0.5 chose UP.

| UP probability (%) | Minimum | 10th percentile | Median |  Mean | 90th percentile | Maximum |
| ------------------ | ------: | --------------: | -----: | ----: | --------------: | ------: |
| Training           |   38.48 |           50.36 |  53.95 | 53.85 |           57.22 |   79.35 |
| Calibration        |   44.97 |           50.36 |  53.46 | 53.26 |           56.06 |   59.41 |
| Selection          |   47.61 |           50.19 |  53.67 | 54.01 |           55.81 |   64.62 |
| Original test      |   48.23 |           50.81 |  53.52 | 53.61 |           56.12 |   59.67 |

## Accounting for 40 correct out of 96

The frozen test probabilities ranged from 48.2282% to 59.6688%, with a mean of 53.6063%, median of 53.5238% and population standard deviation of 2.1680 percentage points. The table bins the probability of UP. Each interval includes its lower endpoint and excludes its upper endpoint. No predictions fell outside these intervals.

| Probability of UP | Calls | Correct | Accuracy |
| ----------------- | ----: | ------: | -------: |
| 48–50%            |     5 |       2 |   40.00% |
| 50–52%            |    13 |       4 |   30.77% |
| 52–54%            |    35 |      13 |   37.14% |
| 54–56%            |    32 |      13 |   40.63% |
| 56–58%            |     9 |       7 |   77.78% |
| 58–60%            |     2 |       1 |   50.00% |

UP recall was 38/41 and DOWN recall was 2/55. Balanced accuracy was **48.16%**, Matthews correlation **−0.08194** and unconditional ROC AUC **0.55388** (1,249 of 2,255 UP–DOWN pairs). Always DOWN would have scored 55/96. The skew already appeared in training with 261/286 UP calls. Each test input had only 53–66% of its training standard deviation. The combined log-odds contribution varied less in the test than in training (SD 0.08732 versus 0.14446), so weak inputs rarely outweighed the positive fitted intercept. The change in class prevalence made that tendency more expensive.

The net contribution in the test averaged −0.01055 log-odds with SD 0.08732. Of 52 rows with a negative contribution sum, 47 still fell on the UP side because of the intercept. On the 91 UP calls, 38 settled UP and 53 settled DOWN. On the five DOWN calls, two settled DOWN and three settled UP. The result was **41.67%** accuracy (ordinary 95% Wilson interval 32.31–51.66%), log loss 0.703793 and ten-bin expected calibration error 12.08 percentage points. The mean probability on UP calls was 53.88% versus 41.76% realized. Always UP would have scored 41/96.

Training UP prevalence was 53.85%, test prevalence 42.71%. A fixed 50% probability had Brier 0.250000 and the training prevalence had 0.257088. The fitted model's Brier differences were +0.005320 and −0.001768 respectively. Paired 95% exploratory bootstrap intervals across 15 two-hour UTC blocks were [−0.00353, +0.01176] and [−0.00570, +0.00189]. The data do not establish a benefit, reliable harm or a case for inversion.

The original V2 rule on all 96 was `coinbase-opening-path-v1`. It chose UP 42 times and scored 43/96. The models agreed on 45 (16 joint wins, 29 joint losses). Of 51 disagreements V3 corrected 24 and spoiled 27. Agreement of 46.88% was close to the marginal-rate expectation of 44.40%, κ = 0.0445. An independent refit using only the four readings and no V2 decisions reproduced every probability. This supports separate decision logic. Shared source data and similar errors remain possible.

The later market-regime classifier was absent on these records. The original **chart** regimes were available. Each table cell shows counts, and small groups have substantial uncertainty.

| Chart regime      | Training rows | Training UP | Test rows | Test UP | Test V3 correct |
| ----------------- | ------------: | ----------: | --------: | ------: | --------------: |
| Consolidation     |            70 |          41 |        32 |      15 |              14 |
| Exhaustion        |            53 |          30 |        16 |       6 |               5 |
| Weak bearish      |            25 |          10 |        11 |       6 |               6 |
| Strong bearish    |            22 |           8 |         7 |       4 |               4 |
| Compression       |            26 |          18 |         6 |       0 |               1 |
| Weak bullish      |            21 |          12 |         6 |       1 |               1 |
| Strong bullish    |            27 |          13 |         5 |       2 |               2 |
| Conflicting       |            11 |           7 |         5 |       3 |               3 |
| Possible reversal |            13 |           5 |         4 |       3 |               3 |
| Uncertain         |            18 |          10 |         4 |       1 |               1 |

Weighting the training UP frequency within each chart regime by that regime's test share gives 53.83%. The change in regime mix alone accounts for little of the drop to 42.71%. Rates changed within groups. These small retrospective slices cannot identify a stable cause.

## Independence of the four measurements

All six Pearson correlations use the 286 training rows. Acceleration, change, OBV and VWAP refer to the transformed columns above.

| Pair                    | Correlation |
| ----------------------- | ----------: |
| Change and VWAP         |     +0.7213 |
| Acceleration and OBV    |     +0.7131 |
| Change and OBV          |     +0.6202 |
| OBV and VWAP            |     +0.5869 |
| Acceleration and VWAP   |     +0.3925 |
| Acceleration and change |     +0.3226 |

The measurements overlap substantially, with no pair reaching the existing 0.95 absolute correlation screen. Their marginal correlations with the binary UP label were weak or unstable. The final columns below compare refitting without one measurement against the original on the same test rows. A positive Brier change means omission cost predictive performance.

| Input omitted     | Training correlation with UP | Test correlation with UP | Correct without | Brier change | Exploratory 95% paired block interval |
| ----------------- | ---------------------------: | -----------------------: | --------------: | -----------: | ------------------------------------- |
| EMA9 acceleration |                      +0.0605 |                  +0.0526 |              40 |    +0.001031 | [−0.00144, +0.00420]                  |
| EMA9 change       |                      +0.0569 |                  −0.1957 |              40 |    +0.000416 | [−0.00359, +0.00372]                  |
| OBV change        |                      +0.0307 |                  −0.0453 |              40 |    +0.000008 | [−0.00079, +0.00083]                  |
| VWAP distance     |                      −0.0034 |                  −0.2913 |              39 |    +0.002550 | [+0.00008, +0.00496]                  |

VWAP provides the strongest hint of distinct information on this split. These nominal intervals do not adjust for the many retrospective comparisons. No column has demonstrated a reliable independent advantage.

## Was selection or shrinkage too restrictive?

These **post-hoc sensitivity calculations** repeat the original split, fit preprocessing within training and run the same calibration and transform selection. They have no role in publication. To vary equivalent ridge strength λ while keeping the released solver unchanged, multiply every standardized training and scoring input by √(0.05/λ). The released 0.05 case reproduces the fitted model exactly. The fifth-input study adds only the original frozen `recentMoveInTrueRanges`.

| Research fit             | Training correct / 286 | Test UP calls | Test correct / 96 | Test Brier |
| ------------------------ | ---------------------: | ------------: | ----------------: | ---------: |
| Four inputs, λ = 0.005   |                    157 |            79 |                42 |   0.254220 |
| Published four, λ = 0.05 |                    157 |            91 |                40 |   0.255320 |
| Four inputs, λ = 0.5     |                    153 |            96 |                41 |   0.257024 |
| Five inputs, λ = 0.05    |                    163 |            74 |                39 |   0.257070 |

Reducing shrinkage yielded two more correct decisions, with a paired Brier change of −0.00110 and exploratory interval [−0.00388, +0.00165]. It still lost to 0.250000. The fifth reading's correlation with UP moved from +0.1084 to −0.1085. The larger fit's better training score and worse held-out score are consistent with overfitting. The original fit gained little even in training over an always-UP rule (157 versus 154). Weak signal, a restricted linear specification, temporal instability and sampling variation remain plausible. This sample cannot cleanly separate underfitting from unstable relationships. Standardization preserved variation in all four measured columns. No evidence indicates the training code discarded an input through a defect or that relaxing regularization would fix the bias.

A separate [two-fold study](feature-research.md) compared the complete research fit against retrained groups across 192 disjoint held-out rounds. The earlier fold is a research refit. Only the last 96 match the published test. Adding both EMA inputs corrected 21, spoiled 13 and changed Brier by −0.000974. Adding OBV and VWAP corrected 11, spoiled eight and changed Brier by −0.001691. Both contrasts had 19 two-hour blocks with lower loss and nine with higher loss (two-sided sign test p = 0.0872). Neither meets the repeated and multiple comparison standard. No corresponding paper fill evidence or independent raw-candle control was available from these archived confirmations.

## Reproduction

The [archived cohort](../../src/services/research/probabilistic/independence.repository.js) and [independence checks](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/independenceExperiments.utils.js) verify hashes, clocks and the original decision-free refit. On the matching isolated snapshot, run `pnpm research:independence --database <snapshot.db> --cache none --as-of 1797475658653 --details`. Use `historical.byPeriod.test` for the original 96. The broader `historical.heldOut` also includes the 79 unused rows. The additional refits above use the same purged stages and [paired interval method](../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/probabilityScores.utils.js). They leave the original artifact and its official score unchanged.
