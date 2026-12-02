# Bitcoin Forecast V2 project state

## Round forecasting Phase H checkpoint

On December 2, 2026 the offline evaluation froze 34 scheduled rounds before scoring. All three eligible pre-round predictions selected UP. Two won, tying always-UP on the same contracts. Four earlier records were legacy PASS decisions, six were recorded misses and 21 had no opening record. The three original calls had zero eligible economic exit comparisons. The evidence supports retaining the existing forecast and exit rules. [Measurements and reproduction](VALIDATION.md#round-forecasting-phase-h-verification)

The [protocol](round-evaluation-protocol.json) fixes the time windows, comparators, exclusions and two archived price panels. The [round evaluation command](../../scripts/research/evaluate-rounds.mjs) freezes the read-only [archive extract](../../src/services/research/roundEvaluation/roundEvaluationArchive.service.js), verifies its SHA-256 and reports chronological folds. [Opening scoring](../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundOpeningEvaluation.utils.js), [identity and receipt validation](../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils.js), [monitoring scoring](../../src/features/ForecastResearch/features/EventDatasets/utils/roundMonitoringEvaluation.utils.js) and [exit economics](../../src/features/ForecastResearch/features/EventDatasets/utils/roundExitEvaluation.utils.js) own their respective measures. The [level replay](../../scripts/research/evaluate-boundary-events.mjs) uses the [first forecast per boundary](../../src/features/ForecastResearch/features/EventDatasets/utils/distinctBoundaryEvaluation.utils.js). The annotation replay also measures the forecast-to-chart computation. The README and package scripts route the new commands.

**Next evidence checkpoint.** The [forward lock](round-forward-lock.json) pins the incumbent heuristic, its working-source digest and a verified local source archive before enrollment. It reserves December 3 at 00:00 UTC through December 4 at 00:00 UTC for 96 scheduled rounds, with an outcome receipt cutoff of December 5 at 00:00 UTC. Preserve original issues, recorder coverage, verified settlements and executable quotes. Verify which source and model configuration produced those records before attributing a score to the locked candidate. The development command reads only the December 2 window. The separate Phase 8A.2 study retains its own calendar and journal.

## Round forecasting Phase G checkpoint

On December 2, 2026 the dashboard connected engine annotations to the price chart. The default view follows the source of analysis and draws eligible markings automatically. Users can inspect a formation, price level, projection or recorded event from the chart or its keyboard-accessible selector. A completed round retains its own original issue and chronology. Coverage depends on recorded round evidence and available price observations. [Chart workflow](FEATURES.md#reading-chart-markings) · [Architecture](ARCHITECTURE.md#displaying-chart-markings) · [Verification](VALIDATION.md#round-forecasting-phase-g-verification)

The [dashboard](../../src/app/_dashboard/TradingDashboard.jsx) supplies market and saved round evidence. [MarketData](../../src/features/MarketData/MarketData.jsx) selects the price series and separates historical prices from the live feed. [PriceChart](../../src/features/MarketData/features/PriceChart) owns display options, native-axis geometry, evidence selection and the detail panel. [RoundForecast](../../src/features/Forecasting/features/RoundForecast) owns the chart round selector and its read lifecycle. The [round history client](../../src/services/research/roundAnnotations/roundAnnotations.client.service.js) reads complete server vintages.

### Phase H starting point

At the next authorized phase, inventory the original pre-round issues and matching official outcomes. Freeze a chronological cohort, baseline definitions and comparison rules before scoring. Report opening direction and abstention coverage separately from recovery estimates, realized exit economics and rendering performance. A correct chart placement supplies no measurement of predictive accuracy. [Implementation sequence](PLAN.md#repository-implementation-sequence)

## Round forecasting Phase F checkpoint

On December 2, 2026 the live forecast hook, chart CLI and protected round-history endpoint gained a shared annotation contract. It preserves the detector's actual coordinates, the time they became visible, the source and timeframe, and the distinction between observed prices and projections. Recorded openings, sale recommendations, actual fills and official outcomes retain separate identities. [Architecture](ARCHITECTURE.md#chart-annotation-infrastructure) · [Contract and paging](FEATURES.md#chart-annotation-contract) · [Verification](VALIDATION.md#round-forecasting-phase-f-verification)

### Phase F files

- [ChartAnnotations](../../src/features/Forecasting/features/ChartAnnotations) owns the contract and deltas in `chartAnnotationContract.utils.js`, the `marketChartAnnotations` and `roundChartAnnotations` entry points and the `structureAnnotations`, `patternAnnotations`, `momentumAnnotations`, `forecastAnnotations` and `roundAnnotations` adapters. Its tests exercise geometry, indicator panels, revisions, source switches, stored rounds and chronological archive replay.
- [TechnicalForecast](../../src/features/Forecasting/features/TechnicalForecast/utils) owns the optional detector details in `chartForecast.utils.js`, chart confirmation and hypothesis attribution in `chartConfirmation.utils.js` and `chartHypothesis.utils.js`, original pattern anchors in `chartPatterns.utils.js` and retained zone-event publication clocks in `structureZoneSession.utils.js`. Older checkpoints can still supply the evidence they retained.
- The [live session](../../src/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils.js), [hook](../../src/features/Forecasting/features/LiveEstimates/hooks/useLiveChartForecast.js), [CLI](../../scripts/chart-forecast.mjs) and their [live](../../src/features/Forecasting/features/LiveEstimates/__tests__/LiveChartForecast/ObserveLiveChart.test.jsx) and [CLI](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/RunChartForecast.test.js) tests expose the market snapshot. The [round API](../../src/app/api/research/round-annotations/route.js), [monitoring store](../../src/services/research/roundMonitoring/roundMonitoring.repository.js), [repository](../../src/services/research/research.repository.js) and [page validation](../../src/services/research/research.validation.js) serve historical annotation pages. The README, plan, architecture, feature register, validation and this state file describe the checkpoint.

The Phase F verification files under ChartAnnotations are `ReviseChartAnnotations.test.js`, `ReadForecastAnnotations.test.js`, `InspectPatternGeometry.test.js`, `ReadRoundAnnotations.test.js`, `AnnotateMarketStructure.test.js` and `replayChartAnnotations.mjs`. [Test directory](../../src/features/Forecasting/features/ChartAnnotations/__tests__)

### Phase G starting point

After authorization, connect the live and historical annotations to the matching PriceChart series. Apply revisions by ID, give observed prices and projected paths distinct visual treatments, and add the requested overlay controls and keyboard-accessible evidence details. Exercise source and timeframe switching, projected time extents, zoom, pan, resize, manual drawings and completed-round paging at desktop and mobile sizes. Use a time-only marker for any trade or contract event without a corresponding observed BTC price. [Implementation sequence](PLAN.md#repository-implementation-sequence)

## Round forecasting Phase E checkpoint

The collector and dashboard now record how the immutable opening holds up as the round develops. They distinguish the opening, current technical risk, conditional recovery, hypothetical advice, a recorded holding, an actual simulated exit and the official outcome. New observations have their own clocks and identifiers. Account and order writers continue to use their existing inputs. [Architecture](ARCHITECTURE.md#monitoring-an-issued-round) · [Fields](FEATURES.md#round-thesis-and-position-assessments) · [Validation](VALIDATION.md#round-forecasting-phase-e-verification)

**Evidence limits.** The October panel supports a small retrospective evaluation of technical warnings. No archived contract exits qualified for after-cost comparison. The live parser does not currently supply all trading-rule evidence, and there is no calibrated recovery distribution or validated expected hold value for an unresolved outcome. Verified closing readings can sometimes determine a losing DOWN payout before close. The application can display elevated risk while economics remain unavailable.

### Phase E files

The [environment example](../../.env.example) lists the three advisory-only cost and margin settings. The [advisor quote utility](../../src/features/SimulatedTrading/features/TradingAdvisor/utils/tradingAdvisor.utils.js) widens the JavaScript type of its existing numeric contract limit, allowing the monitor to price the actual quantity held.

- [RoundForecast](../../src/features/Forecasting/features/RoundForecast) adds `roundThesis.utils.js`, `roundStructureAssessment.utils.js`, `roundRecovery.utils.js`, `roundPosition.utils.js`, `RoundMonitoring.jsx`, `useRoundMonitoring.js` and `useRoundRequest.js`. The existing `useOpeningRound.js` shares the round-safe poller. [settlementRules.utils.js](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementRules.utils.js) supports explicit verification of finalized terms.
- [Monitoring services](../../src/services/research/roundMonitoring) own the shared observer, trusted web worker, browser client, append-only store and read-only position evidence. The [opening service](../../src/services/research/openingRound/openingRound.service.js) shares its receipt-dated feeds. [roundRequest.service.js](../../src/services/research/openingRound/roundRequest.service.js) serves the [opening](../../src/app/api/research/opening-round/route.js) and [monitoring](../../src/app/api/research/round-monitoring/route.js) routes. [Research repository](../../src/services/research/research.repository.js) · [Schema](../../src/services/research/research.schema.js)
- The [collector](../../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector.js) and [collector runtime](../../scripts/collect-research.runtime.js) observe the active round. [TradingDashboard.jsx](../../src/app/_dashboard/TradingDashboard.jsx), [Forecasting.jsx](../../src/features/Forecasting/Forecasting.jsx) and [forecasting.scss](../../src/features/Forecasting/assets/forecasting.scss) display the original and updated assessments.
- [RoundThesis, PositionAdvice and RoundMonitoring tests and replay](../../src/features/Forecasting/features/RoundForecast/__tests__), [collector restart tests](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector/RunPersistentCollector.test.js) and the [two-connection replay](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundOpenings/helpers/replayOpeningWrites.mjs) exercise the new workflow. The root README and the plan, architecture, feature register, validation and state documents describe this checkpoint.

### Phase F starting point

After authorization, define a versioned annotation contract with stable IDs, source, timeframe, detector version, observation and availability times, anchor geometry, and a reference to the opening or later assessment. Populate it from the existing zone, formation, boundary and path records. Verify that a chronological replay reproduces anchors and lifecycle revisions, and that projected points are distinguishable from observed prices. The chart rendering and overlay controls are Phase G. [Implementation sequence](PLAN.md#repository-implementation-sequence)

## Round forecasting Phase D checkpoint

**December 1, 2026 · Immutable opening prediction.** The dashboard and collector now drive one durable round issuer. It freezes the technical outlook at the scheduled open, saves its source, evidence and scenarios, and attaches at most one UP, DOWN or PASS when a verified reference is available. The original is readable by round key after reload, contract selection, later prices or settlement. A late start can show a missed opening. If an original exists but its reference never arrived before close, the stored technical outlook remains available. [Architecture](ARCHITECTURE.md#immutable-round-openings) · [Record fields](FEATURES.md#original-round-record) · [Verification](VALIDATION.md#round-forecasting-phase-d-verification)

The opening uses the primary path's conditional closing average. A directional call can have opposing alternatives. Its probability remains unestimated. Opening reconstruction on the October panel confirmed twenty-four technical issues and twelve primary routes. Missing original index and reference evidence prevented authentic historical contract calls. Opening accuracy and trading value still require prospectively recorded openings and official outcomes.

### Phase D files

- Round forecasting owns `roundSchedule.utils.js`, `roundOpening.utils.js`, `useOpeningRound.js` and `OpeningPrediction.jsx`. The dashboard and `Forecasting.jsx` wire the readout into the existing view, with responsive rules in `forecasting.scss`. `pricePathEvidence.utils.js` retains qualified structural facts on flat openings. [Round forecasting](../../src/features/Forecasting/features/RoundForecast) · [Dashboard](../../src/app/_dashboard/TradingDashboard.jsx)
- The [openingRound services](../../src/services/research/openingRound) implement input selection, the shared observer, trusted web feed acquisition, browser requests and the durable store. The [API route](../../src/app/api/research/opening-round/route.js), [research repository](../../src/services/research/research.repository.js) and [schema](../../src/services/research/research.schema.js) provide authenticated access and additive storage.
- [runResearchCollector.js](../../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector.js) and [collectorStructure.service.js](../../src/services/research/collectorStructure.service.js) connect the opening observer to existing trusted feeds and source-specific structural checkpoints. The chart archive, advisor and paper-account workflows retain their own contracts.
- Tests cover [opening decisions, archive replay, HTTP and dashboard behavior](../../src/features/Forecasting/features/RoundForecast/__tests__), [concurrent database writers](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundOpenings) and [collector restart](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector). The README, plan, architecture, feature register, validation and this state file describe Phase D.

### Phase E starting point

After authorization, implement timestamped monitoring assessments that reference the immutable opening. Compare current source-matched structural evidence, invalidations, objective progress and time to recover against the original for either side. For position advice, distinguish a confirmed holding from a hypothetical position and qualify any exit using executable price, size, fees and the value of holding. Exercise ordinary retracements, genuine reversals, successful and failed reclaims, missing quotes, actual exits and settlement. Keep each assessment, recommendation and fill independently identifiable. [Phase E scope](PLAN.md#repository-implementation-sequence)

## Round forecasting Phase C checkpoint

**December 1, 2026 · Independent price paths, boundary events and conditional recovery.** Each issue uses one price anchor and one family of trajectories for every horizon. The technical engine can describe a temporary break and return, a retest or a sustained break, even when alternative paths finish at the same price. The Kalshi adapter applies the target and observed closing seconds afterward. The dashboard hook computes the assessment, the chart CLI can print it, and the collector can emit a separate report. The existing chart forecast and paper-account decision inputs passed byte-for-byte replay checks. [Architecture](ARCHITECTURE.md#independent-price-paths) · [Fields](FEATURES.md#independent-price-paths-and-conditional-recovery) · [Verification](VALIDATION.md#round-forecasting-phase-c-verification)

The primary price path had greater mean absolute error than unchanged price on both previously inspected panels. An unresolved direction can still produce eligible conditional scenarios. There is no validated joint model for weighting them or assigning breakout, recovery or settlement probabilities. The tested BRTI recordings supply limited official-outcome coverage. These results support inspecting the paths and collecting more evidence. The live odds and paper policies continue to use the incumbent settlement projection.

### Phase C files

- Independent forecasting in `TechnicalForecast/utils` uses `pricePathEvidence.utils.js`, `pricePaths.utils.js`, `assessPricePaths.utils.js`, `pricePathEvents.utils.js`, `boundaryCloseEvents.utils.js` and `observedPricePathEvents.utils.js`. [Technical forecasting](../../src/features/Forecasting/features/TechnicalForecast/utils)
- The live implementation uses `useLiveChartForecast.js`, `liveChartForecast.utils.js`, `chartSettlement.utils.js`, `pricePathAverage.utils.js`, `pricePathSettlement.utils.js` and the rational comparison in `marketSpecification.utils.js`. [Live estimates](../../src/features/Forecasting/features/LiveEstimates) · [Market specification](../../src/features/MarketData/utils/kalshi/marketSpecification.utils.js)
- Entry points and research include `package.json`, `chart-forecast.mjs`, `collect-research.runtime.js`, `runResearchCollector.js`, `collectorStructure.service.js`, `evaluate-price-paths.mjs` and the native-settlement replay. [Research commands](../../scripts/research) · [Collector](../../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector.js)
- Verification extends the chart CLI, live hook, collector and native-replay suites, and adds price-path, boundary-event and settlement fixtures and an archived boundary replay. The README and the plan, architecture, feature register, validation and state documents describe this checkpoint. [Technical forecast tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__) · [Live estimate tests](../../src/features/Forecasting/features/LiveEstimates/__tests__)

### Phase D starting point

After authorization, implement one durable opening issuer shared by the dashboard and collector. Key it to the round and source, freeze the technical issue at the opening opportunity, then append the first eligible UP, DOWN or PASS decision with its receipt-dated official reference. Record missed openings explicitly. Exercise duplicate and concurrent requests, missing and late references, restart, contract switching and replay in isolated storage. Later observations and settlement should continue to reference the original opening issue. The Phase D acceptance gate is in the [implementation sequence](PLAN.md#repository-implementation-sequence).

## Round forecasting Phase B checkpoint

**December 1, 2026 · Persistent technical structure.** The live application and collector track the observed range, support and resistance, pattern lifecycles and their evidence for a source and timeframe. A zone can survive the eviction of its seed candle, change role after a break and retest, or be reclaimed. A pattern retains its original anchors after later geometry changes and can complete its issued objective. Source-specific checkpoints support restart. The CLI exposes this evidence with `pnpm forecast:chart --structure`. [Current architecture](ARCHITECTURE.md#persistent-technical-structure) · [Plan](PLAN.md#round-based-forecasting-refactor) · [Feature register](FEATURES.md)

**Evidence and limits.** A byte comparison against the pre-B source matched all twelve recorded chart issues covering 120 horizon forecasts and all 81 settlement observations from five native captures. Thirty-three of those settlement observations supplied modeled odds. A deterministic comparison on both sides matched the full trading inputs, two paper decisions through fill and settlement, and six adviser decisions including buys, holds, sells and a no-fill. These checks establish compatibility on the exercised inputs. Live odds still use the existing settlement path assumption. Phase B supplies descriptive structural evidence. Opening calls, conditional recovery estimates, exit advice tied to an opening thesis, and educational overlays belong to later phases. [Verification results](VALIDATION.md#round-forecasting-phase-b-verification)

### Phase B files

| Responsibility                    | Changed files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Price and structural observations | The [TechnicalForecast utilities](../../src/features/Forecasting/features/TechnicalForecast/utils) include `chartForecast.utils.js`, `chartPriceHistory.utils.js`, `chartPriceInput.utils.js`, `marketStructure.utils.js`, `structureHistory.utils.js`, `technicalStructure.utils.js`, `structureZones.utils.js`, `structureZoneSession.utils.js`, `zoneBoundaries.utils.js`, `zoneEvidence.utils.js`, `chartPatterns.utils.js`, `patternLifecycle.utils.js` and `patternCheckpoint.utils.js`.                                                                                                                                                                                                 |
| Live use and browser storage      | [useTechnicalStructure.js](../../src/features/Forecasting/features/TechnicalForecast/hooks/useTechnicalStructure.js), [browserStructureStore.utils.js](../../src/features/Forecasting/features/TechnicalForecast/utils/browserStructureStore.utils.js), [useLiveChartForecast.js](../../src/features/Forecasting/features/LiveEstimates/hooks/useLiveChartForecast.js), [liveChartForecast.utils.js](../../src/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils.js) and [useMarketData.js](../../src/features/MarketData/hooks/useMarketData.js).                                                                                                                     |
| Automatic warmup                  | The [history route](../../src/app/api/market/structure-history/route.js), [client subscription and refresh policy](../../src/services/marketStructureHistory), [coinbase.service.js](../../src/services/coinbase/coinbase.service.js) and the [benchmark history services](../../src/services/kalshi/benchmarkHistory) in `benchmarkHistory.service.js`, `benchmarkHistory.validation.js` and `benchmarkStructureHistory.service.js`.                                                                                                                                                                                                                                                          |
| Collector and CLI                 | [runResearchCollector.js](../../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector.js), [collectorStructure.service.js](../../src/services/research/collectorStructure.service.js), [collectorStorage.service.js](../../src/services/research/collectorStorage.service.js) and [chart-forecast.mjs](../../scripts/chart-forecast.mjs).                                                                                                                                                                                                                                                                                                                             |
| Verification                      | [Zone replay](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Zones/TrackPersistentZones.test.js), [pattern tracking](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Patterns/TrackChartPatterns.test.js), [warmup, checkpoint and recorded replay suites and replay helper](../../src/features/Forecasting/features/TechnicalForecast/__tests__/StructureHistory), [feed history](../../src/features/MarketData/features/MarketFeeds/__tests__/StructureHistory/LoadStructureHistory.test.js) and [collector restart](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector/RunPersistentCollector.test.js). |
| Documentation                     | The [README](../../README.md), [plan](PLAN.md), [architecture](ARCHITECTURE.md), [feature register](FEATURES.md), [validation](VALIDATION.md) and this state file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Phase C starting point

1. After authorization, define one independent path issue from a frozen price anchor, the Phase B entity versions, the observed range, volatility and elapsed time. Give the 30-second, 1-, 3-, 5-, 10- and 15-minute summaries and the exact remaining duration a common time axis and path identity. Record the price source, availability cutoff and uncertainty assumptions.
2. Build mirrored causal fixtures in which a temporary break and reclaim and a sustained break finish at the same terminal price. Exercise first touch, close beyond, adverse duration, time to reclaim and subsequent range entry. Keep unknown intrabar order and incomplete coverage explicit. Score the original path against later observations only after its payload is frozen.
3. Let the technical evaluator inspect structural boundaries. Let the Kalshi adapter apply an official target and known BRTI closing seconds to the same paths. Compare closing-average projections with the existing exact slot and rounding cases. Use qualitative scenarios when training support is insufficient. Freeze the event definition, sample eligibility and evaluation splits before estimating breakout or recovery probabilities.
4. Recheck the present chart/trading input contracts on the same recorded cutoffs. Report the affected files, observed coverage, numerical limits and paired baseline results, and stop at the Phase C review before beginning round issuance.

## Round forecasting Phase A checkpoint

**Historical checkpoint, December 1, 2026.** Phase A completed the audit and paused before implementation. The [revised plan](PLAN.md#round-based-forecasting-refactor) and its [full specification](ROUND_SPECIFICATION.md) govern the round-based refactor. The live product at this checkpoint presented each new chart issue and its settlement projection. A same-contract synthetic replay reproduced a change from bullish to uncertain to bearish in 20 seconds at a fixed horizon. The project had no persisted opening call, conditional recovery estimator or engine-driven educational overlay. [Audit](ARCHITECTURE.md#round-forecasting-runtime-audit) · [Verification](VALIDATION.md#round-forecasting-phase-a-verification)

The audit used the working tree on `main` at `eb6f66d`, with 453 pre-existing Git status entries including staged changes, unstaged changes and untracked implementations. The working tree contains the chart-only cutover and later replay work. A review of HEAD alone would describe a different runtime.

**Phase A files**

- [PLAN.md](PLAN.md) and [ROUND_SPECIFICATION.md](ROUND_SPECIFICATION.md) hold the implementation sequence, phase boundaries and complete supplied requirements.
- [ARCHITECTURE.md](ARCHITECTURE.md#round-forecasting-runtime-audit) traces execution, identifies components to retain or replace and assigns ownership.
- [FEATURES.md](FEATURES.md#round-forecasting-data-contracts) defines the evidence, opening, monitoring, recommendation and annotation contracts proposed for subsequent phases.
- [VALIDATION.md](VALIDATION.md#round-forecasting-phase-a-verification) records the reproduction, baseline checks and future evaluation design. This state file records the checkpoint and handoff.
- The [domain ownership guide](../architecture/features.md#dashboard-domains) corrects the old dashboard reference to a journal reducer and background checkpoint writer.

**Decisions and current limitations.** Keep chart-only input isolation, existing pattern and indicator calculations, exact BRTI settlement mechanics, historic evidence and current automated execution. Extend zones and pattern identity across windows and restarts. Derive future events from coherent price paths, store one immutable opener and append monitoring and recommendations. The existing one-hour live lookback cannot warm the required longer context. Source/timeframe compatibility constrains chart rendering. A process must actually observe an opening to claim an as-issued prediction. The historical chart-only evaluation had one settled contract paired with eligible odds. No evidence currently reported here validates opening accuracy, calibrated break or recovery probabilities, or economic gains from early exits.

### Phase B starting point

1. After authorization, start with [zone discovery](../../src/features/Forecasting/features/TechnicalForecast/utils/structureZones.utils.js), [frame construction](../../src/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils.js), the [chronological pattern session](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPatterns.utils.js) and their [existing tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__). Freeze the current tests for wick penetration, close breaks, retests, adjacent contacts and late confirmations.
2. Add a deterministic price series with distinct support tests, decreasing reactions, a true breakdown, a failed reclaim and resistance on retest. Mirror it for resistance. Compare uninterrupted replay with overlapping windows whose first pivot ages out, a restart from saved state and a revision first observed later. Assert original IDs and earlier snapshots, exact anchor/availability times, role changes and episode counts.
3. Extend the tracker to reconcile the qualifying zones, keep versioned evidence and scope restore/replay to the observed source. Then expose the observed range, extend pattern completion and strengthen automatic warmup by timeframe. Define limits and expiry without silently dropping a round's original evidence. Keep the chart-only inputs, settlement contract and trading behavior covered throughout.
4. At the B checkpoint, record changed files and evidence, run owning and full regression checks, review the diff, and stop before price-path work in C.

## Current operating state

The independent chart price forecast and its contract settlement projection supply the dashboard, collector, new paper advice and new simulated trades. A qualifying model from original recordings can supply a trained price forecast. The chart heuristic covers other supported setups. Missing or unresolved price evidence can withhold a price estimate, and absent BRTI or incomplete closing evidence can withhold Kalshi odds. Modeled settlement odds are uncalibrated. [Current architecture](ARCHITECTURE.md#current-forecast-path)

The collector records chart issues, abstentions and verified outcomes. Originals from prior models remain available through protected archive reads and exports with their original probabilities and versions. The old scoring, training, checkpoint-writing and rollout commands have been retired. Existing simulated positions, account history and settled results retain their original accounting. The dashboard subscribes to the needed price sources, while optional raw recording commands can still capture market observations. [Commands and storage](../../README.md#forecast-and-data-commands)

## Subphase E verification checkpoint

This chart-only checkpoint predates the round-based plan. Its data counts, operational state and proposed collection steps describe the earlier verification date.

The current chart heuristic issued a price forecast on 1,948 of 3,600 October 10 opportunities (54.1%). Its mean absolute price error was $20.39 per BTC. Predicting no change gave $19.74 on the same opportunities. The only contract with both recorded chart inputs and an official outcome favored the zero-drift comparator on the paired minute observations. There is no demonstrated price advantage or reliable settlement calibration. [Methods, results and limitations](VALIDATION.md#subphase-e-historical-verification)

The new [movement replay](../../scripts/research/evaluate-chart-movement.mjs) and [settlement replay](../../scripts/research/validate-chart-settlement.mjs) run offline through [the documented commands](../../README.md#forecast-and-data-commands). Their scoring helpers measure [price, ranges and formations](../../scripts/research/chartMovementMetrics.mjs) and [settlement outcomes](../../scripts/research/chartSettlementScores.mjs). The [forecast signal regressions](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ForecastChartInfluences.test.js) exercise measured divergence, exhaustion and rejection on fixed price histories. The serving model, displayed odds and simulated execution rules carry forward from the chart-only cutover.

The local research archive had zero prospective chart records when checked. Both abandoned collector locks were backed up following ownership checks. The control reported the collector stopped and ready to start. The next step is to choose a forward observation window and freeze its scoring protocol before collection, then record issue-time forecasts, abstentions and official results. Count distinct contracts and trading days and publish paired price and settlement results before considering a model change.

## Historical engineering checkpoints

Each entry below records a previous checkout. Statements about approval, which model was active, planned phase transitions and command availability apply to the dated entry. The original registrations and measurements remain historical evidence.

## Technical-only refactor · Subphase D checkpoint

**December 1, 2026 · live chart forecast and settlement.** The dashboard now displays only current position, the independent Bitcoin price outlook, and that forecast's Kalshi UP/DOWN settlement estimate. The new display uses a compatible verified price model or the chart heuristic. Both modes identify modeled settlement odds as uncalibrated. With only Coinbase candles, Bitcoin movement can still be shown while settlement odds are withheld. [Routing and source availability](ARCHITECTURE.md#technical-only-refactor--subphase-d)

**Removed and preserved.** The user requested complete removal of the legacy forecast UI during this checkpoint. Old probabilities, fixed-call controls, risk readouts, comparison dialogs, saved forecast views and model-learning screens were removed. Historical records, data exports, background recording, model evaluation code and the simulated-trading account remain available to their existing owners. A previously recorded call or scheduling preference no longer controls the chart or contract selector.

**Affected files.** [Dashboard](../../src/app/_dashboard/TradingDashboard.jsx), [forecast assembly](../../src/features/Forecasting/Forecasting.jsx), [live estimate](../../src/features/Forecasting/features/LiveEstimates/LiveEstimates.jsx), [research data](../../src/features/ForecastResearch/features/ResearchData/ResearchData.jsx), [market chart](../../src/features/MarketData/MarketData.jsx) and their feature styles and workflow tests own the display change. The former checkpoint and journal renderers, browser comparison hooks, pressure panel and old price-chart model overlay were retired. The research hook (`useDashboardResearch.js`) preserves background recording. The [model route](../../src/app/api/research/chart-model/route.js), [chart tracker](../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js), [benchmark route](../../src/app/api/kalshi/benchmark/route.js), [live adapter](../../src/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils.js) and [settlement engine](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/chartSettlement.utils.js) own model and price data delivery. The [feature register](FEATURES.md#chart-settlement-and-display), [validation record](VALIDATION.md#technical-only-refactor--subphase-d) and [README](../../README.md) describe the new contract.

**Engineering checks.** All 703 tests in 99 suites passed, along with repository formatting and the production build. The browser matched the projected probabilities at 1440 × 900 and 390 × 844, switched contracts, and verified that the model rules and data dialog expose no legacy forecast controls. [Verification details](VALIDATION.md#technical-only-refactor--subphase-d)

**Handoff to Subphase E.** After authorization, evaluate the chart estimate against the current-side, legacy pressure and zero-drift baselines on chronological held-out observations. Report coverage, source gaps, direction, displacement, settlement calibration, reversals and lead time, including predictions favoring the side currently behind. D establishes a working display path. Predictive effectiveness remains open.

## Technical-only refactor · Subphase C checkpoint

**December 1, 2026 · chart model selection and fallback.** The standalone chart engine now supports trained and heuristic forecasts at the same cutoff. A trained price estimate requires a verified chart-only artifact and matching historical evidence for that horizon and setup. Directional probabilities have a separate evidence gate. Missing or incompatible artifacts route each horizon to its chart heuristic or to insufficient evidence. The dashboard and simulated trading continue to use the legacy sources recorded in A. [Runtime and artifact contract](ARCHITECTURE.md#technical-only-refactor--subphase-c)

The training workflow reads immutable market panels, generates price-only examples and evaluates conditional returns on chronological partitions. It preserves existing research records, legacy model formats and registered experiments. Each output directory contains the exact input examples and a report of support and exclusions. A qualified run also writes the new artifact. Existing model files and unrecognized feature sets cannot enter the trained chart scorer. [Feature definitions and evidence requirements](FEATURES.md#chart-model-training-and-calibration)

**Files changed in C**

- [Chart feature schema](../../src/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js), [artifact validation and scoring](../../src/features/Forecasting/features/TechnicalForecast/utils/chartModel.utils.js) and [tracker](../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js) implement versioned selection and output.
- [Price history](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceHistory.utils.js) and [input preparation](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils.js) allow a REST lookback matching the frozen training cohort.
- [Panel reader](../../scripts/research/chartTrainingPanel.mjs), [fit](../../src/features/ForecastResearch/features/DirectionalLearning/utils/chartForecastTraining.utils.js), [evaluation](../../src/features/ForecastResearch/features/DirectionalLearning/utils/chartForecastEvaluation.utils.js) and [training command](../../scripts/research/train-chart-model.mjs) build and review candidate artifacts. The [forecast command](../../scripts/chart-forecast.mjs), [package scripts](../../package.json) and [README](../../README.md) expose both workflows.
- [Train and issue tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ChartModel/TrainAndIssueChartForecast.test.js), [price fixture](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ChartModel/helpers/priceHistory.js), [panel tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ChartPanel/TrainChartPanel.test.js) and [forecast command tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/RunChartForecast.test.js) exercise the public paths. This checkpoint, architecture, features and [validation](VALIDATION.md#technical-only-refactor--subphase-c) record the results.

**Recorded result.** The eight historical panels supplied 28,200 BRTI horizon rows. The engine identified 900 distinct setups and paired 8,938 chart rows with mature outcomes. None met the required later-period support. The same panels supplied zero eligible native spot rows. The trained command path issued successfully from a verified synthetic artifact. An ordinary live Coinbase run used 179 closed native minutes, returned ten heuristic-mode rows, and identified the absence of a trained model. The registered Phase 8A fit and operational fingerprints and Phase 8B rollout fingerprint matched their previous values.

**Engineering checks.** The owning DirectionalLearning, TechnicalForecast and LegacyForecast run passed 214 tests in 24 suites. The final isolated `pnpm test` run passed 760 tests in 102 suites. Repository formatting and the Next.js production build passed. Scoped TypeScript 6.0.3 JavaScript checks passed on ten changed runtime modules. Deno lint and Node syntax passed on all 14 affected JavaScript files. Both source datasets reproduced their content identities and zero qualifying setups on a second export. Tests exercised decimal-string reference prices, interruption and retry, and a trained outlook opposing its chart hypothesis. Test and build processes used separate research, rate-limit and monitor paths. pnpm reported the existing installed-dependency layout warning. Desktop and mobile browser checks were inapplicable to this command-line and model change.

**Handoff to Subphase D.** After authorization, connect the independent technical forecasts to a settlement projector that applies remaining time, exact observed BRTI averaging slots, target and official comparison rules. Terminal-direction probabilities alone cannot price the average. Label the methodology and any heuristic settlement probability in the main UI, keep the legacy estimate as a labeled comparison, and verify that the display switch leaves execution, sizing and risk on their existing source.

## Technical-only refactor · Subphase B checkpoint

**December 1, 2026 · chart-led price forecasting.** Run `pnpm --silent forecast:chart` to issue a provisional price outlook using recent public Coinbase candles. The standalone chart engine now issues independent forecasts from 15 seconds to 15 minutes where the price history supports them. The main dashboard, its comparison and the shared trading input continue to use the legacy engines identified in Subphase A. The new entry has no legacy scorer, artifact loader or pressure fallback. [Runtime contract](ARCHITECTURE.md#technical-only-refactor--subphase-b)

Chart formations, market structure, price action and higher-timeframe levels now set the hypothesis. Technical confirmations can change the magnitude or cause abstention. The engine combines observed movement, volatility, horizon and relevant price levels to project displacement and a provisional range. The existing pattern detectors, indicator calculations, research generations, historical evidence and settlement rules retain their existing owners. The heuristic has no learned pattern reliability or calibrated event probabilities. [Projection assumptions](FEATURES.md#chart-only-price-forecasts)

**Files changed in B**

- [REST history](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceHistory.utils.js) and [price-input adapter](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils.js) handle source selection and receipt clocks.
- [Chart forecast](../../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js), [hypothesis](../../src/features/Forecasting/features/TechnicalForecast/utils/chartHypothesis.utils.js), [confirmation](../../src/features/Forecasting/features/TechnicalForecast/utils/chartConfirmation.utils.js) and [projection](../../src/features/Forecasting/features/TechnicalForecast/utils/chartProjection.utils.js) implement the independent heuristic.
- [Command](../../scripts/chart-forecast.mjs), [package script](../../package.json) and [README](../../README.md) expose the read-only entry point.
- [Price inputs](../../src/features/Forecasting/features/TechnicalForecast/__tests__/PriceInputs/PrepareChartPriceHistory.test.js), [cutoffs and independence](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ObserveChartCutoffs.test.js), [patterns](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ForecastChartPatterns.test.js), [command](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/RunChartForecast.test.js), [price fixtures](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/helpers/chartPrices.js) and legacy isolation (`IsolateLegacyForecasts.test.js`) exercise behavior and guard the dependency boundary.
- This checkpoint, [architecture](ARCHITECTURE.md#technical-only-refactor--subphase-b), [features](FEATURES.md#chart-only-price-forecasts) and [validation](VALIDATION.md#technical-only-refactor--subphase-b) record the methodology and measured evidence.

**Observed behavior.** The frozen September 15 BRTI recording produced 309 issued and 291 uncertain horizon rows. A separate live Coinbase check admitted 179 closed minute bars without a collector and reported insufficient evidence for both subminute horizons. Fixture reversals issued before confirmation. The registered Phase 8A fit and operational fingerprints and the 8B operational fingerprint still match Subphase A. Predictive skill, empirical range coverage and settlement probabilities remain open.

**Engineering checks.** The owning TechnicalForecast and LegacyForecast Jest run passed 186 tests in 19 suites. The full `pnpm test` run passed 747 tests in 100 suites. `pnpm format:check` and `pnpm build` passed. Scoped TypeScript 6.0.3 JavaScript checking passed on all seven new runtime modules, and Node syntax and Deno lint passed on all 13 affected JavaScript files. The command fetched live spot history and replayed a chronological JSON input file. The test and build commands used separate temporary research, rate-limit and monitor paths. pnpm reported the existing installed-dependency layout warning. Browser checks were inapplicable because B adds a programmatic entry and a command-line interface. [Fixture, recording and timing results](VALIDATION.md#technical-only-refactor--subphase-b)

**Handoff to Subphase C.** After authorization, define a chart-only training feature identity shared with inference, create receipt-time datasets and gate artifact loading on version, feature compatibility and chronological calibration support. Exercise both an eligible trained forecast and the documented heuristic when a supported artifact is unavailable. Legacy artifacts belong to their original model generations. Subphase D owns settlement and display integration. Automated trading still consumes its isolated legacy source.

## Technical-only refactor · Subphase A checkpoint

**December 1, 2026 · audit and isolation complete.** The main Live estimate still serves the incumbent Kalshi settlement model. The optional comparison still observes the mixed chart-and-pressure V2 research model. A technical-only engine has yet to issue a forecast. This lettered refactor starts from the existing numbered Phase 8 work on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, including its staged, unstaged and untracked changes. [Runtime and dependency audit](ARCHITECTURE.md#technical-only-refactor--subphase-a)

**Model actually observed.** An immutable, read-only inventory of the default local research database found 71 stored artifacts, 44 retirements and zero activations. The artifacts comprised 10 `forecast-challenger-v1`, 39 `forecast-challenger-v2`, 13 `outcome-early-kalshi-v1`, two `outcome-logistic-kalshi-v2` and seven `pattern-logistic-kalshi-v2`. The latest archived input, November 4 at 02:57:00.387 UTC, recorded `kalshi-brti-derivatives-v2` under `kalshi-ablation-v5`, with no learned model ID. Its stored hash, production selection and all 11 frozen variants reproduced using the legacy entry point. These observations identify the local store and the archived issue. A deployment can select an eligible artifact from its own database. [Artifact reader](../../src/services/research/research.repository.js) · Serving selection (`researchForecast.utils.js`)

**What changed.** Seven live callers now import `getLegacySettlementForecast`. The compatibility export points to the original function, and the frozen replay file keeps its original import. The comparison presenter delegates the mixed feature tracker, ten horizons and scorer to `createLegacyComparisonDirection`. The legacy models retain their input schemas, pressure adjustments, missing-feed fallbacks and saved outputs. The new dependency tests guard the chart analysis, the trading forecast source and the two old model entry points. This checkpoint changes source ownership. It preserves order execution, sizing, risk policy, data collection, settlement math and journal formats.

| Files changed in Subphase A                                                                                                                                                                                                                                     | Responsibility                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| legacySettlementForecast (`legacySettlementForecast.utils.js`), legacyComparisonDirection (`legacyComparisonDirection.utils.js`)                                                                                                                                | Explicit legacy settlement and mixed comparison entries                                                      |
| `useLiveKalshiForecast.js`, useFixedPrediction (`useFixedPrediction.js`), useKalshiSchedule (`useKalshiSchedule.js`)                                                                                                                                            | Live card, fixed capture and scheduled events                                                                |
| useResearchEstimates (`useResearchEstimates.js`), useForecastEvidence (`useForecastEvidence.js`), [runResearchCollector](../../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector.js), advisorForecast (`advisorForecast.utils.js`) | Saved risk, research evidence, collector checkpoints and legacy forecast input shared with simulated trading |
| presentationDirection (`presentationDirection.utils.js`), IsolateLegacyForecasts (`IsolateLegacyForecasts.test.js`)                                                                                                                                             | Comparison formatting and regression coverage for module boundaries                                          |
| [Architecture](ARCHITECTURE.md#technical-only-refactor--subphase-a), [project state](#technical-only-refactor--subphase-a-checkpoint)                                                                                                                           | Audit, verification and handoff                                                                              |

**Verification evidence.** With identical fixture OHLCV, index readings, $50,000 target and five minutes remaining, the legacy model returned 50.02% YES with no usable pressure, 70.92% with both feeds buying, and 29.11% with both selling. These are sensitivity measurements on one synthetic input. Three full comparison payloads also matched their pre-change bytes for the current contract, a same-cutoff contract change and a later stale snapshot. The Phase 8A fit and operational fingerprints and the Phase 8B operational fingerprint matched before and after isolation. Historical results still belong to their original model generations.

**Engineering checks.** The focused Jest run passed 264 tests in 32 suites covering live estimates, checkpoints, evidence collection, advisor inputs and isolation. All three final isolation guards passed in a separate focused run. The full `pnpm test` regression passed 721 tests in 96 suites. `pnpm format:check` and `pnpm build` passed. The test and build processes used separate local research, rate-limit and monitor paths under `test-artifacts`. pnpm reported the pre-existing installed-dependency layout warning. Desktop and mobile browser checks were inapplicable because the rendered interface and its payload contract were preserved.

Node syntax checks passed on all ten runtime files. The repository has no dedicated lint or typecheck script. Scoped Deno lint reproduced one existing unused parameter in `runResearchCollector`. A differential TypeScript 5.9.3 `checkJs` run reproduced four existing argument errors in `useForecastEvidence` and one in `useKalshiSchedule`. The new legacy modules introduced zero diagnostics. The inspected database was opened using SQLite `mode=ro&immutable=1`. No collector, model fitting or promotion was started for the audit.

**Handoff.** Subphase B requires explicit authorization. Its first change is a direction-input contract carrying cutoff, horizon, reference or spot price, and genuine OHLCV with source/receipt clocks. Compose the existing structure, lifecycle and indicator calculations behind that input. Check identical evidence when only pressure, its availability or contract details change. Use a developing reversal, a conflicting higher timeframe and a neutral formation to exercise the new forecast in isolation. Basic candle warmup, a provisional displacement distribution and the later chart-only training and settlement contracts remain open. Predictive effectiveness remains unmeasured for the successor.

## Phase 8B controlled rollout

**Decision on December 1, 2026 · keep the incumbent.** The registered evaluation supplied zero paired forecasts for both primary targets in all three validation folds. None of the eight directional group and family omissions established incremental value. The nine-minute settlement challenger also lacked paired validation. A live candidate freeze and prospective collection remain blocked on qualifying evidence. The published 8A.2 calendar reaches outcome close on February 15, 2027. [Evaluation and rollout gates](VALIDATION.md#phase-8b-controlled-rollout)

The rollout command (`phase8Rollout.mjs`) reads the saved evidence and prints each feature decision. For a qualifying evaluation, it freezes the candidate, enrolls a separate fixed-calendar cohort and publishes one mature decision. The evidence selection (`phase8RolloutSelection.mjs`), journal lifecycle (`phase8RolloutStudy.mjs`), capture and recovery audit (`phase8RolloutCollection.mjs`) and drift and decision report (`phase8RolloutReview.mjs`) run independently of the serving path. The registration binds both the earlier evaluation identity and the rollout implementation.

Work ran on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7` with earlier V2 work already staged, modified and untracked. Reading the real study reproduced development digest `1ab87c64c481decc20e2cc7613f9a7e0375d2a14f59035fbd83dca4ef039147c`. Premature registration was rejected, the source database file retained its SHA-256, and no rollout directory was created. The synthetic rehearsals exercise qualification, missed and successful freezes, recovery, drift, matched gains and harm. They supply no live 8B measurements.

**Verification.** The Backtesting run passed 53 tests in 16 suites. The full isolated regression passed 718 tests in 95 suites. Repository formatting and the production build passed. Node syntax and Deno lint checks passed for the eleven new command and test files. The scoped JavaScript type check found zero diagnostics in the seven rollout modules. The broader Phase 8 check still reports three diagnostics in the earlier capture, enrollment and settlement fit modules. Test and build commands used separate research database, rate-limit and monitor paths. The change has no browser surface.

## Phase 8A.2 registered untouched evaluation

Registration was published December 1, 2026 at 06:42:22.280 UTC. The fixed sources provided 3,360 directional development minutes and 60 validation minutes. The three forward folds supplied zero paired observations for both primary targets. Calibration closes December 7 UTC. No challenger is locked and the study has consumed zero final looks. The incumbent continues to serve forecasts. [Calendar, coverage and commands](VALIDATION.md#phase-8a2-registered-untouched-evaluation)

The 21 owning suites passed 91 tests, and the full isolated regression passed 698 tests across 91 suites. Repository formatting and the production build passed. The real study command rejected premature locking, enrollment and evaluation. Fixture recordings exercised the later lifecycle, including recovery from an interrupted final review. Browser checks were inapplicable to this command-line workflow.

## Phase 6B paired settlement comparison

The December 1 study scored three V2 and incumbent pairs on one officially settled contract. V2 issued at the 6-, 3- and 1-minute cutoffs. The 12- and 9-minute checkpoints retained the incumbent fallback. The offline shadow command replays the appropriate Phase 6A model against independently recorded evidence at the millisecond of the original incumbent decision. The 40 September comparison rows reproduced their original SHA-256 digests. [Study and reproduction](VALIDATION.md#phase-6b-paired-settlement-comparison)

The focused regression passed 92 tests in 11 suites. The full isolated run passed 677 tests in 83 suites. Repository formatting, the production build, scoped JavaScript type checking, syntax and lint checks passed. The change affects the offline research command. The untouched evaluation in 8A.2 and the prospective cohort in 8B remain open.

## Phase 6A recorded settlement projection

The offline projector issued a retrospective estimate from the verified November 7 KXBTC15M recording with 15 observed closing slots and 45 projected slots. The empirical BRTI models support the 1-, 3- and 6-minute checkpoints on the historical validation panels. Coverage supports only a short part of the band above six minutes. The 12-minute fit had insufficient validation data. The [validation record](VALIDATION.md#phase-6a-recorded-settlement-projection) includes the measured limits and reproduction commands. The [Phase 6B study](VALIDATION.md#phase-6b-paired-settlement-comparison) subsequently exercised paired scoring. Prospective evaluation is tracked in 8A.2.

All 74 focused tests passed in seven suites. The full regression passed 676 tests in 82 suites with isolated storage. An earlier run reproduced the existing Windows collector shutdown timing failure. Its 17 tests then passed in isolation before the successful full rerun. Repository-wide formatting, the Next.js production build, lint and syntax checks on the 13 affected JavaScript files, and the scoped TypeScript check on eight runtime files passed. Browser checks were inapplicable to the offline commands.

## Phase 5C event probabilities and timing

**The event training, calibration and inference workflow is implemented.** The historical replay fitted 64 occurrence models and 35 conditional timing models across 13 event types and ten horizons. No side and feature-availability combination met its calibration floor. On October 10 the forecast issued zero event probabilities and zero timing estimates. Predictive error on these recordings remains unmeasured. The [5C validation record](VALIDATION.md#phase-5c-event-probabilities-and-timing) gives the denominators, calibration shortfall, verification and reproduction command.

The research workflow freezes opportunities before labeling, fits them on separated earlier decisions and scores the later panel with the same JavaScript inference function used for replay. The forecast can load an event artifact independently of the displacement artifact. Original-recording issuance for these event models needs additional calibration observations for the same event, horizon, side and available features. [Forecast contract](ARCHITECTURE.md#phase-5-independent-directional-research)

The five focused suites passed 34 tests. The final full regression passed 661 tests in 78 suites using isolated temporary and database paths. An earlier run hit the existing Windows collector shutdown assertion after 50 polls. All 17 collector tests passed in isolation, followed by the successful full run. Repository-wide formatting, the production build, scoped TypeScript checks on ten runtime files and Deno lint on five files passed. The 5C changes add no user interface.

## Phase 5B historical comparison

**The historical fit-and-compare checkpoint is complete.** Nine of twelve variants fitted at every horizon. Zero change had lower paired error than every fitted variant on the October 10 holdout. The three-minute indicator/pressure fit recorded $20.49 MAE across 360 calls, compared with $15.33 for zero change and $23.10 for momentum. Zero to three independent confirmation examples per horizon left the combined fit unsupported. The experiment yielded no calibrated probabilities. The incumbent continues to serve live forecasts.

The [multi-date directional study](VALIDATION.md#phase-5b-multi-date-directional-comparison) uses eight development panels and a ninth, later historical test panel. Work ran on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7` with earlier V2 changes already staged, modified and untracked. All source reads, fits and scores used local files. The [December 1 registration](#phase-8a2-registered-untouched-evaluation) fixes the dates and sources for the subsequent prospective evaluation.

The trainer (`directionalTraining.utils.js`) records `directional-forward-fit-v2` and freezes scorers for every fitted variant. A later conflict-free confirmation example can qualify when an earlier example in the same protected window conflicts. The research command (`directional-learning.mjs`) preserves issue-time evidence clocks in its training rows and archives each model's external forecasts and paired scores. The training suite (`FitDirectionalCohort.test.js`) covers the sampling order, chronological boundaries and prediction parity. The export suite (`RunDirectionalLearning.test.js`) checks the comparison files and their independence from later outcomes.

Four focused suites passed **26 tests** covering training, research exports, directional labels and inference. The final `pnpm test` passed **653 tests in 77 suites** using isolated research, rate-limit, monitor and temporary paths. The first full run and a collector-only rerun hit the existing Windows collector shutdown assertion at 50 polls. The final full run passed after the large archive replay finished. Repository-wide `pnpm format:check`, `pnpm build` and scoped Deno checks passed with Node 24.20.0 and pnpm 11.25.0. The offline command has no browser interface.

## Earlier historical checkpoints

**Phase 8A.1 historical evidence checkpoint · November 30, 2026.** The archived comparisons support retaining the incumbent and collecting more evidence. No directional artifact qualified and the two published shadow windows supplied zero paired V2 settlement probabilities. The evaluation rules are frozen. A candidate, untouched evaluation window and later prospective rollout cohort still need to qualify. [Phase 8 evidence](VALIDATION.md#phase-8a-historical-evidence)

## Phase 4B recording study

The frozen 30-second policy produced its first scored original-recording candidate at 8:05 p.m. Central on November 30, 2026. BRTI moved against the bearish Bybit candidate, with a direction-adjusted log return of −6.651 bps. The completed grid contained 23 eligible venue windows and 12 matured index endpoints. The empirical result covers one candidate. [Measurements and reproduction](VALIDATION.md#phase-4b-recorded-absorption-responses)

Work continued on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7` with prior implementation already staged, modified and untracked. The offline command (`absorptionResponses.mjs`) evaluates native Coinbase and Bybit tape against independently matured BRTI observations. The recording reader (`absorptionRecordings.service.js`) verifies completed native files and fingerprints each source. The evaluator (`absorptionEvaluation.utils.js`) exports one row per scheduled minute and venue, including controls and exclusions.

Two feed checks changed during this study. The pressure reader (`marketPressure.utils.js`) recovers numeric Bybit frame and entry order for tied timestamps in existing recordings. A raw frame with an explicit rejection flag interrupts coverage at receipt. The [Kalshi capture command](../../scripts/capture-kalshi.runtime.js) also supports `--reference-only` for bounded BRTI studies. The [validation record](VALIDATION.md#phase-4b-recorded-absorption-responses) identifies both recording attempts, their UTC grids and the replay invocation.

The 13 owning suites passed 123 tests, including native archive replay, revisions, missing and immature labels, venue-specific flow quality, tied Bybit trades and rejected frames. Both original 60-decision confirmation panels reproduced their published digests. Node syntax checks and Deno lint passed for the ten changed runtime files. Deno checked the pressure, evaluation and benchmark modules. An additional TypeScript check of all ten files reported eight diagnostics in the existing recorder modules. Checking their pre-change versions reproduced the same eight diagnostics. The package has no dedicated typecheck command. The study and its verification used isolated files. The change has no browser interface.

The final `pnpm test` passed **651 tests in 77 suites**. Earlier full runs failed the existing collector shutdown assertion that pending rows clear within 50 polls. All 17 collector tests passed in isolation. The successful full run used a fresh run-local temporary directory for `TMP`, `TEMP` and `TMPDIR`, along with isolated research, rate-limit and monitor paths. Repository-wide `pnpm format:check` and `pnpm build` passed on Windows with Node 24.20.0 and pnpm 11.25.0.

## Phase 8A.1 checkpoint

Work continued in `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of the tracking reference. Earlier phases were present as staged changes, unstaged edits and untracked Phase 7 files. Before implementing the offline command, the Phase 7 projection reproduced its September 17 result of 556 abstentions and 44 unavailable horizon rows. Both saved comparison streams matched their Phase 6 SHA-256 values. Nine existing presentation, journal and research history suites passed 53 tests.

The entry point (`phase8Backtest.mjs`) prints a protocol, reproduces historical evidence or benchmarks local inference. The directional reader (`phase8DirectionalEvidence.mjs`) and cohort review (`historicalDirection.utils.js`) verify the split, inputs, coverage and previous scores. The settlement reader (`phase8Settlement.mjs`) and settlement metrics (`settlementEvidenceReview.utils.js`) join the pinned baseline and shadow logs on exact archived identity and retain per-metric denominators. Protocol (`backtestProtocol.utils.js`) and uncertainty (`backtestUncertainty.utils.js`) define the new registration independently of those descriptive results. The timing command (`phase8Replay.mjs`) measures the existing projection from verified market snapshots.

The 45/60 historical decisions purged per horizon, zero fitted variants and zero V2 settlement pairs leave insufficient evidence for feature removal, parameter optimization, calibration drift assessment, losing-side skill or lead time. Other recorded dates could supply development inputs. Their receipt and label coverage require independent checks. The available pressure aggregates and normalized index REST responses cannot establish original trade continuity or exact settlement-slot evidence. The Phase 7 browser monitor remains an opportunistic operational source. Optimization and promotion require a fixed schedule, eligible artifact, appropriate path and rule evidence, and fresh outcomes. The incumbent continues to serve throughout. The offline command has no activation state to reverse.

### Phase 8A.1 verification

The final focused run passed **58 tests in 11 suites**. The full regression passed **635 tests in 76 suites**. An earlier full run passed 634 and failed the existing Windows collector assertion that pending rows clear within 50 polls. All 17 collector tests then passed in isolation and the final full regression passed. The collector received no Phase 8 edits. One intermediate Phase 5 export-repeat test observed a changing working-source digest during concurrent implementation. Its isolated rerun and the final regression both passed after edits stopped.

Repository-wide Prettier and the Next.js production build passed. The documentation check resolved all 355 local links in the five persistent V2 files, including 17 heading fragments. The README link to the new evidence record also resolved. Desktop and mobile browser runs were unnecessary for this offline change.

The historical backtest produced byte-identical `report.json` files in `test-artifacts/v2-phase8-final-evidence/` and `test-artifacts/v2-phase8-final-repeat/`. Their SHA-256 is `c7818e15c77bd4cdaa86624a2765b5a645eff7f8d7c73ae5fef63bf6e994b4b6`. Both recorded working-source digest `ae0e7804f78cb291b0c77b996d90ed01e23041362e41c332a74726cd25905018`. A retry against the completed directory failed with `EEXIST` and preserved its bytes. The [validation record](VALIDATION.md#phase-8a-historical-evidence) gives the commands and statistical results.

Node 24.20.0, pnpm 11.25.0, Deno 2.9.6 and TypeScript 6.0.3 were used. The package has no lint or typecheck scripts. Deno lint and Node syntax checks passed on all twelve Phase 8 JavaScript and MJS files. The scoped TypeScript compiler check covered all eight runtime modules and their imports and returned zero diagnostics. pnpm reported the pre-existing installation-layout warning. All data checks used frozen local files. Test and build commands used separate local database and monitor paths. The new command has no UI or live-feed integration.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase8-final-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase8-final-target-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path $PWD 'test-artifacts/v2-phase8-final-target-monitor'
$suites = @(rg --files src | Where-Object { $_ -match '(Backtesting|DirectionalLearning|MarketBenchmarks|SettlementBenchmarks|SettlementShadow|ForecastPresentation|DirectionalLabels).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
pnpm test --runTestsByPath src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector/RunPersistentCollector.test.js
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase8-final-regression.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase8-final-regression-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path $PWD 'test-artifacts/v2-phase8-final-regression-monitor'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase8-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase8-build-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path $PWD 'test-artifacts/v2-phase8-build-monitor'
pnpm build
$files = @(rg --files src/features/ForecastResearch/features/Backtesting scripts/research | Where-Object { $_ -match 'Backtesting|phase8' })
deno lint --no-config @files
foreach ($file in $files) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
node test-artifacts/v2-phase8-check.cjs
node test-artifacts/v2-phase7-docs.cjs
```

## Phase 7 checkpoint

Work started in `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of the tracking reference. Prior phases and their project documentation were staged. Both Phase 6 comparison files reproduced byte for byte from the frozen inputs before implementation.

| Responsibility                        | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser market clock and presentation | `useForecastComparison.js`, projection composition (`forecastPresentation.utils.js`), source receipts (`presentationMarket.utils.js`), independent horizons (`presentationDirection.utils.js`) and position and settlement (`presentationSettlement.utils.js`). MarketData exposes browser arrival clocks. Optional frame access reuses the existing technical tracker calculation.                                                                                                                                                                        |
| Live and frozen views                 | `ForecastComparisonDialog.jsx`, `ForecastOutlook.jsx`, `OutlookEvidence.jsx`, `SettlementComparison.jsx`, `OutlookMonitoring.jsx` and `forecastOutlook.scss`.                                                                                                                                                                                                                                                                                                                                                                                              |
| History and operations                | `ForecastSnapshotHistory.jsx`, HTTP client (`forecastMonitor.client.service.js`), [protected route](../../src/app/api/research/forecast-v2/route.js), [record validation](../../src/services/research/forecastMonitor/forecastMonitorValidation.service.js), [append-only archive](../../src/services/research/forecastMonitor/forecastMonitor.service.js) and structured change detection (`forecastPresentationChanges.utils.js`). Research data browses across events. Checkpoints filter by ticker. The journal can inspect the exact fixed-call time. |

### Phase 7 verification

The focused run passed **403 tests in 42 suites**. It covered the presentation and storage paths, prior technical and settlement engines, market rules, journal and checkpoint recording. The [validation record](VALIDATION.md#phase-7-presentation-and-monitoring) gives the browser and archived-data results separately.

Verification used Node 24.20.0 and pnpm 11.25.0. The package has no lint or type-check scripts. Deno 2.9.6 linted all 34 affected JavaScript, JSX and MJS source and test files. Node syntax checks passed for the 20 JS/MJS files. TypeScript 6.0.3 checked all 27 changed runtime JS/JSX files and their imports, with zero diagnostics. The check enabled JS diagnostics on the changed files, used the project alias and the installed React and Node declarations, and emitted no code. The workspace retained its existing dependencies and pnpm reported an installation-layout warning.

The final full regression passed **623 tests in 72 suites**. An earlier run on the same code passed 622 and failed the existing Windows collector assertion that pending rows clear within 50 polling attempts. The isolated collector suite reproduced that failure. The final full rerun passed with the browser verification server stopped. Phase 6 records an earlier reproduction of the same timing failure. The collector and its tests received no Phase 7 changes. Repository-wide Prettier, the Next.js production build and both viewport checks passed. The documentation audit resolved all 338 local links in the five V2 documents, including 13 heading fragments, and verified all nine numbered phase headings.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase7-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase7-target-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path (Get-Location) 'test-artifacts/v2-phase7-target-monitor'
$suites = @(rg --files src | Where-Object { $_ -match '(LiveEstimates|TechnicalForecast|MarketSnapshots|CheckpointForecasts|ForecastJournal|ResearchData|SettlementShadow|MarketRules).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase7-regression.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase7-regression-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path (Get-Location) 'test-artifacts/v2-phase7-regression-monitor'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase7-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase7-build-rate.db'
$env:FORECAST_V2_MONITOR_DIRECTORY = Join-Path (Get-Location) 'test-artifacts/v2-phase7-build-monitor'
pnpm build
```

The local verification helpers and screenshots are under the ignored `test-artifacts/` directory. The lint and syntax commands used the Phase 7 delta against the already-staged prior checkpoint. The local type-check driver used the installed TypeScript compiler API with React JSX, bundler resolution, DOM/Node declarations and per-file JS checking. The browser driver launched headless Chrome against a separately started production server bound to loopback, with all other API calls intercepted.

```powershell
$files = @(git ls-files -m --others --exclude-standard | Where-Object { $_ -match '^src/.*\.(mjs|jsx?)$' })
deno lint --no-config @files
foreach ($file in $files) { if ($file -notmatch '\.jsx$') { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } } }
node test-artifacts/v2-phase7-check.cjs
node test-artifacts/v2-phase7-browser.cjs
node test-artifacts/v2-phase7-docs.cjs
```

**Remaining gates.** Phase 5 has no qualified fitted directional artifact. Prospective settlement also needs a validated joint path and verified rule and slot evidence. The browser can calculate descriptive indicators on eligible BRTI bars. Its aggregate spot and derivatives inputs cannot prove the continuous raw trade coverage needed for the Phase 4 flow features. Exact journal lookups can legitimately be empty. Monitoring is opt-in, browser-scoped and subject to suspension, archive access and available disk space. No Phase 8 evaluation, promotion or execution change took place.

## Phase 6 checkpoint

The Documents checkout began on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of its tracking reference. The five V2 documents had staged additions and subsequent edits. Phases 1–5 also included modified and untracked source, tests and scripts. Before implementation, the 28 Phase 5 suites passed all 251 tests. Rebuilding the September and empty November directional exports reproduced both reports byte for byte and all seven bound JSONL files. The Phase 5 development cohort again yielded zero eligible artifacts.

| Work                    | Implementation                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6A · Rules and evidence | [Market rule verifier](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementRules.utils.js) checks a captured contract against the supported rules. [Slot selection](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementEvidence.utils.js) identifies the authoritative decimals knowable at the cutoff and retains unresolved gaps and amendments. |
| 6A · Aggregation        | Settlement adapter (`forecastSettlement.utils.js`) distinguishes local estimates and official resolution. Joint scenario projection (`settlementPaths.utils.js`) validates conditioning and integrates common paths. The [market specification](../../src/features/MarketData/utils/kalshi/marketSpecification.utils.js) supplies the same exact comparison for the existing diagnostic and V2.       |
| 6B · Comparison         | Command (`settlement-shadow.mjs`), recording adapter (`settlementShadowEvidence.mjs`) and comparison records (`settlementShadow.utils.js`) preserve issued incumbent values, immutable forecast references and explicit fallback reasons. Usage is registered in the root package and [README](../../README.md).                                                                                      |

The supplemental September 17 panel ID was `2e6f2037dc9239855bc4822fd317fb95de3adb589ab9e79e1c792e99afc994d4`. Its Phase 5 report SHA-256 was `d953aecb142683a4e8732b445c575a92f8fd3dde5c3c13a73c25793e49138aca`. The final 20-row shadow logs have the following SHA-256 digests.

| Frozen comparison log                          | SHA-256                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| September 16, pinned holdout                   | `a5f4976249dc250c43c4d498eec1259dfc05e0fc199f5a137f4ea154946c76a3` |
| September 17, retrospective exact-cutoff check | `1907173b241854d43fca00a0eec7d005000e962dfc61814ff59429a492607489` |

**Open measurement gates.** Phase 5 supplies marginal forecasts only. A validated joint BRTI process, including conditional uncertainty for any missing elapsed slots, is still required for prospective probabilities on original recordings. There is no validated spot-to-BRTI mapping. The selected historical panels lacked captured per-market specifications, and their projected BRTI prices lack original decimal strings. Exact halfway rounding and some post-close amendment deadlines also remain unverified. These conditions produce explicit unavailability. Coverage, calibration, comparative skill and trading performance remain unmeasured.

### Phase 6 verification

Verification used Node 24.20.0, pnpm 11.25.0 and Deno 2.9.6 with TypeScript 6.0.3. The focused workflow covered settlement, market rules, official outcomes, direction and earlier research phases. The historical replay used read-only archives; test and build commands used isolated database URLs. The new entry point is an offline CLI. Browser and device checks were inapplicable.

The focused run passed **372 tests in 36 suites**. Both historical comparison logs reproduced byte for byte. Deno lint and Node syntax checks passed for all 11 affected JavaScript files, and both offline type checks passed. The five V2 documents, nine phase headings and 301 relative links, including nine heading fragments, were verified.

The full regression passed **605 tests in 68 suites** on both the rerun and the final revision. Repository-wide Prettier and the Next.js production build passed. The first full run and an isolated retry failed the existing persistent collector assertion that pending rows clear after 50 polling iterations. An isolated copy with the pre-Phase 6 source fingerprint reproduced the same intermittent failure. On Windows the state file's atomic rename received `EPERM`, and the final assertion ran before the next scheduled retry. The collector and its test retain their existing behavior.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase6-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase6-target-rate.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(TechnicalForecast|MarketSnapshots|MarketBenchmarks|SettlementBenchmarks|SettlementShadow|ShadowSettlement|SettlementEvidence|MarketInventory|BuildEventDataset|AbsorptionResponses|SpotRecording|FollowModelInputs|InspectSettlementEstimate|DirectionalLearning|DirectionalLabels|MarketRules|ObserveForecastResults).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase6-full.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase6-full-rate.db'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase6-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase6-build-rate.db'
pnpm build
```

The package defines no dedicated lint or TypeScript script. The CLI check resolves the project's alias and the installed jStat package locally. New source modules opt into JS checking. The separate check forces JS checking on the shared legacy arithmetic module and its imports.

```powershell
$env:DENO_DIR = Join-Path (Get-Location) 'test-artifacts/v2-deno'
'{"unstable":["sloppy-imports"],"imports":{"@/":"../src/","jstat":"../node_modules/jstat/dist/jstat.js"},"compilerOptions":{"checkJs":false,"strict":false}}' | Set-Content test-artifacts/v2-phase6-check.json -Encoding utf8NoBOM
deno check --config test-artifacts/v2-phase6-check.json --no-lock --no-remote --no-npm scripts/research/settlement-shadow.mjs
'{"unstable":["sloppy-imports"],"imports":{"@/":"../src/"},"compilerOptions":{"checkJs":true,"strict":false}}' | Set-Content test-artifacts/v2-phase6-exact-check.json -Encoding utf8NoBOM
deno check --config test-artifacts/v2-phase6-exact-check.json --no-lock --no-remote --no-npm src/features/MarketData/utils/kalshi/marketSpecification.utils.js
$files = @(rg --files src/features scripts | Where-Object { $_ -match '(settlement-shadow\.mjs|settlementShadowEvidence\.mjs|settlementShadow\.utils|settlementPaths\.utils|settlementRules\.utils|settlementEvidence\.utils|forecastSettlement\.utils|marketSpecification\.utils|ProjectSettlementPaths\.test|SelectSettlementSlots\.test|ReplayIssuedCheckpoints\.test)' })
deno lint --no-config @files
foreach ($file in $files) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
```

## Phase 5 checkpoint

The Documents checkout on `main` started at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of its tracking reference. Earlier phases were present as staged and unstaged documentation, modified source files and untracked code and tests. Before Phase 5 changes, the 24 Phase 4 suites passed all 227 tests and both Phase 4 decision hashes reproduced. The shared verifier now uses an extracted frozen manifest and snapshot reader. Both research commands also reuse the existing working-tree fingerprint calculation. Rechecking Phase 4 through that reader produced the original two hashes.

| Package                      | Files and responsibilities                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5A · Issue and label         | Feature projection (`directionalFeatures.utils.js`) selects a BRTI anchor, interval and chart/confirmation features per horizon. Label context (`directionalLabelContext.utils.js`), endpoints (`directionalLabels.utils.js`) and events (`directionalEvents.utils.js`) preserve the issued conditions and separate subsequent observations, path completeness, censoring, competing events and lifecycle visits.                                                     |
| 5B · Fit and compare         | [DirectionalLearning](../../src/features/ForecastResearch/features/DirectionalLearning/utils) owns chronological grouped folds, forward-only chart predictions, confirmation fitting, per-feature-availability calibration, the gated boosted-stump comparator, paired performance and deduplicated formation summaries. The complete evaluation dataset ID and the artifact's fit-only data digest have separate scopes.                                             |
| 5C · Inference and artifacts | Portable scorer (`directionalScoring.utils.js`), forecast contract (`directionalForecast.utils.js`) and evidence projection (`directionalEvidence.utils.js`) return frozen marginal estimates or a reason for abstention. Verify imported artifacts through the research digest checker before passing them to pure inference. Artifact availability in historical evaluation is a simulated as-of time.                                                              |
| Offline entry point          | The command (`directional-learning.mjs`), panel adapter (`directionalPanel.mjs`), export writer (`directionalArchive.mjs`) and [shared panel reader](../../scripts/research/frozenMarketPanel.mjs) verify source files, freeze features, join labels, fit on development and evaluate a later external panel. The command is registered in the root package and README. Stored feature and label files are independent and the completion report binds their digests. |

Both September panels yielded 600 matured endpoints and 600 complete paths. Of the 600 external decisions, 552 abstained on conflicting evidence and 48 reported no model artifact. There were 255 distinct formations in the development hour. The November empty panel had 600 scheduled rows and zero labeled endpoints. At this checkpoint, event probabilities and timing had yet to be fitted. These runs measured fixed historical grids. They started no collector or paid experiment.

The final independent rerun reproduced the complete report byte for byte. The report binds five JSONL files of 600 rows each. The November run has separate coverage and no holdout.

| Frozen Phase 5 identity                                           | SHA-256                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| September development directional dataset                         | `b8756600db70db0416c1f4a632e963947dc66b92f2c252a078d78d3845364f6f` |
| September 16 Phase 1 source panel                                 | `989727f55e78756f1f1a65f929156dfcac0963b2dc082a398f6c568a2cb28ebd` |
| September 16 issued forecast records, including unavailable calls | `5d90cfa2b82dd17481c5755eab6a0b8da7bb95cb92c9ea66ed6df21b15cdf4e2` |
| Complete development and external holdout report                  | `24331bffd0b1906c8ec142e2aea8cbaa330e0c6c63be3695fb7ea701e5b3a0b9` |
| November empty directional dataset, endpoint export only          | `16d15aaef685a01f570fdcec05da5741a2d32646a128534c4b0de62f0ef059c8` |

### Phase 5 verification

The focused run passed **251 tests in 28 suites**. The full regression passed **546 tests in 65 suites** on rerun. In the first full run the existing restored-observation evidence export returned zero decision records where its test expected one. That test passed in isolation and on the full rerun. Repository formatting and the production build passed. All five persistent V2 documents, nine phase headings and 275 relative links and fragments were verified. The isolated Phase 1 command also reproduced the shared implementation fingerprint used by Phase 5.

The 28 focused suites cover direction, chronological learning, labels, CLI export/retry and existing snapshot, chart, pressure and settlement workflows. A fitted synthetic artifact survived JSON round-trip and unchanged training after later holdout values changed. Mirrored decelerations produced opposite-sign forecasts while recent price legs still rose or fell. Contract mutation and absence preserved serialized forecasts. The CLI fixtures cover hash rejection, zero-calibration gates, censoring and rollback of an incomplete export. Training (`FitDirectionalCohort.test.js`) · Inference (`ForecastIndependentMovement.test.js`) · Labels (`LabelDirectionalMarkets.test.js`) · Export (`RunDirectionalLearning.test.js`)

The package has no dedicated lint or type-check script. Deno lint and Node syntax checking covered 23 affected files, including tests and scripts. The offline TypeScript check follows the CLI's imports with each new module opted into JS checking. A separate diagnostic with `checkJs: true` forced checking into older imports and reported eight existing inference errors, one in `marketObservations.utils.js` and seven in `coinbaseOrderBook.service.js`. Node 24.20.0, pnpm 11.25.0 and Deno 2.9.6 were used. The feature is offline and exposes no UI to verify in a browser.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase5-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase5-target-rate.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(TechnicalForecast|MarketSnapshots|MarketBenchmarks|SettlementBenchmarks|MarketInventory|BuildEventDataset|AbsorptionResponses|SpotRecording|FollowModelInputs|InspectSettlementEstimate|DirectionalLearning|DirectionalLabels).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase5-full.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase5-full-rate.db'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-phase5-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-phase5-build-rate.db'
pnpm build
$env:DENO_DIR = Join-Path (Get-Location) 'test-artifacts/v2-deno'
'{"unstable":["sloppy-imports"],"compilerOptions":{"checkJs":false,"strict":false}}' | Set-Content test-artifacts/v2-pattern-check.json -Encoding utf8NoBOM
deno check --config test-artifacts/v2-pattern-check.json --no-lock --no-remote --no-npm scripts/research/directional-learning.mjs
$files = @(rg --files src/features | Where-Object { $_ -match '(DirectionalLearning|DirectionalLabels|TechnicalForecast.*[\\/]Direction[\\/]|utils[\\/]directional(Features|Scoring|Evidence|Forecast|LabelContext|Labels|Events)\.utils)' })
$files += @('scripts/research/directional-learning.mjs','scripts/research/directionalArchive.mjs','scripts/research/directionalPanel.mjs','scripts/research/frozenMarketPanel.mjs','scripts/research/verify-market-panel.mjs','scripts/research/researchImplementation.mjs','scripts/research/market-foundation.mjs')
deno lint --no-config @files
foreach ($file in $files) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
```

## Phase 4 checkpoint

The checkout was `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of its tracking reference. The five project documents had staged additions and subsequent unstaged edits. The Phase 1–3 code, tests, scripts and integrations were present as local changes. At entry, the 14 prior checkpoint suites passed all 149 tests. Both 60-decision Phase 3 replay hashes matched the [recorded checkpoint](VALIDATION.md#phase-3-chart-pattern-replay--november-30-2026).

- **Indicators.** [Technical indicators](../../src/features/Forecasting/features/TechnicalForecast/utils/technicalIndicators.utils.js) consumes the private vetted bar history, which now carries measured volume. [Price kernels](../../src/utils/priceIndicators.utils.js) supply identical EMA, RSI and MACD arithmetic to research and PriceChart. The indicator tests include warmup, numerical parity, flat/zero denominators, four RSI divergences and delayed receipt of an earlier RSI input.
- **Pressure.** Market pressure (`marketPressure.utils.js`) selects the source stream. Its trade windows (`pressureTape.utils.js`), liquidity measurements (`pressureLiquidity.utils.js`) and venue comparisons (`pressureAgreement.utils.js`) preserve coverage, clocks and units. The [Coinbase](../../src/services/coinbase/stream/coinbaseTrades.service.js) and [Bybit](../../src/services/derivatives/derivativesMarket.service.js) in-memory adapters accept extended diagnostic windows on opt-in.
- **Chart confirmation.** The tracker (`confirmation.utils.js`) and evidence policy (`confirmationEvidence.utils.js`) assess the original Phase 2 regimes and Phase 3 formation IDs. Support, contradiction, invalidation levels, abstention and grouped evidence remain inspectable beside the raw chart, indicator and pressure outputs.
- **Evaluation.** The replay command (`verify-technical-confirmation.mjs`) uses the [panel reader](../../scripts/research/verify-market-panel.mjs) to compare all-source decision prefixes. The absorption evaluator (`absorptionEvaluation.utils.js`) reads independently matured labels after replay. [Validation](VALIDATION.md) records coverage, denominators and reproduction commands.

### Phase 4 verification

On Windows with Node 24.20.0, pnpm 11.25.0 and Deno 2.9.6, the final focused run passed **227 tests in 24 suites**. PriceChart output also matched the pre-extraction implementation on 5,760 deterministic Coinbase and BRTI fixture points across 1/3/5/15-minute charts, including interrupted warmup. Both Phase 4 panel digests and the original Phase 3 digests reproduced. The [validation record](VALIDATION.md#phase-4-confirmation-replay--november-30-2026) includes counts and replay commands.

The full regression passed **522 tests in 61 suites**. Repository-wide Prettier formatting and the Next.js production build passed. All five V2 documents, nine phase headings and 239 local links were verified, including heading fragments. The package has no dedicated lint or type-check script. Deno lint and Node syntax checking passed on 38 source, verifier and test files. Offline Deno type checking passed for the confirmation engine and absorption evaluator, including the new indicator and pressure calculations. The research API has no UI entry point. Browser and device checks were inapplicable. Tests used isolated storage and the historical verifiers read the frozen exports.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-confirmation-final-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-confirmation-final-target-rate.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(TechnicalForecast|MarketSnapshots|MarketBenchmarks|SettlementBenchmarks|MarketInventory|BuildEventDataset|AbsorptionResponses|SpotRecording|FollowModelInputs|InspectSettlementEstimate).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-confirmation-full.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-confirmation-full-rate.db'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-confirmation-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-confirmation-build-rate.db'
pnpm build
```

The TypeScript 6.0.3 check uses the offline Deno configuration shown in [Phase 3 verification](#phase-3-verification). The pnpm warning setting uses the installed dependencies in this working tree.

```powershell
$feature = 'src/features/Forecasting/features/TechnicalForecast'
$datasets = 'src/features/ForecastResearch/features/EventDatasets'
$env:DENO_DIR = Join-Path (Get-Location) 'test-artifacts/v2-deno'
deno check --config test-artifacts/v2-pattern-check.json --no-lock --no-remote --no-npm "$feature/utils/confirmation.utils.js" "$datasets/utils/absorptionEvaluation.utils.js"
$files = @(rg --files $feature) + @('src/utils/priceIndicators.utils.js','src/features/MarketData/features/PriceChart/utils/chartIndicators.utils.js','src/features/MarketData/features/MarketSnapshots/utils/marketBars.utils.js','src/services/coinbase/stream/coinbaseTrades.service.js','src/services/derivatives/derivativesMarket.service.js',"$datasets/utils/absorptionEvaluation.utils.js","$datasets/__tests__/AbsorptionResponses/EvaluateAbsorptionResponses.test.js",'scripts/research/verify-technical-confirmation.mjs','scripts/research/verify-market-panel.mjs')
deno lint --no-config @files
foreach ($file in $files) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
```

## Phase 3 checkpoint

This run used `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of the tracking branch. The five Phase 0 documents were staged with later unstaged edits. Phases 1 and 2 were already present in the working tree, including the modified README, package, derivatives and dataset source files and untracked capture, replay, baseline, snapshot, structure and test modules. Before Phase 3 edits, all ten checkpoint suites passed their 81 tests and both Phase 2 panel digests reproduced.

| Package | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3A      | The [detector modules](../../src/features/Forecasting/features/TechnicalForecast/utils/patternDetectors) recognize continuation and consolidation boundaries, compression, swing reversals and contextual candles. They consume bars and facts from the [shared Phase 2 adapter](../../src/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils.js). The original and v1 PatternStudies entry points and history builders remain on their existing contract-scoped path. |
| 3B      | The [tracker](../../src/features/Forecasting/features/TechnicalForecast/utils/chartPatterns.utils.js) owns formation identity, revision handling and overlap groups. The [lifecycle](../../src/features/Forecasting/features/TechnicalForecast/utils/patternLifecycle.utils.js) owns pre-issued boundaries, measured objectives, closing breaks, failed-continuation lineage, invalidation and expiry. The [feature register](FEATURES.md) records the frozen thresholds and timing policy.     |
| Replay  | The structure and [pattern verifier](../../scripts/research/verify-chart-patterns.mjs) share one [market-panel reader](../../scripts/research/verify-market-panel.mjs). The [validation record](VALIDATION.md) gives the output digests, counts and attribution limits for all 120 cutoffs. The two verified decision logs were saved under `test-artifacts/v2-phase3-{covered,empty}-decisions.jsonl`.                                                                                         |

### Phase 3 verification

The 14 focused suites passed **149 tests**, including **68 new pattern tests**. The full regression passed **489 tests in 57 suites**. Repository formatting and the Next.js production build passed. The phase's production JavaScript passed focused offline Deno type checking. Deno lint and Node syntax checks passed for all 22 files in the technical feature and three replay scripts combined. All 12 modules reachable through the tracker's static imports belong to TechnicalForecast or MarketSnapshots. All five project documents and their 201 relative links were checked. Browser/device verification was inapplicable because this phase has no UI or served application path.

Run from the checkout root in PowerShell. Node 24.20.0, pnpm 11.25.0 and the installed dependencies were used. The pnpm warning setting lets this checkout use its existing modules. The SQLite paths isolate verification from the working research archive.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-pattern-target.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-pattern-target-rate.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(TechnicalForecast|MarketSnapshots|MarketBenchmarks|SettlementBenchmarks|MarketInventory|BuildEventDataset).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-pattern-full.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-pattern-full-rate.db'
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-pattern-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-pattern-build-rate.db'
pnpm build
```

The repository has no dedicated lint or type-check script. Deno 2.9.6 supplies TypeScript 6.0.3. Phase 3 production modules opt into JavaScript type checking. Reproduce the focused static checks with the following commands.

```powershell
$feature = 'src/features/Forecasting/features/TechnicalForecast'
$scripts = @('scripts/research/verify-market-structure.mjs','scripts/research/verify-market-panel.mjs','scripts/research/verify-chart-patterns.mjs')
$env:DENO_DIR = Join-Path (Get-Location) 'test-artifacts/v2-deno'
'{"unstable":["sloppy-imports"],"compilerOptions":{"checkJs":false,"strict":false}}' | Set-Content test-artifacts/v2-pattern-check.json -Encoding utf8NoBOM
deno check --config test-artifacts/v2-pattern-check.json --no-lock --no-remote --no-npm "$feature/utils/chartPatterns.utils.js"
deno lint --no-config $feature @scripts
foreach ($file in (@(rg --files $feature) + $scripts)) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
```

### Phase 3 measurement limits

The covered panel is a single BRTI hour on a one-minute decision grid. Several families, mirror directions, stream conditions and higher intervals are supported by fixtures only. Short patterns can fall between decisions. The empty panel establishes missing-data behavior. Prospective accuracy, calibrated success probabilities, sufficiently independent pattern outcomes, and concurrent cross-venue or multi-day coverage remain open. Later evaluation must retain incomplete windows, competing outcomes and overlapping exposures. These are measurement limits for subsequent phases.

## Phase 2 checkpoint

The Documents checkout was on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one local commit ahead. The staged Phase 0 documents already had unstaged Phase 1 updates. The prior implementation also included modified README, package and source-loader/derivatives files plus untracked capture, snapshot, baseline and test files. The five previous foundation/replay suites passed all 40 tests before implementation. The two pinned dataset IDs and byte lengths and SHA-256 digests of all ten exported files matched the [Phase 1 manifests](VALIDATION.md).

| Package      | Delivered responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2A           | [Series selection and history](../../src/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils.js) validates the Phase 1 snapshot and runs the pure engine. [Swings](../../src/features/Forecasting/features/TechnicalForecast/utils/structureSwings.utils.js) owns provisional, confirmed and invalidated pivots, equal-price comparisons, structural breaks and fitted lines/channels. [Zones](../../src/features/Forecasting/features/TechnicalForecast/utils/structureZones.utils.js) owns frozen true-range bands and timestamped contact, rejection, sweep, break, retest, failure and ambiguity evidence. |
| 2B           | [Regimes and timeframe roles](../../src/features/Forecasting/features/TechnicalForecast/utils/structureRegimes.utils.js) reports concurrent price-action descriptors, their evidence, conflict and warmup reasons. Its comparisons retain the last observable close and parent boundary for each eligible pair.                                                                                                                                                                                                                                                                                                                        |
| Verification | [Historical prefix verifier](../../scripts/research/verify-market-structure.mjs) compares archived analysis with both isolated and extended receipt replay. [Feature workflows](../../src/features/Forecasting/features/TechnicalForecast/__tests__) exercise market snapshots, revisions, mirrors, failures and timeframe alignment. [Validation](VALIDATION.md) records the historical coverage and reproduction commands.                                                                                                                                                                                                           |

The historical evidence consists of one covered BRTI hour and one empty grid. Seven consecutive 15-minute or hourly bars were unavailable in those one-hour snapshot lookbacks. The execution-stream and multi-hour paths therefore rely on isolated fixtures for this checkpoint. Zone thresholds, regime labels and retracement roles are descriptive. Estimating their predictive value requires the later independent movement labels and validation periods.

### Phase 2 verification

The ten focused suites passed **81 tests**. The full regression passed **421 tests in 53 suites**, including 41 new Phase 2 cases. All ten new JavaScript files passed the linter and Node syntax checks. The four engine modules passed the focused JavaScript type check. Repository formatting and the production build passed. The sandbox initially denied the Windows junction required by Turbopack; the build succeeded with that permission and isolated storage paths. Desktop and mobile browser checks were inapplicable because Phase 2 adds no UI or served forecast path. The [historical validation](VALIDATION.md) records all 120 matching cutoffs, data coverage, outputs and remaining measurement limits.

Reproduce the feature and compatibility workflows from the checkout root. The database variables below isolate Jest and the production build. The historical command in [Validation](VALIDATION.md) reads only the pre-existing frozen exports.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-structure-jest.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-structure-rate.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(TechnicalForecast|MarketSnapshots|MarketBenchmarks|SettlementBenchmarks|MarketInventory|BuildEventDataset).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
pnpm test
pnpm format:check
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-structure-build.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-structure-build-rate.db'
pnpm build
```

The package has no lint or standalone type-check script. For additional static verification, the installed Deno 2.9.6 provides a linter and TypeScript 6.0.3. The four Phase 2 engine modules opt into JavaScript type checking. The following offline check uses the repository's existing extensionless dependency imports, with a temporary config and cache under the ignored test directory. Enabling `checkJs` across the entire dependency graph also surfaced a pre-existing inference diagnostic for the optional `conflictingTradeId` field in Phase 1's [observation projector](../../src/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils.js).

```powershell
$feature = 'src/features/Forecasting/features/TechnicalForecast'
$verifier = 'scripts/research/verify-market-structure.mjs'
$env:DENO_DIR = Join-Path (Get-Location) 'test-artifacts/v2-deno'
'{"unstable":["sloppy-imports"],"compilerOptions":{"checkJs":false,"strict":false}}' | Set-Content test-artifacts/v2-structure-check.json -Encoding utf8NoBOM
deno check --config test-artifacts/v2-structure-check.json --no-lock --no-remote --no-npm "$feature/utils/marketStructure.utils.js"
deno lint --no-config $feature $verifier
foreach ($file in (@(rg --files $feature) + $verifier)) { node --check $file; if ($LASTEXITCODE) { throw "Syntax error in $file" } }
```

## Phase 1 checkpoint

The working checkout was `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`. The five Phase 0 documents were already staged and the branch was one commit ahead of its tracking reference. The four Phase 0 regression suites passed again, 44 tests total. The implementation and documentation updates for this checkpoint are working-tree changes.

| Package                      | Delivered responsibility and evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1A · Inventory and recording | The [inventory loader](../../src/services/research/marketFoundation/marketFoundationSources.service.js), [coverage calculator](../../src/services/research/marketFoundation/marketInventory.service.js) and [SQLite reader](../../src/services/research/marketFoundation/snapshotArchive.service.js) report source identity, schema, date, interval, receipt kind, distinct fixed-cadence slots and gap reasons. They verify snapshot and decision identity and checksums. An opt-in [recorder](../../src/services/research/marketFoundation/marketRecording.service.js) and [bounded capture command](../../scripts/capture-market-foundation.mjs) cover public Bybit frames and Coinbase minute responses. The existing [derivatives stream](../../src/services/derivatives/derivativesStream.service.js) exposes the optional recording callback. The existing [source loader](../../src/services/research/eventDatasets/eventDatasetSources.service.js) can supply archive metadata. |
| 1B · Causal market snapshots | [MarketSnapshots](../../src/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js), its [observation projector](../../src/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils.js) and [bar builder](../../src/features/MarketData/features/MarketSnapshots/utils/marketBars.utils.js) share one live and replay implementation. Eight UTC intervals retain venue, currency, boundary, measured coverage and revision cutoff. The report records source and lookback eligibility separately from label availability.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 1C · Frozen baselines        | [Movement](../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js) evaluates zero change and three-minute momentum at ten horizons. Settlement (`settlementBenchmarks.utils.js`) and its archive reader (`settlementBenchmarks.service.js`) compare receipt-verified current-side, reproduced zero-drift and the actual issued production forecast. The [report writer](../../src/services/research/eventDatasets/marketBenchmarkReport.service.js) exports hashed market inputs, predictions, labels, paired checkpoint rows and quality. The [offline command](../../scripts/research/market-foundation.mjs) is registered in [package.json](../../package.json) and linked from the [README](../../README.md).                                                                                                                                                                                                                               |

The measured counts, cohort selection, baseline scores and reproduction commands are in [Validation](VALIDATION.md). The empty grid records an outage in local evidence. The covered grid demonstrates that the same pipeline can score an eligible hour. No network feed, paid experiment, training cycle, activation or account operation was run.

### Phase 1 verification

The [Phase 1A follow-up](VALIDATION.md#phase-1a-replay-and-inventory-verification) verified WebSocket identity through raw recordings and saved collector snapshots, as well as gap and retention reporting. All 102 targeted tests passed across 10 suites. The first regression run hit the previously recorded Windows collector shutdown timing failure. The final run passed all 643 tests in 76 suites. Repository formatting and the production build also passed. The original baseline measurements below refer to the implementation used for the frozen panels.

The full regression run passed **380 tests in 48 suites**. Repository-wide `pnpm format:check` and the production `pnpm build` passed. The five project documents, nine phase headings and 155 relative links were verified. An additional CLI run against an absent archive produced an empty settlement panel and an explicitly unavailable movement forecast.

Verification used Windows, Node 24.20.0, pnpm 11.25.0, Jest 30.5.1 and Prettier 3.9.6. The installed pnpm reported a workspace-state mismatch and attempted dependency installation on its default setting. The checks used `$env:pnpm_config_verify_deps_before_run = 'warn'` to run the existing installed tools. The production build used isolated research and rate-limiter paths and needed the Windows junction permission for Turbopack under `.next`.

| Check                              | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phase 0 checkpoint                 | Four original suites, 44 tests passed before implementation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Owning and compatibility workflows | Fourteen suites, 126 tests passed. These cover [inventory and capture](../../src/features/ForecastResearch/features/EventDatasets/__tests__/MarketInventory/InventoryMarketArchives.test.js), [causal replay and bars](../../src/features/MarketData/features/MarketSnapshots/__tests__/Replay/BuildMarketSnapshot.test.js), [directional exports](../../src/features/ForecastResearch/features/EventDatasets/__tests__/MarketBenchmarks/FreezeMarketBenchmarks.test.js), settlement comparisons (`CompareArchivedCheckpoints.test.js`) and existing replay, spot and Kalshi capture, forecast inputs, display and settlement rules. |
| Export integrity                   | Rebuilt both pinned panels independently. Each rebuild reproduced its manifest, complete quality report and all five artifact hashes. Rehashed all written artifact bytes and checked their sizes against the manifest.                                                                                                                                                                                                                                                                                                                                                                                                              |
| Lint and type tooling              | All 19 changed JavaScript source, command and test files passed `node --check`. The package defines no ESLint or standalone type-check command. The JavaScript project uses `jsconfig.json` aliases without `checkJs`. Next's build ran its configured TypeScript step.                                                                                                                                                                                                                                                                                                                                                              |
| Browser and data checks            | Phase 1 changes offline commands, a public-feed recording callback and pure market projection. Desktop and mobile UI checks were inapplicable. Recorder verification used isolated files and simulated feeds. The real archive was opened read-only and had no WAL, SHM or journal sidecars after verification.                                                                                                                                                                                                                                                                                                                      |

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
$env:TURSO_DATABASE_URL = 'file:test-artifacts/v2-jest-fixture.db'
$env:KALSHI_RATE_LIMIT_DATABASE_URL = 'file:test-artifacts/v2-jest-rate-fixture.db'
$suites = @(rg --files src/features | Where-Object { $_ -match '(EventDatasets|MarketSnapshots|SpotRecording|KalshiIngestion|ModelInputs|SettlementDetails|VerifySettlementRules).*\.test\.jsx?$' })
pnpm test --runTestsByPath @suites
pnpm test
pnpm format:check
pnpm build
```

Run the historical report commands in [Validation](VALIDATION.md) in a separate shell using the documented local evidence archive.

### Remaining measurement gates

- The default raw capture directories were absent. The stored spot and derivatives aggregates cannot establish exchange-trade continuity, depth history or measured liquidation-free intervals. The legacy Coinbase minute candles lack batch receipt times. The bounded recorder can gather prospective evidence if separately operated.
- Eleven checkpoint snapshots disagreed with the frozen incumbent replay. They remain excluded from the zero-drift replay comparison. The original issued forecast remains available for the production panel when it passes its own checks.
- The demonstrated directional cohort covers one contiguous hour. Historical inputs were archived during contract-triggered collection. Multi-day market-clock coverage, multi-venue synchronization, supported hour-bar warmup and independent out-of-sample windows still require measurement. Source-to-BRTI conversion, technical forecasting and settlement integration belong to later phases.

## Phase 0 audited checkout and scope

The supplied OneDrive path did not exist on this machine. The audit used the existing `C:\Users\jacob\Documents\Projects\BitcoinTracker` checkout on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`. Its working tree started clean, one local commit ahead of the existing `origin/main` tracking reference. The checkout already included market feeds, settlement estimates, technical-pattern studies, replay and research learning. Older README links to `docs/prediction-redesign-phases.md` and some capture guides point to files absent at this revision. The source files, tests and current architecture standards govern this audit. This V2 plan has its own phase numbering and stop points.

Phase 0 was the first authorized phase and had no prerequisite phase. It used local source, archived metadata and isolated fixtures. No production or collector process, model training, historical benchmark evaluation, migration, deployment or account action was needed.

## Phase 0 acceptance record

| Phase 0 gate                                        | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing behavior traced                            | Browser and collector paths, source/fallback policies, immutable checkpoint and official-outcome lifecycle, API payloads, archive, UI and legacy selection are documented. [Architecture](ARCHITECTURE.md)                                                                                                                                                                                                                                                                                                                           |
| Reactive behavior explained from executable code    | The unshifted settlement path is anchored at the latest qualifying BRTI or Coinbase proxy. Capped, decaying flow can shift the path. The rounded-average threshold and shrinking variance generally favor a positive cushion. Displayed RSI/MACD, target-aware pattern research and activated outcome candidates have distinct roles. See `getSampleDistribution`, `getAverageDistribution`, `getAboveProbability` and `getResearchForecast`. Settlement calculation (`forecast.utils.js`) · Selection (`researchForecast.utils.js`) |
| Two independent responsibilities specified          | A market-only engine produces movement, uncertainty, evidence and joint paths. A one-way settlement adapter combines that frozen result with contract rules and observations. The plan includes target-mutation, contract-removal and path-conditioning tests in normal browser, replay and collector workflows. [Architecture](ARCHITECTURE.md) · [Validation](VALIDATION.md)                                                                                                                                                       |
| All future phases specified against this repository | Phases 1–8 each identify deliverables, owners, dependencies, acceptance criteria and a stop. The plan preserves the incumbent and immutable archives and separates shadow evaluation from model selection and trading. [Plan](PLAN.md)                                                                                                                                                                                                                                                                                               |
| Existing behavior preserved                         | The only checkout additions for this phase are the five Markdown files below. Four existing regression suites passed. No product code, tests, configuration, account history or versioned model changed.                                                                                                                                                                                                                                                                                                                             |

## Phase 0 files delivered

| File                               | Responsibility                                                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PLAN.md](PLAN.md)                 | Phase sequence, detailed requirements, implementation order, work packages, acceptance and handoff procedure                                                                     |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Current source-to-display audit, model equations and selection, feed and contract boundaries, proposed owners, interfaces, path/settlement semantics and compatibility decisions |
| [FEATURES.md](FEATURES.md)         | Source, units, lookbacks, granularity, timing, coverage, current reuse limits and proposed features, market events and labels                                                    |
| [VALIDATION.md](VALIDATION.md)     | Verified local inventory, existing benchmark capabilities, reproducible methodology, as-of eligibility, paired baselines, leakage/uncertainty controls and rollout gates         |
| [STATE.md](STATE.md)               | Checkout, current acceptance evidence, commands, limitations and exact next authorized starting point                                                                            |

## Phase 0 verification

Four existing suites passed, **44 tests in total** (Node 24.20.0, Jest 30.5.1). They exercise fresh and unavailable model inputs, the displayed settlement estimate, receipt-time event replay and settlement rule behavior. The archive inventory queries and local source links were checked. Prettier 3.9.6 covers the five delivered files. There are no configured lint or type-check scripts in this JavaScript checkout. The full Jest suite, application build and interactive UI checks were outside this documentation-only change under the repository's [verification guidance](../../AGENTS.md). These checks provide no V2 performance results.

Reproduce the focused tests from the checkout root in PowerShell with its installed dependencies. The initial `pnpm test` invocation triggered a dependency-install check and could not write a temporary file in the sandbox. Calling the installed Jest binary directly ran the same suites without installing packages:

```powershell
$suites = @(
  'src/features/Forecasting/features/LiveEstimates/__tests__/ModelInputs/FollowModelInputs.test.jsx'
  'src/features/Forecasting/features/LiveEstimates/__tests__/SettlementDetails/InspectSettlementEstimate.test.jsx'
  'src/features/ForecastResearch/features/EventDatasets/__tests__/Replay/BuildEventDataset.test.js'
  'src/features/SimulatedTrading/features/TradingAdvisor/__tests__/MarketRules/VerifySettlementRules.test.js'
)
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath @suites
```

To check formatting and scope, run these from the checkout root. The final status should show only the five new documents for this phase when starting from the recorded clean tree. The tracked diff does not include untracked files, so inspect both outputs.

```powershell
node node_modules/prettier/bin/prettier.cjs --check "docs/bitcoin-forecast-v2/*.md"
git diff --check HEAD
git status --short --branch --untracked-files=all
```

To verify document names, headings and relative Markdown links:

```powershell
@"
from pathlib import Path
import re

root = Path("docs/bitcoin-forecast-v2")
expected = {"PLAN.md", "ARCHITECTURE.md", "STATE.md", "FEATURES.md", "VALIDATION.md"}
assert {p.name for p in root.iterdir()} == expected
links = 0
for doc in sorted(root.glob("*.md")):
    body = doc.read_text(encoding="utf-8")
    assert body.startswith("# ") and "\n## " in body, doc
    for target in re.findall(r"\[[^\]\n]*\]\(([^)\s]+)\)", body):
        if target.startswith(("https://", "http://", "#")):
            continue
        assert (doc.parent / target.split("#")[0]).exists(), (doc.name, target)
        links += 1
plan = (root / "PLAN.md").read_text(encoding="utf-8")
assert re.findall(r"(?m)^## Phase ([0-8]) ", plan) == list("012345678")
print(f"Verified {len(expected)} documents, nine phase headings and {links} local links.")
"@ | python -B -
```

The separate database inventory and reproduction queries are in [VALIDATION.md](VALIDATION.md). Tests use fixtures. Counts from the local archive describe stored records and timing flags only.

## Dependencies identified at Phase 0

- **Historical eligibility.** The archive contains 2,652 research input snapshots. Of those, 2,626 passed the saved replayability guard, and zero had full receipt-time verification. Individual timestamped sources may still qualify. Audit receipt and revision provenance per source. A later REST backfill cannot establish what an earlier prediction saw.
- **Coverage.** Stored forward BRTI labels cover 15, 60 and 180 seconds. Exact endpoint labels cannot establish intrahorizon path order. The two default raw recording directories were absent locally. Custom capture locations and remote storage remain unverified. Concurrent high-resolution spot, futures, depth and liquidation history for all requested windows is unestablished. A missing stream is unknown.
- **Leakage and reuse.** Older pattern/learning/reversal vectors contain strike-derived or outcome inputs. Some code assumes selected-market availability. Use a market-clock projection with an explicit nested allowlist. Preserve historical contract checkpoints for paired comparisons and generate contract-independent samples for movement evaluation.
- **Uncertainty and rules.** A source-specific spot/futures-to-BRTI basis model, joint path calibration, and enough observed pattern successes and failures are open dependencies. The existing proxy floor and flow limits are engineering assumptions. Reverify concrete contract rules and halfway handling at Phase 6. Keep local gaps distinct from an official source-agency outage.
- **Operational boundaries.** The same legacy forecast supports collector, advisor and simulated trading callbacks. Automatic legacy learning review can write research state. The V2 namespace and opt-in shadow path must keep activation, immutable decisions and execution isolated. No deployment state or current feed entitlement was inferred from local artifacts.

## Next phase

The round-based refactor is at the [Phase H development evaluation checkpoint](#round-forecasting-phase-h-checkpoint).

**Subsequent checkpoint.** The [December 1 study](#phase-8a2-registered-untouched-evaluation) registered the 8A.2 calendar and data sources. The [Phase 8B decision](#phase-8b-controlled-rollout) retains the incumbent. A future shadow freeze requires a qualifying, independently evaluated configuration. [Phase 8 requirements](PLAN.md#phase-8--out-of-sample-evaluation-and-controlled-rollout)
