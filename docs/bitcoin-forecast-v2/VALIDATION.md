# Forecast V2 validation

## Current validation boundary

The chart, round-opening issuer, monitor and research readers use Coinbase BTC-USD. Independently reported Kalshi outcomes grade contract direction. Historical studies using other prediction inputs cannot establish how the current Coinbase model performs.

## Opening-call learning review · December 5, 2026

The journal grades preserved original calls with verified outcomes for the same Kalshi contract. An outcome-only record retains its exchange receipt and publication time. Missing calls, sparse monitoring histories and contracts without verified results remain visible as gaps. [Journal tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/ForecastJournal)

## Round forecasting Phase H verification

A frozen evaluation keeps the full calendar and actual issue times. Always-UP, always-DOWN and the latest official result known at issuance are direction comparators. Scoring needs the original Coinbase forecast and verified Kalshi outcome. Any historical figure from a cohort that included removed calls requires a fresh calculation. [Evaluation protocol](round-evaluation-protocol.json) · [Archive tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundEvaluation/FreezeRoundEvidence.test.js)

## Round forecasting Phase G verification

**Live Coinbase feed.** A separate browser session opened the local development dashboard with its normal public Coinbase candle and ticker endpoints. Kalshi, round storage and the external WebSocket were isolated. The chart received 180 candles and displayed 22 markings with the default settings, including the detected range compression and its bullish and bearish objectives. Marking counts depend on the incoming prices and the selected window.

With only the deterministic Coinbase candle fixture available, the same desktop and mobile checks showed 23 markings. Expanded-chart settings and the inspector remained clickable through round switches. Overlay choices persisted across those switches.

**Recorded-round reads.** The chart history and round endpoint suites passed 11 tests. The chart exercises multi-page reads at one server cutoff, duplicate opening IDs, full retry after a page failure, rejection of changed source or cutoff, cancellation when changing rounds, live rollover, and historical refresh frequency. The endpoint suite uses an in-memory database to exercise the original issue, risk history and official settlement at different cutoffs. The selector test keeps a completed round pinned across rollover and returns it to live. [Chart history tests](../../src/features/Forecasting/features/RoundForecast/__tests__/ChartHistory/ReadChartRoundHistory.test.jsx) · [Endpoint tests](../../src/features/Forecasting/features/ChartAnnotations/__tests__/RoundHistory/ReadRoundAnnotations.test.js)

## Round forecasting Phase F verification

**Geometry and identity.** Workflow tests use the actual market, pattern, indicator, forecasting and round evidence owners. They verify source and receipt alignment, observed range coordinates, pivot confirmations, break/retest/reclaim on both sides, original pattern and flagpole anchors, neckline slope, paired price/RSI geometry, MACD/volume attribution, conditional path knots, terminal ranges and time-only fills. Revisions keep entity identity. A changed source, recording, provenance or cutoff cannot borrow another stream's geometry. A cold read of an older checkpoint can establish only the fields and publication clocks available at that vintage. [Annotation tests](../../src/features/Forecasting/features/ChartAnnotations/__tests__)

## Round forecasting Phase E verification

The monitor measures Coinbase price movement against the original round call and the verified Kalshi target. Tests exercise causal inputs, unavailable evidence, both call directions and empirical warning thresholds. A stored outcome alone is ineligible for warning analysis. [Monitoring tests](../../src/features/Forecasting/features/RoundForecast/__tests__/RoundThesis) · [Warning coverage](recovery-warning-replay.md)

## Round forecasting Phase D verification

Opening and storage tests cover partial writes, concurrent observers, immutable decisions, late contract references, receipt clocks and restart. The two eligible inputs are native Coinbase candle evidence and verified Coinbase trade history. [Issuer tests](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningDecision) · [Repository tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundOpenings)

## Round forecasting Phase A verification

Round-based verification distinguishes opening issuance, prices and chart structure at the cutoff, warnings published during the round and the eventual Kalshi outcome.

## Subphase E historical verification

The historical chart-only verification did not establish a prospective advantage for the current model. The native Coinbase history and warmup checks establish which candles were available by the cutoff. [Coinbase history verification](recovery-history-validation.md)

## Technical-only refactor · Subphase B

At the second test of a 100 peak, the synthetic three-minute forecast issued a developing double top with a projected price of 98.52. The mirrored second trough at 100 issued a developing double bottom at 101.50. Each call preceded the neckline break. Successive receipts confirmed the same formations, then recorded their failure. A separate adverse close invalidated the developing top. An ascending triangle issued a bullish projection ahead of its breakout, while continued compression could issue a neutral point with a two-sided range. A higher-timeframe conflict or strengthening opposing momentum could withhold the point entirely. [Pattern and projection tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ForecastChartPatterns.test.js)

Holding all 33 candles' OHLC values fixed and changing only ordinary volume in the final five moved the same 60-second triple-top displacement from −1.235 to −2.280. Public-entry tests compare complete serialized issues under changed pressure, contract and model inputs. They also compare each issue to an independent replay of its receipt prefix, including a late correction, and verify same-cutoff retries and insufficient subminute resolution. The command tests cover both public candle warmup and a price feed outage. [Receipt and independence tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ObserveChartCutoffs.test.js) · [REST input tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/PriceInputs/PrepareChartPriceHistory.test.js) · [Command tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/RunChartForecast.test.js)

In a local Node 24.20.0 timing run with 180 native spot candles advancing one minute at a time, initial, median and 95th percentile observation times were 14.4 ms, 3.4 ms and 4.7 ms. Measurements excluded network time, runtime startup and serialization.

## Recorded venue coverage

A December 1 venue-only check found 12 Coinbase and 12 Bybit noncandidate windows with measurable trade pressure. A subsequent recorded study included 12 eligible Coinbase windows out of 12 and 11 eligible Bybit windows out of 12. A stale Bybit tape excluded the remaining window. These counts establish venue coverage only.

In the earlier archive inventory, a quote needed its original receipt clock to enter a decision. Counts include repeated appearances across exported snapshots.

| Source and interval                                            | UTC dates with observations |              Archived appearances | Receipt eligibility                                                                               |
| -------------------------------------------------------------- | --------------------------- | --------------------------------: | ------------------------------------------------------------------------------------------------- |
| Coinbase, event-time BTC-USD quote                             | 10 dates, Sep 15–Nov 4      |                    1,350 accepted | Quote and receipt clock verified. A further 1,302 failed quote or clock validation.               |
| Coinbase, native 1-minute OHLCV                                | 15 dates, Sep 14–Nov 4      |                  476,460 excluded | Batch receipt absent.                                                                             |
| Coinbase and Bybit, trade flow, depth or liquidation snapshots | 12 dates, Sep 15–Nov 4      | 2,652 per recorded aggregate type | Aggregates lack the original executions, book frames or liquidation frames needed for raw replay. |
| Bybit, ticker and open interest                                | 12 dates, Sep 15–Nov 4      |          2,641 per field excluded | Individual ticker receipt absent.                                                                 |

## Kalshi contract verification

Kalshi reported a $58,872.49 opening target and a $58,906.69 final value with a YES result for the November 30 17:30–17:45 EST market. The following 18:00–18:15 EST market published a $59,253.93 target. The reviewed contract terms leave exact halfway rounding unspecified. [Verified contract rules](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementRules.utils.js)

## Phase 5B multi-date directional comparison

Price-direction comparisons freeze the horizon, issue cutoff and comparator inputs before scoring. No matched evaluation retained here establishes that a current Coinbase variant beats zero change or simple momentum.

## Phase 5C event probabilities and timing

The event study design freezes an eligible opportunity before labeling occurrence, then measures timing for observed events with enough follow-up. Censored paths and missing observations require explicit counts.

## Phase 7 presentation and monitoring

The presentation distinguishes native prices, chart projections, warning times and verified exchange outcomes. An older Coinbase call had a hypothetical sale opportunity priced from the Kalshi book. [Recorded case](reversal-replay.md)

## Phase 8A historical evidence

The historical development review found insufficient evidence to replace the incumbent. Promotion requires a fixed protocol, independent later data and matched eligible forecasts.

## Phase 8A.2 registered untouched evaluation

Phase 8A.2 registered its calendar on December 1 at 06:42:22.280 UTC. Later observations cannot retroactively supply forecasts that were missing at issuance. No candidate qualified for prospective rollout.

## Phase 8B controlled rollout

The December 1 decision retained the incumbent. A new eligible candidate needs its own prospective evaluation.

## Frozen evaluation design for subsequent phases

**Sampling unit and eligibility.** Form the directional sample on a predeclared UTC decision grid or an explicitly versioned sampling schedule independent of target, trade, outcome and model output. Evaluate the market on that grid even without an eligible contract. For settlement, also build a paired panel of actual contracts at 12, 9, 6, 3 and 1 minute before close. Record requested and actual cutoff, production output timestamp and observed latency. An absent checkpoint is an exclusion with a reason. Never substitute a later, better-informed forecast. Report counts by checkpoint and equal-weight checkpoint averages, as well as contract-group-weighted pooled results. Keep dense intrawindow decisions as a separate panel for lead-time analysis.

**Dataset identity.** Freeze feed/source/venue, currency and basis definition, source archive/content digests and sequence cutoff, event/receipt chronology, label revision cutoff, feature and rule versions, code commit, folds, clock convention, seeds, candidate configurations and model hashes. Publish scheduled/eligible/issued/labeled/scored counts, missing inputs and reasons by source, horizon, time period and regime. Keep the production forecast exactly as issued with its version and `modelUsed` or equivalent applied/fallback metadata. Separate any deterministic reconstruction and record replay mismatch. Synthetic and retrospective supplements get separate provenance and eligibility reports. Frozen manifests identify the dataset used for each reported score.

**Observation integrity.** Only admit facts known by the decision cutoff. Verify exchange and ingestion times, source identity, freshness, gaps, revisions, duplicate IDs and clocks. A later receipt, corrected candle, completed candle at a still-open cutoff or later-confirmed swing cannot enter an earlier feature vector. Archive immutable issued forecasts and labels separately. Compare live and replay snapshots at the same as-of time, including outage and restart cases. Preserve source-specific price and quote currency.

**Targets.** Fix the price series, horizon and time tolerance before fitting. Report signed log return, displacement in USD, absolute move, and up/down/neutral endpoint events with a predeclared tie/deadband convention. Learn any neutral band on training data or freeze an ex ante rule. Touch uses the first observable hit in the interval, while persistence requires the declared dwell time or consecutive observations beyond a level. Define reversal against the pre-existing trend, its required counter-move and confirmation, and breakout against the pre-existing zone, tolerance and holding rule. Freeze these definitions, pattern completion/invalidation/expiry rules and competing-event/tie policy before seeing outcomes. Missing or interval-censored paths stay labeled as such. An OHLC bar touching both levels does not identify the first hit. MFE/MAE, objective reach and time-to-event need sufficient path coverage. The contract outcome uses its official rule version and verified resolution. An observed candle close, endpoint direction and average settlement value have distinct labels.

**Leakage and uncertainty.** Split chronologically by whole contract and intersecting outcome/path windows, also across horizons and non-contract snapshots. Purge any training label whose observation/publication crosses the next fold, including open pattern outcomes. Size an embargo for overlapping horizons and empirically justified dependence, and freeze it before final evaluation. Fit transformations, feature selection, class thresholds and basis/error models on training periods only. Use later validation/calibration blocks for candidate selection, abstention rules and probability calibration. Roll forward through multiple validation periods, then score the frozen selection once on untouched, later data. Report independent contracts, periods, both classes and rare-event counts; estimate paired uncertainty using contiguous time blocks that keep grouped contracts and market dependence intact. Archive the block length/seed. Count repeated lookups, candidates and subgroup tests; predeclare primary comparisons and apply multiplicity control to confirmatory claims.

### Comparators and uncertainty

Prespecify zero-change and momentum price estimates using the observations available at issuance. For Kalshi outcomes, compare direction against simple side baselines on the same contracts. Report each model’s coverage alongside paired scores.

### Metrics, slices and evidence of anticipation

- **Endpoint and distribution.** Report future-return and price MAE, settlement-average MAE, expected absolute move error, signed displacement bias, direction accuracy and class balance at each horizon. Use pinball loss for predicted quantiles and report actual central interval coverage alongside mean width; wide intervals can attain high coverage trivially. Evaluate directional and settlement probability Brier scores and log loss separately, with explicit event definitions and documented numerical clipping only for probabilistic outputs. Show count-weighted reliability curves/bin support, calibration error, classwise scores for neutral outcomes and errors by regime.

- **Events.** Report reversal precision/recall, breakout and completion accuracy, class prevalence, confusion counts, false alarms, endpoint versus touch and hold reliability, measured objective versus invalidation, and timing against the horizon. Track failed, invalidated and expired candidates alongside completed patterns. Use minimum sample requirements or pooled/shrunk estimates with uncertainty for sparse patterns. Pattern geometry quality has no probability metric until related to observed outcomes and calibrated.

- **Subsets.** Prespecify near/far signed target margin relative to as-of forecast scale, currently losing-side calls, developing reversals, continuation, unconfirmed versus confirmed formations, futures support versus contradiction, high/low volatility, and disagreement across timeframes. Derive thresholds from training data or fixed domain units. Report counts, coverage, paired uncertainty, wins rescued and losses introduced. Evaluate close-to-target conditions across every checkpoint; avoid averaging late high-accuracy calls into a claim about early forecasting.

- **Lead time.** Use timestamped issued calls on the same sampling schedule with a preregistered decision threshold and persistence requirement. For each candidate episode record first actionable call, first later observed price crossing, first observable pattern confirmation, incumbent's first switch to the same side, and official settlement. Report each event time minus V2 call time, including negative leads, misses, false early calls and switches that later reverse. Separate success-conditioned lead-time distributions from coverage and precision across all opportunities. A missing crossing or incumbent switch is censored; report its count separately. Gaps between sampled observations impose timestamp bounds. Five checkpoints alone cannot establish second-level anticipation.

- **Operations.** Track flip rate at fixed horizons, forecast changes under identical replay inputs, inference p50/p95/p99 latency including feature generation, missed deadlines, service errors, freshness, source gaps, out-of-domain rates, model/fallback attribution and version coverage. Deterministic replay and identical model/feature digests must agree within declared numerical precision.

### Promotion decision

Before final testing, freeze a limited set of supported horizons, primary endpoint and settlement losses, uncertainty method, minimum independent sample and rare-event counts, latency/freshness budgets, coverage floor, calibration tolerances and non-inferiority margins. Determine sample needs from precision/power against a predeclared useful effect; old settlement experiment minima do not qualify V2. Log all gates, revisions and permitted exploratory analyses.

After offline evaluation, collect a fresh, fixed-version shadow cohort with immutable prospective predictions and source snapshots. Compare outcomes after they mature. A failed, inconclusive or underpowered gate retains comparison/research status. A new tuned candidate needs fresh evidence. Explicit approval is required to change the served forecast. Trading execution has a separate authorization boundary.
