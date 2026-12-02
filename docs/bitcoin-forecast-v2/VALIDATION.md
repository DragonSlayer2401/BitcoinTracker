# Forecast V2 validation

## Round forecasting Phase H verification

The [forward lock](round-forward-lock.json) records the incumbent heuristic and its source archive before the reserved window opens. The archive contains 301 runtime source and dependency configuration files. Its working-source digest matches the final scoring report. The lock identifies the candidate for a later evaluation. Deployed issuer provenance and future evidence availability still require verification.

**Software checks.** All 17 focused evaluation tests passed across five suites. The full regression passed 596 tests across 80 suites. Repository formatting, the production build, scoped lint on 15 files and scoped TypeScript checks on ten runtime and replay files passed. The archive tests exercised committed WAL rows, excluded uncommitted evidence and checked source checksums. The command test verified exclusive snapshot creation, offline scoring with the database removed, digest rejection and the reserved-window boundary. [Snapshot tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundEvaluation) · [Opening tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/RoundEvaluation) · [Monitoring and exit tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/RoundMonitoringEvaluation) · [Level tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/BoundaryEvaluation)

**Opening calls.** On December 2 the frozen development window contained all 34 quarter-hours starting from 00:00 through 08:15 UTC. The receipt cutoff was 08:40 UTC. Three eligible calls were each issued about 59.96 seconds before opening. All three used Coinbase price evidence and predicted UP. Each had an independently recorded exchange result on its matching contract. The underlying forecast gave a direction without a settlement probability, BRTI average estimate or settlement interval. Those calibration and error measures have zero eligible observations. [Registered protocol](round-evaluation-protocol.json) · [Opening scorer](../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundOpeningEvaluation.utils.js)

| Round start (UTC) | Recorded reason      | Original call | Official result |
| ----------------- | -------------------- | ------------- | --------------- |
| 07:45             | Observed price trend | UP            | YES             |
| 08:00             | Chart trend          | UP            | YES             |
| 08:15             | Primary price path   | UP            | NO              |

Coverage across the full calendar window was 3/34 (8.8%). Four legacy openings recorded PASS, six rounds had explicit missed-opening records, and 21 had no opening record. Absence alone cannot establish whether the recorder was operating or prices were missing. Both flat-price and single-observation tie-break counts were zero among the three issued calls. The early, middle and late folds contained 16, 7 and 9 scheduled rounds with 0, 0 and 3 eligible calls. Two intervening rounds counted toward overall coverage. These are forward slices of one previously observed development day.

On the three settled calls, the engine, always-UP and the last official result known at issuance each scored 2/3. Always-DOWN scored 1/3. The original records contained enough data to reconstruct the simple price-momentum comparison for one call, which both methods got right. The evidence supports neither a directional advantage over always-UP nor a parameter change. [Baseline and time rules](../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils.js)

**Monitoring and exits.** All three issued rounds had monitoring records. The evaluator admitted 273 assessments. It found zero elevated structural warnings, zero adverse BRTI recovery trajectories with eligible evidence, zero priced early sales and zero matched realized advisor sale fills. Three hypothetical positions appeared. The after-cost difference against holding, return probability calibration and accuracy of early exits are unavailable. The workflow tests separately exercise a sold position that would win, an avoided loss, a missing or expired executable quote, a partial sale and a later return with causal price receipts. [Monitoring scorer](../../src/features/ForecastResearch/features/EventDatasets/utils/roundMonitoringEvaluation.utils.js) · [Economics](../../src/features/ForecastResearch/features/EventDatasets/utils/roundExitEvaluation.utils.js)

**Price movement and levels.** Both original BRTI panels had been inspected in earlier phases. The October ten-horizon chart replay issued 1,948 of 3,600 forecasts and scored 658 correct directions on those 1,948 matched outcomes, including neutral calls. Its mean absolute price error was $20.39 against $19.74 for zero change and $30.90 for momentum. The price interval covered 1,555/1,948 outcomes. December had nine matched observations, zero correct directions and three covered intervals. Scenarios in the separate six-horizon path replay had $32.11 mean absolute error versus $19.63 for zero change on 913 October pairs. December had seven pairs at $34.48 versus $28.04. Horizons overlap and the panels cover only two dates.

For the three-minute boundary study, each level contributed its first eligible issued call, including when that call was censored. October yielded 35 distinct boundaries, 23 repeated calls excluded and one censored boundary. The observations included three rolling range edges. Actual price touched 23 of 34 resolved levels. The primary scenario predicted 16 of those touches. For first-touch timing, the primary path's minimum possible mean absolute error was 22.1 seconds over 16 hits, given the observed bar-time bounds. On the ten touches predicted by both primary and flat paths, each had a zero lower-bound error. These paired cases include levels already occupied at issuance.

| October label             | Observed positives | Primary correct | Flat path correct |
| ------------------------- | -----------------: | --------------: | ----------------: |
| Touch                     |              23/34 |           23/34 |             21/34 |
| Support bounce            |               5/15 |           12/15 |             10/15 |
| Resistance rejection      |               2/18 |           12/18 |             16/18 |
| Closing break             |               7/33 |           21/33 |             26/33 |
| Break followed by reclaim |               1/33 |           32/33 |             32/33 |

Neither path predicted the one break followed by reclaim. The report includes the full counts by original timeframe and strength, including 15 unestablished, 12 mixed, three deteriorating and four strengthening levels among the 34 resolved boundaries. All four December boundaries were censored before label maturity. The original monitoring replay again classified 9/12 five-minute price moves correctly against 6/12 for the no-warning baseline. In the five-capture native settlement replay, the minute schedule produced two scored probability estimates on one verified contract, with Brier score 0.406. Repeated estimates on that contract cannot establish calibration across contracts. [Level replay](../../scripts/research/evaluate-boundary-events.mjs) · [Native settlement reproduction](#reproducing-the-measurements)

**Geometry and latency.** The chronological replay reproduced the prior full annotation hashes on both panels. It checked 4,253 projected paths on 360 October cutoffs and 138 paths on 12 December cutoffs. Detector evaluation through chart-option preparation took a median 95 ms and p95 129 ms on October, and 35 ms and 52 ms on December, with zero measured ticks above one second. A separate Chrome 158 development dashboard replay used two warmups and 15 one-second updates at each viewport size. From the clock notification through the second animation frame following the corresponding forecast issue and SVG update, p95 was 200 ms at 1440 × 900 and 181 ms at 390 × 844. Both viewport checks used the same desktop CPU and isolated feeds. These measure a rendering opportunity and exclude production networking and physical display latency.

**Reproduction.** The working SQLite database was opened read-only. Source records and verified outcome receipts were copied into one snapshot. The digest of the December 2 freeze was `4e0d8f9c5bfab3341a771102f4becd614f35815327d28db45ed05b3639c9eabe`; the protocol digest was `930b0ac1958f1a2693fa7d056e72c7159c1f49562eebf5316229ec6791f48326`. Scoring that snapshot requires only the local file and its digest. A new freeze can reflect later archive additions or a different implementation fingerprint. The checkout's snapshot and local reports are under `test-artifacts/phase-h-07835f37/`. The forward window remains reserved. No prospective outcomes were read and no model was trained.

```powershell
$receipt = pnpm --silent research:evaluate-rounds freeze --database data/bitcoin-research.db --output NEW-SNAPSHOT.json | ConvertFrom-Json
pnpm --silent research:evaluate-rounds score --snapshot $receipt.snapshot --sha256 $receipt.sha256
$october = 'test-artifacts/v2-phase5b-historical/oct10'
$december = 'test-artifacts/v2-phase6b-dec01-0600/foundation'
pnpm research:evaluate-levels $october
pnpm research:evaluate-levels $december
pnpm research:evaluate-paths $october $december
pnpm research:evaluate-movement $october --output NEW-OCTOBER-DIRECTORY
pnpm research:evaluate-movement $december --output NEW-DECEMBER-DIRECTORY
pnpm exec tsx --tsconfig jsconfig.json src/features/Forecasting/features/ChartAnnotations/__tests__/Replay/helpers/replayChartAnnotations.mjs --timing $october $december
```

## Round forecasting Phase G verification

**Live Coinbase feed.** A separate browser session opened the local development dashboard with its normal public Coinbase candle and ticker endpoints. Kalshi, round storage and the external WebSocket were isolated. The chart received 180 candles and displayed 22 markings with the default settings, including the detected range compression and its bullish and bearish objectives. Marking counts depend on the incoming prices and the selected window.

With only the deterministic Coinbase candle fixture available, the same desktop and mobile checks showed 23 markings. Expanded-chart settings and the inspector remained clickable on both price feeds through source and round switches. Overlay choices persisted across those switches.

**Default chart display.** In Chrome at 1440 × 900 and 390 × 844, replaying recorded BRTI prices through the dashboard produced 24 markings on first load. A click on the desktop chart opened the double-bottom objective. A tap on the mobile plot selected its neckline. The price plot labeled its projected movement, and the RSI pane labeled a bullish divergence. Keyboard selection of the one-minute evidence timeframe reduced the list to 13 matching markings. Zoom, pan, reset and resizing kept the geometry aligned. A saved horizontal drawing survived reload. Switching to Coinbase hid BRTI evidence. A separate completed-round fixture displayed the original call, a hypothetical exit recommendation and the official outcome. These checks ran against the local development dashboard with fixture API responses and external streams blocked.

**Regression checks.** The four chart, controls, history and endpoint suites passed 22 tests. All 579 tests in 75 suites passed. Repository formatting, the production build, scoped lint on 14 files and TypeScript checks on 11 affected runtime files passed. The renderer tests verify actual SVG coordinates and a settlement published after the round close. [Renderer tests](../../src/features/MarketData/features/PriceChart/__tests__/EngineAnnotations/RenderEngineAnnotations.test.js) · [Control tests](../../src/features/MarketData/features/PriceChart/__tests__/ChartOverlays/ChooseChartOverlays.test.jsx)

**Recorded-round reads.** The chart history and round endpoint suites passed 11 tests. The chart exercises multi-page reads at one server cutoff, duplicate opening IDs, full retry after a page failure, rejection of changed source or cutoff, cancellation when changing rounds, live rollover, and historical refresh frequency. The endpoint suite uses an in-memory database to exercise the original issue, risk history and official settlement at different cutoffs. The selector test keeps a completed round pinned across rollover and returns it to live. [Chart history tests](../../src/features/Forecasting/features/RoundForecast/__tests__/ChartHistory/ReadChartRoundHistory.test.jsx) · [Endpoint tests](../../src/features/Forecasting/features/ChartAnnotations/__tests__/RoundHistory/ReadRoundAnnotations.test.js)

## Round forecasting Phase F verification

**Geometry and identity.** Workflow tests use the actual market, pattern, indicator, forecasting and round evidence owners. They verify source and receipt alignment, observed range coordinates, pivot confirmations, break/retest/reclaim on both sides, original pattern and flagpole anchors, neckline slope, paired price/RSI geometry, MACD/volume attribution, conditional path knots, terminal ranges and time-only fills. Revisions keep entity identity. A changed source, recording, provenance or cutoff cannot borrow another stream's geometry. A cold read of an older checkpoint can establish only the fields and publication clocks available at that vintage. [Annotation tests](../../src/features/Forecasting/features/ChartAnnotations/__tests__)

**Recorded rounds and operational checks.** A real Next.js GET using a seeded temporary SQLite database returned no opening before issuance, 40 annotations at technical issuance and 44 for the completed round. The late contract decision first appeared at its actual issue time, 3.5 seconds after open. Three one-assessment pages merged to the complete set, including official YES. Five invalid requests returned 400, POST returned 405 and the stored evidence hashes matched before and after the reads. The check blocked external market access. No chart overlays or user-facing controls were introduced in Phase F.

**Compatibility.** All 651,769 bytes across six incumbent fixture outputs matched the pre-F snapshot. The fixtures covered 12 chart issues with 71 issued horizons, five capture summaries, 81 settlement observations with 33 available estimates, two projected trading inputs, two paper decisions and six advisor decisions. These checks measure output compatibility. Geometry replay evaluates causal placement and state, and supplies no trading-performance estimate.

Reproduce the market replay from the repository root with the original panel directories.

```sh
pnpm exec tsx --tsconfig jsconfig.json src/features/Forecasting/features/ChartAnnotations/__tests__/Replay/helpers/replayChartAnnotations.mjs test-artifacts/v2-phase5b-historical/oct10 test-artifacts/v2-phase6b-dec01-0600/foundation
```

**Recorded geometry.** Two independent passes reproduced every complete snapshot, including labels, explanations, source information, coordinates and revision state. Every observed coordinate passed its visibility clock check. The October replay independently matched 780,186 zone markers to their recorded closing prices and all knots of 4,253 projected paths. The December counts were 5,080 and 138. The panels contain original market observations. Recorded fills and official round events were exercised separately in the round tests.

| Original BRTI panel (UTC) | Cutoffs | Total annotation appearances | Distinct IDs | Changed existing rows | Unchanged rows | Median / maximum full JSON  |
| ------------------------- | ------: | ---------------------------: | -----------: | --------------------: | -------------: | --------------------------- |
| October 10, 03:00–08:59   |     360 |                    1,096,555 |       60,605 |                86,722 |        949,210 | 6,578,885 / 8,938,569 bytes |
| December 1, 06:03–06:14   |      12 |                       12,409 |        2,535 |                 1,768 |          8,106 | 2,230,805 / 2,693,449 bytes |

Complete-output SHA-256 was `56a7f30a0edd3bc31e9d06a2f9ef44f3da4963ba40a66c6d7b6b9a8abd27ae72` for October and `34b319fd4dc04342ad82d95453ca324e5cf9f1e594140cb0eda1278e46ee2b06` for December. October comprised 1,030,898 structure rows, 46,990 pattern and momentum rows, and 18,667 forecast rows. These counts include the same entity appearing at successive cutoffs.

On the verification machine, the October in-process projection took a median 10.34–10.40 ms and a 95th percentile of 17.02–18.99 ms across the two runs. December took a median 3.05 ms. These timings cover annotation generation after detector evaluation. The largest snapshot contained 4,207 annotations, including 6,983,124 bytes of event markers. Lazy evaluation, timeframe selection and incremental rendering matter for the live chart. Browser rendering latency and zoom/resize behavior belong to Phase G.

**Engineering checks.** All 240 tests in 31 owning suites passed. The Phase F regression run passed 541 tests across 70 suites. A final run with concurrent opening-recorder changes present passed all 546 tests across 71 suites. Repository formatting, the production build and syntax checks for 27 JavaScript files passed. Scoped TypeScript 6.0.3 found zero diagnostics in 20 runtime files and their imports. Deno reproduced four existing findings in the research repository and validation helper, with no additions in the Phase F files. Visual layout, keyboard interactions and chart rendering will be evaluated with the Phase G overlays.

## Round forecasting Phase E verification

**Historical technical warning.** Before scoring, the comparison fixed one checkpoint ten minutes after each scheduled opening. The warning was an at-risk or invalidated directional opening at that checkpoint. The label was whether the exact BRTI endpoint at round close moved adversely from the checkpoint price in the following five minutes. The comparator always predicted no adverse move. The replay uses original, chronological price prefixes, excludes unresolved directional openings and checks future labels only when their evaluation vintage arrives. Both panels had already been inspected in earlier phases. [Reproduction helper](../../src/features/Forecasting/features/RoundForecast/__tests__/RoundThesis/helpers/replayRoundThesis.mjs)

The October panel had 360 cutoffs, 24 technical openings and 336 follow-ups. Twelve directional checkpoints qualified. Of six adverse moves, the monitor warned on four and missed two. Of six remaining moves, it raised one false warning. That gives nine correct classifications out of twelve, against six for the comparator. The December panel had twelve cutoffs and zero scheduled openings. Zero historical contract decisions qualified for scoring. These measurements describe the direction of a five-minute price move in a small, previously inspected sample.

```sh
pnpm exec tsx --tsconfig jsconfig.json src/features/Forecasting/features/RoundForecast/__tests__/RoundThesis/helpers/replayRoundThesis.mjs test-artifacts/v2-phase5b-historical/oct10 test-artifacts/v2-phase6b-dec01-0600/foundation
```

Repeated runs produced SHA-256 `17a71e10cd043b5dad14fe608e439c02138945e460c5b65d8ceeb861b71f3903` for October and `3c5aa66746966c4bf50a41f114055b11b3d9ab6e50323edc65bce1a93b2b11c7` for December. October follow-ups comprised 168 unavailable, 4 strengthening, 35 viable, 64 deteriorating, 44 at-risk and 21 invalidated. The replay linked 312 follow-ups to a preceding measurement.

**Historical exit evidence.** The five original native settlement recordings contained 26,724 rows. Four recorded order books, with 55 REST snapshots and 23,350 frame inputs in total. Zero contained the event-specific fee schedule inputs needed to qualify exit value. There were zero historical after-cost sell-versus-hold comparisons. The default exit thresholds are conservative policy choices with no historical fit. Opening accuracy, recovery calibration and realized trading benefit remain unmeasured here.

**Verification scope.** Owning tests cover normal retracements, sharp reversals, failed and successful reclaims in both directions, overlapping observers, the observation/issue clock, missing reference data, quote depth and expiry, filled and hypothetical positions, and official settlement after a process restart. The sale fixture exercises a bearish BRTI opening, a real simulated ledger fill, subsequent structural failure, 59 observed closing readings, a current full-depth bid and explicit trading rules. It saves SELL DOWN and reads it back from the store. The runtime market parser currently receives no separate quantity or halfway-rounding evidence. The default feed therefore withholds actionable sales when those trading terms are missing. [Thesis tests](../../src/features/Forecasting/features/RoundForecast/__tests__/RoundThesis) · [Position tests](../../src/features/Forecasting/features/RoundForecast/__tests__/PositionAdvice) · [Monitor and API tests](../../src/features/Forecasting/features/RoundForecast/__tests__/RoundMonitoring)

**Desktop, mobile and HTTP.** Chrome at 1440 × 900 and 390 × 844 exercised reload, quote expiry, future selection, continued active observation and rollover with mocked feeds. Both views fit the viewport with no JavaScript errors. In a separate Next.js HTTP check using isolated SQLite and a delayed market fixture, a bodyless same-origin POST returned before the official result was available. The background task then wrote the prior round's verified YES and hypothetical SETTLED. Repeating the heartbeat kept one history entry. The API rejected a nonempty body and a foreign origin. Six incumbent fixture outputs matched their pre-change bytes (651,769 bytes total).

**Engineering checks.** The 13 owning suites passed all 129 tests. The full regression run passed all 516 tests across 65 suites. Repository formatting and the production build passed. Scoped TypeScript 6.0.3 checking of 24 runtime files reported zero diagnostics. Forcing checking on the shared advisor utility separately reproduced 38 pre-existing diagnostics at the same locations before and after the type-only edit. Deno lint reproduced the same 14 pre-existing `require-await` findings in the collector test and research repository, with zero new findings. Database, browser and HTTP verification used isolated storage.

## Round forecasting Phase D verification

**Opening issuance and storage.** Isolated workflow tests exercised UP, DOWN and PASS, a rounded tie, a flat market, conflicting alternatives, native Coinbase candles, a missing exact index receipt, and a reference arriving in the closing minute. Two SQLite clients with competing price sources and references kept one technical issue and one decision. Tests reopened the database, retried the losing candidate, changed the selected contract, advanced to settlement and read older issuance vintages. A delayed on-time write retained its original observation and later write clocks. A reference first available after close could not produce a pre-close decision. [Domain tests](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningDecision) · [Concurrent writer tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundOpenings)

The live-workflow tests used bodyless same-origin HTTP heartbeats, a temporary store and mock upstream feeds. They recovered pre-open data on a fresh worker, applied a late official reference, retained local evidence on a warmup-store failure and exercised a cold start past grace. Reading an unobserved schedule created no record. Nonempty heartbeats and cross-origin writes were rejected. Collector tests exercised restart and a price reversal after issuance. [HTTP tests](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningObserver) · [Collector tests](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector)

**Recorded evidence.** The original October 10 BRTI panel contained 360 minute cutoffs and 24 scheduled quarter-hour openings. All 24 yielded a reproducible independent technical issue. Twelve had a primary price path. Duplicate proposals reproduced the original bytes, and all 336 later observations preserved the originals. Repeated runs gave SHA-256 `704ac2a070e11f67747279b3ac31c587faa87f3c6c1ef68aacc54175a0fc118e`. The 115 matching legacy checkpoint rows supplied targets for 23 rounds and outcome labels for 22. They lacked the receipt-dated complete specifications and original decimal anchor receipts needed for Phase D issuance. The December panel contained twelve cutoffs and zero scheduled openings. **Zero historical contract decisions qualified for accuracy scoring.** Reproduce with `pnpm exec tsx --tsconfig jsconfig.json src/features/Forecasting/features/RoundForecast/__tests__/OpeningDecision/helpers/replayOpeningRounds.mjs test-artifacts/v2-phase6b-dec01-0600/foundation test-artifacts/v2-phase5b-historical/oct10`. [Archive replay](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningDecision/helpers/replayOpeningRounds.mjs)

**Browser checks.** Real Chrome at 1440 × 900 and 390 × 844 rendered a stored UP with its original BRTI outlook, $49,000 target, $50,004.56 projected closing average and original issuance and reference times after reload. The test used a fixture written through the real domain and SQLite repository, the actual Next.js API and isolated storage. A separate mocked round transition exercised selecting a future contract while the current round kept receiving heartbeats, followed by the new round's DOWN. Neither viewport reported a JavaScript error or horizontal overflow. An actual empty-stream browser POST and subsequent GET agreed on the missed-opening record for an unobserved round. Browser checks ran with external market traffic blocked.

**Compatibility.** Independent executions of the pre-D and Phase D source matched all six incumbent outputs byte-for-byte (651,769 bytes). Coverage comprised twelve chart issues with 71 of 120 horizons issued, five capture summaries, 81 settlement rows with 33 available, both paper-account lifecycles and six advisor decisions including fills and a no-fill.

**Repository checks.** The five changed feature suites passed all 37 targeted tests. The full run passed all 471 tests in 60 suites with the recorded structure panel enabled. Repository-wide Prettier and the production build passed. TypeScript 6.0.3 checked the seventeen modified runtime modules with zero diagnostics. Node syntax checks passed for all 21 changed JavaScript files. Scoped Deno lint reproduced eleven existing `require-await` findings in collector test mocks and three in the research repository. [Phase D checkpoint](STATE.md#round-forecasting-phase-d-checkpoint)

## Round forecasting Phase C verification

**Development replay protocol.** Use every scheduled cutoff on the previously examined October 10 and December 1 original BRTI panels. Freeze each issue from its price prefix, then evaluate the six standard durations. Report the number of finite primary points and pair each with unchanged price and the three-minute log-momentum extrapolation on the same recorded anchor. Score mean absolute error in USD per BTC. Use the existing exact-second endpoint at its registered ten-minute revision delay. For the additional ten-minute horizon, read the matching second from the snapshot at that delay or withhold if the vintage is outside the panel. Overlapping opportunities share market history. These panels serve development verification. [Price replay](../../scripts/research/evaluate-price-paths.mjs)

For the technical event comparison, take every fourth minute from the October 10 panel start, evaluate a three-minute forecast, and compare the primary route with a flat path on the same boundary. Evaluate contact and closing breaks using contiguous later observations from the registered label vintage. Count unresolved and censored cases separately. A scenario's existence or its frequency in an unweighted scenario set supplies no calibrated probability.

**Price results.** Errors below are mean absolute USD per BTC on identical eligible forecasts. An opportunity is one cutoff at one horizon. The October panel had 360 cutoffs and the December panel had twelve. Unchanged price had the smallest overall error on both recordings and at every individual October horizon. December supplied just seven paired labels, all at three minutes or less.

| BRTI panel | Opportunities | Finite primary points | Paired endpoints | Path error | Unchanged error | Momentum error |
| ---------- | ------------: | --------------------: | ---------------: | ---------: | --------------: | -------------: |
| October 10 |         2,160 |                   924 |              913 |     $32.11 |          $19.63 |         $34.82 |
| December 1 |            72 |                    54 |                7 |     $34.48 |          $28.04 |         $34.51 |

October had 1,236 unresolved directional points and eleven issued ten-minute forecasts without a matching exact endpoint. December had eighteen unresolved directional points and 47 issued forecasts without a matching endpoint. The replay prints per-horizon counts, errors, exclusions, the panel ID and a hash of every issue. Issue hashes were `07c92e133359130828302d2022a9c048edc778f857985508cba6ae459fcab56c` and `9e7bf606beeb04801f134270efbfff0c30b2c852ddd5059681c4cc1248ddc8dc`, respectively. Rerun with `pnpm research:evaluate-paths test-artifacts/v2-phase5b-historical/oct10 test-artifacts/v2-phase6b-dec01-0600/foundation`.

**Observed technical events.** All ninety eligible October cutoffs produced a family of scenarios. Twenty-nine selected a primary path and 61 withheld direction. The 29 issues yielded 58 boundary calls across 35 distinct boundary IDs. Two calls lacked a later label vintage. On the 56 scored touch/no-touch calls, the primary was correct on 38 and the flat baseline on 39. The primary identified 29 of 39 realized touches, the baseline 22. Many forecasts started inside the band. Among the 34 pairs starting outside it, the primary identified seven of seventeen touches and the baseline zero. Two scored windows contained no eligible close for the selected boundary. On the 54 scored break/no-break calls, the primary was correct on 31 and the baseline on 39. It detected five of fifteen actual breaks and the flat baseline detected zero. Two windows had ambiguous intrabar recovery order. The timing estimates for recovery, sustained breaks and retests remain conditional scenario descriptions. [Reproducible boundary replay](../../src/features/Forecasting/features/TechnicalForecast/__tests__/PricePathEvents/helpers/replayBoundaryEvents.mjs)

**Same endpoint, different result.** A mirrored fixture starts the UP path at 101 against a target of 100, drops to 98, and ends at 99. One route recovers through 100 at about 8⅓ seconds after issue, then falls back below target. The other stays below through close. The first adverse episode on the recovered route lasts about 6⅔ seconds. The downstream adapter preserves the original index seconds and gives the two routes different closing averages and opposite conditional results. Reflecting the fixture around the target exercises DOWN under the same rules. Additional cases cover a fully observed closing window, partial windows, conflicting receipts, a missing elapsed second, late specifications, exact half-cent cases, and evidence insufficient to assign a probability. [Settlement regression](../../src/features/Forecasting/features/LiveEstimates/__tests__/PricePathSettlement/ProjectPricePathSettlement.test.js)

**Compatibility.** Separate executions of the complete pre-C source and the Phase C source produced identical bytes on all six outputs (651,769 bytes). They covered twelve recorded chart issues, 71 of 120 issued horizon forecasts, 81 incumbent settlement rows across five native captures (33 available), two simulated trading inputs and paper lifecycles, and six advisor decisions. The chart and incumbent settlement SHA-256 values match the Phase B values below.

**Browser and data checks.** Real Chrome exercised the live hook in an isolated copy with mocked market HTTP and WebSocket feeds. The 1440 × 900 BRTI and 390 × 844 Coinbase views each produced thirteen scenarios and two boundaries, including the ten-minute horizon and the exact 524-second and 464-second durations across reload. BRTI projected all sixty future closing slots on each route. Coinbase withheld the subminute forecast and reported the unverified spot/index basis for settlement. Both displayed the ten existing chart horizon controls without horizontal overflow, JavaScript errors or storage warnings. The first cold desktop attempt timed out during warmup. The compiled rerun passed both viewports. ECharts logged its existing remount disposal messages. These checks used isolated storage and mocked feeds.

**Native closing averages.** The five original native recordings supplied 81 decision observations across four contracts. The path adapter returned 54 complete projections, three partial projections with an undocumented halfway rule, and 24 unavailable projections (21 missing anchors and three incomplete elapsed windows). It produced 680 scenario rows and 36 primary closing averages. Sixteen primary forecasts had both the incumbent estimate and a verified official result. All sixteen concerned the same contract, `KXBTC15M-26DEC010115-15`. Their mean absolute closing-average error was $57.66 per BTC for the primary path and $80.60 for the incumbent. This single realized settlement cannot establish an advantage across rounds, breakout or recovery probabilities, or trading profitability. To reproduce, add `--paths` to the [five-capture replay command](#reproducing-the-measurements). [Native replay](../../scripts/research/validate-chart-settlement.mjs)

**Repository checks.** All 49 tests in the seven changed feature suites passed. The full regression passed 447 tests across 56 suites with the recorded structure panel enabled. Repository-wide Prettier and the production build passed. TypeScript 6.0.3 checked all eighteen modified runtime modules with zero diagnostics. Twenty-five JavaScript files passed Node syntax checking. Scoped Deno lint reported eleven existing `require-await` findings in persistent collector test mocks, also present in the pre-C source. Repeating the two-panel price replay produced byte-identical reports. Tests and browser checks used isolated research and rate-limit storage. [Phase C checkpoint and files](STATE.md#round-forecasting-phase-c-checkpoint)

## Round forecasting Phase B verification

**Receipt-time and restart checks.** Mirrored synthetic paths exercised support and resistance through three distinct tests, contracting reactions, a closing break, role reversal on retest and a reclaim. Tests compare stepwise and batched observations, evict the original pivot, restore from JSON, and apply a later correction. Pattern fixtures exercise competing formations, revisions of surviving geometry, failed confirmation, objective completion and ambiguous intrabar order. Separate tests cover limited live history overlapping a full historical page, late and conflicting receipts, retention of earlier evidence, and failure of optional collector I/O. [Zone tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Zones/TrackPersistentZones.test.js) · [Pattern tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Patterns/TrackChartPatterns.test.js) · [History tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/StructureHistory) · [Collector tests](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector/RunPersistentCollector.test.js)

**Recorded structure.** The twelve-cutoff December 1 BRTI panel had dataset ID `89f1a33a84e8f24c7700b3e4743e0b5f74cd641a9e98c70e0c6ce4417d35c585`. The replay verifies the manifest and recording hashes, reads each cutoff in receipt order, and compares the complete structural output against a freshly restored observer. All twelve same-cutoff restores and all eleven subsequent-cutoff comparisons matched. The panel yielded 84 observed ranges, 1,112 zone observations and 429 formation observations across timeframes and cutoffs. These counts include repeated observations of the same entities. To rerun, set `CHART_STRUCTURE_REPLAY_PANEL` to the verified panel directory and run the recorded structure Jest suite. [Replay helper](../../src/features/Forecasting/features/TechnicalForecast/__tests__/StructureHistory/helpers/replayRecordedStructure.mjs)

**Forecast and trading compatibility.** Independent executions of the pre-B working tree and Phase B produced identical serialized output on the following inputs.

| Comparison                                | Observations                                                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full chart issues from the recorded panel | 12 cutoffs × 10 horizons. 71 of 120 supplied a forecast. Output SHA-256 `3a9273142d31886b6b2e4361d05e3d321ea2793804a084a708cfcbe061d71fbd`.                                                       |
| Settlement from five native BRTI captures | 81 decisions, including 33 available and 48 withheld. Output SHA-256 `0b9367c938d0a1862ace224b335d7e9f6f76c5beb4327ea211ec00d6f97c8a08`.                                                          |
| Paper and advisor fixtures                | Both sides of the contract, two paper buy intents through fill and settlement, six advisor decisions covering buys, holds and sells, three advisor fills and one no-fill at the quoted economics. |

An offline CLI replay also issued three chronological price records. Adding `--structure` supplied the eight structural timeframes at each cutoff. Removing the additional field reproduced each ordinary price issue. These comparisons verify compatibility and causality. Forecast accuracy, calibrated breakout or recovery odds, and early-exit returns require separate outcome studies.

**Browser and data coverage.** Real Chrome at 1440 × 900 with synthetic BRTI and at 390 × 844 with synthetic Coinbase rendered the chart, displayed its forecasts and restored compressed IndexedDB checkpoints on reload. The market HTTP and WebSocket routes were intercepted. A mobile-sized viewport exercised the responsive layout. These checks used temporary storage and left live entitlement, real delivery latency and sustained BRTI coverage unmeasured. Four completed BRTI hours on startup fall short of the seven contiguous hourly bars needed for an hourly regime. [Browser store](../../src/features/Forecasting/features/TechnicalForecast/utils/browserStructureStore.utils.js) · [Source warmup checks](../../src/features/MarketData/features/MarketFeeds/__tests__/StructureHistory/LoadStructureHistory.test.js)

The desktop run retained 27 zone identities with their original issuance times through reload and the next minute. The mobile run retained all eight. Both displayed ten horizons without horizontal overflow, JavaScript errors or storage warnings. The development log recorded ECharts disposal messages during remount.

**Repository checks.** The owning Jest run passed 246 tests across 29 suites. The full run passed all 422 tests across 53 suites with the recorded panel enabled. Repository-wide Prettier and the production build passed, including the new history endpoint. Node syntax checks passed for all 37 changed JavaScript files. TypeScript 6.0.3 checked all 29 changed runtime modules with zero diagnostics. Scoped Deno lint found only the eleven pre-existing `require-await` findings on asynchronous mocks in the persistent collector suite. The package has no dedicated lint or typecheck script. The pnpm checks used the installed dependencies with `--config.verify-deps-before-run=false`, isolated research and rate-limit databases, and a temporary monitor directory.

## Round forecasting Phase A verification

**Scope, December 1, 2026.** This documentation checkpoint tested the current chart-only implementation. Round-opening accuracy, boundary reliability, conditional recovery and early-exit value have no measured result from this phase.

**Causal runtime reproduction.** A synthetic fixture used the same contract, $50,000 target, BRTI series and untrained tracker over 61 consecutive cutoffs. The fixed 15-second price forecast moved from bullish at 23:58:30 UTC ($50,000.00) to uncertain at 23:58:35 ($49,999.60) and bearish at 23:58:50 ($49,998.40). The contract adapter independently switched from an available 120-second covering forecast at 23:58:59 to an uncertain 60-second one at 23:59:00, then to an available bearish 30-second forecast at 23:59:30. The first issue remained byte-identical. Repeating the synthetic run reproduced the transitions. It demonstrates two causes of display changes on one constructed price sequence. It supplies no estimate of how often this occurs in markets.

To reproduce, use the November 6 market from the [existing test fixture](../../src/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures.js) with quantity and halfway-rounding evidence set to null. Its close is November 7 at 00:00 UTC. Set the first cutoff 90 seconds before close. Provide 600 consecutive one-second prices ending at that cutoff, increasing by $0.02 per second to $50,000. Next supply 60 one-second prices decreasing by $0.08 each. Observe the cutoffs through `createLiveChartSession`, with the cumulative benchmark samples, latest 91 original decimal rows and the corresponding actual receipt times. Project the same contract through `projectLiveChartContract` at each cutoff. Compare the fixed 15-second output, covering horizon and settlement status. [Live entry points](../../src/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils.js)

**Chart capability check.** An in-memory Node smoke test used the installed ECharts SVG renderer with synthetic data, a labeled point, marked area and line, dashed projected series and custom geometry in time/price coordinates. At 760 × 320 and 360 × 300, a time/price point round-tripped through pixel coordinates after resize and a shifted window. A stable-ID option update kept one projected series. The rendered SVG contained the label, dashed line and custom stroke. Browser gestures, accessible overlay selection and application annotation placement belong to Phase G.

**Regression checks.** Eight focused Jest suites covering cutoff causality, zones, patterns, live issues, settlement, display, archive writes and simulated inputs passed all 48 tests. The full Jest suite passed all 382 tests in 48 suites on Node 24.20.0. Both runs used isolated research, rate-limit and forecast-monitor paths. pnpm's default prerequisite check tried to reinstall the existing modules and stopped before running Jest. Both checks then used the installed dependencies with `pnpm --config.verify-deps-before-run=false test`; the focused run added `--runTestsByPath`. No dependencies were installed. [Forecast workflows](../../src/features/Forecasting/features) · [Chart archive](../../src/features/ForecastResearch/features/ResearchData/__tests__/ChartEvidence) · [Simulated inputs](../../src/features/SimulatedTrading/features/TradingAdvisor/__tests__/ChartDecisions)

**Documentation checks.** Verified all 19 sections of the saved specification against the attachment, allowing formatting whitespace. All 459 local link occurrences in the seven Phase A documents resolved, including heading fragments. Repository Prettier and the tracked documentation diff whitespace check passed. A comparison against the starting files confirmed the earlier engineering records were preserved. The package defines no standalone lint or typecheck script. Production build and desktop/mobile browser regression were skipped for this documentation-only change. No live feeds, paid experiments or working research database writes were needed.

### Round forecasting evaluation design

| Cohort                        | Outcomes and comparisons to report                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening calls                 | One opportunity per eligible scheduled contract, including absent observer, missing reference, insufficient history and PASS. Distinguish on-time from delayed issuance and disclosure, retaining the actual lead time. On the same rounds and frozen cutoffs, score official settlement accuracy by thesis and side, prediction coverage, PASS frequency, direction, price and settlement displacement error and interval coverage. Report calibration (Brier/log loss and reliability by probability band) only for eligible probability forecasts. Compare with frozen no-change and trailing-momentum price forecasts and current-side and zero-drift settlement baselines wherever each applies. |
| Levels and formations         | Resolve distinct source, timeframe and entity IDs once per defined event. Group adjacent contacts into episodes. Keep censored, disputed and unknown-order outcomes explicit. Measure bounce/rejection, sustained break, false break, objective completion/failure and time to level by strength and timeframe. Use prospective detection time as the earliest eligibility point. The existing formation follow-up deduplicates IDs for selected developing calls and its range-break metric uses a trailing three-minute range. Extend both to the tracked entities. [Replay metrics](../../scripts/research/chartMovementMetrics.mjs)                                                               |
| Adverse movement and recovery | For original UP and DOWN, distinguish target crossing, sustained adverse movement, same-side boundary break, reclaim, return to range and eventual settlement. Measure conditional recovery, failed-recovery and crossing classification, probability reliability, timing error and official settlement accuracy after the adverse event. Require sufficient observed path coverage to label event order. Use the verified closing average for settlement.                                                                                                                                                                                                                                            |
| Exit advice                   | Pair each recommendation with its actionable quote, size, quote age, depth, fee schedule, slippage and remaining time. Compare realizable net proceeds with the same quantity held to verified settlement and with a frozen simpler exit policy on identical opportunities. Report correct and premature exits, avoided losses, foregone profit, timing and net value. Report technical assessment coverage separately when executable prices or costs are missing. Ordinary HOLDs, PASS and unavailable opportunities belong in the report.                                                                                                                                                          |
| Engineering and replay        | Use deterministic mirrored UP/DOWN fixtures and chronological receipt-prefix replay of real archived data. Cover late inputs, model swaps, source switches, two writers, retries/restarts, missed open, contract rollover, ambiguous intrabar events, exits and settlement. Verify independence under strike, quotes or pressure mutations. Test chart coordinates at original availability, live updates and viewport changes. Measure live update and render latency under normal and reconnect loads.                                                                                                                                                                                              |

Group by contract, occurrence and trading date as appropriate. Use chronological development, calibration, validation and untouched test periods with walk-forward splits. Purge overlapping outcome windows at each boundary, account for repeated observations on the same move and track model/data vintages. Freeze models, policies, baselines and economic assumptions before the final test. Fit on historical paths only when compatible point-in-time data exists. If an event family lacks independent occurrences or executable quotes, publish coverage and leave its probability or economic conclusion unestimated. Earlier chart-only studies supply baselines and limitations for this design. [Historical price and settlement results](#subphase-e-historical-verification)

## Current validation boundary

The current pipeline has one price forecast and one Kalshi settlement projector. Functional tests cover source independence, per-horizon model eligibility and fallback, settlement abstention, and preserving the exact issue that was observed. The chart projector estimates a closing path under an assumption. Its UP/DOWN probabilities have no established empirical calibration. An official finalization supplies the outcome label. Retained account balances, historical scores and old registered trials supply no accuracy estimate for this replacement. [Price and model tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__) · [Settlement tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/ChartSettlement) · [Chart archive tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/ChartEvidence)

For prospective measurement, export original chart issues and official outcomes. Keep explicit abstentions in the denominator, separate modeled forecasts from deterministic local comparisons and stratify by forecast horizon, source, and artifact or heuristic. Compare issue-time predictions against independent later observations. [Collector and export commands](../../README.md#collecting-evidence-and-paper-trading)

## Subphase E historical verification

**Decision on December 1, 2026.** The chart heuristic beat trailing momentum on price error, but a no-change forecast beat the chart at all ten horizons. Only one contract supplied both eligible chart odds and a verified settlement outcome. These recordings do not establish calibrated probabilities, trading profitability or an advantage on future data.

### Price direction and displacement

Eight earlier BRTI panels supplied 28,200 scheduled examples and zero qualifying trained cells in Subphase C. The evaluation therefore replayed the chart heuristic. The primary recording covers October 10, 03:00–08:59 UTC, with one cutoff per minute and ten horizons from 15 seconds to 15 minutes. Each prediction used the observations available by its cutoff. Scoring then joined the original terminal index observation and both baseline forecasts on the same snapshot, anchor and horizon. October 10 had already appeared in earlier research. It tests chronological behavior on a later recording, with no claim to be an untouched prospective sample. [Training record](#technical-only-refactor--subphase-c) · [Movement replay](../../scripts/research/evaluate-chart-movement.mjs)

| October 10, same 1,948 issued and labeled opportunities | Chart heuristic | No change | Trailing three-minute momentum |
| ------------------------------------------------------- | --------------: | --------: | -----------------------------: |
| Mean absolute price error per BTC                       |          $20.39 |    $19.74 |                         $30.90 |
| Correct terminal sign, counting up, down and flat       |       658/1,948 |   2/1,948 |                    1,019/1,948 |
| Correct terminal sign when the chart called up or down  |       656/1,335 |   0/1,335 |                      682/1,335 |

The chart issued 1,948 of 3,600 opportunities (54.1%) and abstained as uncertain on 1,652. Of its issued calls, 653 were up, 682 down and 613 flat. Only two realized endpoints were flat. The heuristic price range included 1,555 of the 1,948 endpoints (79.8%). It supplied no calibrated price-direction probabilities. A second grid with nonoverlapping forecast windows **within each horizon** yielded 721 paired rows and price errors of $9.62, $9.42 and $13.06, respectively. Horizons still share market history and shorter horizons contribute more rows on that grid.

On the December 1 secondary recording, 19 of 120 scheduled windows had a mature endpoint and nine paired with an issued forecast and both baselines. Price errors were $31.87 for the chart, $30.90 for no change and $43.59 for momentum. None of the five nonflat chart calls was directionally correct. Both dates had insufficient native Coinbase inputs for a spot price forecast.

### Reversals, breakouts and timing

- On October 10 the chart predicted 420 moves opposite the preceding three-minute move. It called the terminal sign correctly on 197 (46.9%) and captured 197 of 1,818 observed reversals by that definition (10.8%).
- Across 3,240 windows with an intact comparison path, the index broke its prior three-minute range 2,277 times. The projected endpoint called 397 breaks and correctly anticipated the side of the first break 282 times (71.0% precision, 12.4% recall). Successful calls led the observed range break by a median of 22 seconds, from 1 to 597 seconds. These crosses concern a recent price range. The Kalshi strike is evaluated separately below.
- Of 36 distinct developing reversal formations with an aligned price forecast, five confirmed in the predicted direction within an issued horizon, 12 invalidated, two expired and 17 reached a closing state outside an issued horizon. Median lead on the five confirmations was one minute, at one-minute observation resolution. None of seven developing continuation formations confirmed within an issued horizon. Neighboring cutoffs and different horizons can observe the same market move. [Formation and price scoring](../../scripts/research/chartMovementMetrics.mjs)

### Settlement and historical probabilities

The settlement replay uses native Kalshi market and BRTI recordings, the live price tracker and the production projector. The minute schedule takes the first whole-second opportunity with an observed active contract in each UTC minute. A separate schedule samples benchmark arrivals. Original historical probabilities are eligible only at the archived decision time and on the verified contract. The archived prediction omits its own price anchor. Matching contract, target, close and decision time does not prove identical model inputs. The price-only comparator estimates zero drift with volatility from consecutive prior index returns, incorporates known closing seconds and models the covariance of the remaining seconds. The current-side comparator is a hard direction call. [Replay](../../scripts/research/validate-chart-settlement.mjs) · [Settlement scores](../../scripts/research/chartSettlementScores.mjs)

Five distinct complete native captures were available. Only one pre-close contract in that set had a verified final outcome in the same recording. It settled DOWN at $60,293.73 against a $60,367.82 target. Subphase D had already used this contract for display verification. Older database snapshots lacked the stored contract specification required to replay the current settlement rules. The comparison reads the saved historical probability without executing the retired model. All five archived zero-drift variants were marked unreplayable by their original study. The zero-drift figures below use a separate price-only benchmark that carries the latest verified index price to the decision cutoff and estimates volatility from 60–900 preceding one-second returns.

| Schedule                   | Chart odds issued / opportunities | Issued with official label | Correct side, chart / current side / zero drift | Brier score, chart / zero drift |
| -------------------------- | --------------------------------: | -------------------------: | ----------------------------------------------- | ------------------------------- |
| First observed minute tick |                              3/22 |                          2 | 0/2 · 1/2 · 1/2                                 | 0.4055 · 0.2656                 |
| Exact archived checkpoints |                               1/5 |                          1 | 1/1 · 1/1 · 1/1                                 | 0.1524 · 0.1333                 |
| Benchmark arrivals         |                             29/54 |                         24 | 7/24 · 12/24 · 12/24                            | 0.3129 · 0.2180                 |

Lower Brier scores indicate smaller squared probability errors. Fourteen of the 22 minute observations belonged to the settled contract. On twelve of those fourteen observations, the chart withheld odds because its price anchor was stale. At the six-minute archived checkpoint, UP was 39.04% from the chart, 36.51% from zero drift and 34.90% in the historical forecast. All three favored the eventual DOWN outcome. The historical forecast's Brier score was 0.1218 there. At the other four archived checkpoints the chart anchor was stale.

At benchmark arrivals the chart favored the side currently behind on five labeled calls, and all five lost. Four had no subsequent crossing and one had already crossed between its anchor and the forecast cutoff. Four additional calls on an unlabeled contract lacked a complete future price path. There was no successful call with measurable lead before a winning strike crossing. The schedules overlap, and every scored probability concerns the same outcome. Reliability by probability band, interval coverage across contracts and winning-reversal lead time need more independent contracts.

### Reproducing the measurements

The [README](../../README.md#forecast-and-data-commands) lists both offline commands. Pass a new output directory for each run. For price, use the local frozen `test-artifacts/v2-phase5b-historical/oct10` panel (ID `9723782996ded60b915fc67633e202c8edc58faa2b331721bcc3b24c45b92d7e`) and, separately, `test-artifacts/v2-phase6b-dec01-0600/foundation` (ID `89f1a33a84e8f24c7700b3e4743e0b5f74cd641a9e98c70e0c6ce4417d35c585`). The decision-file SHA-256 values were `41426834c7e18c0d38422432c336a694735708a316367c7a16195fcf5dcb4be8` and `f5404ce799433f7d1eee42eae3c38f933e976d7d4c29046d749de3ca262606ad`. Independently reading those rows reproduced the reported signs and price errors.

For settlement, run the command below from the checkout in PowerShell. Native manifests and directory markers must accompany the five JSONL files. The verified archive panel supplies the five historical probabilities. The output directory must be new.

```powershell
$recordings = @(
  'phase4-live/capture/e9df5d86-72d4-4e2e-a7d9-174c91031526',
  'phase4-live-verified/capture/ec112df7-dacd-4acf-a2de-0e5f891ddc16',
  'phase4-live-batched/capture/b5a5b0b6-2213-49b6-8304-56703594729f',
  'v2-phase4b-20261201T015615Z/kalshi-market/3ec53bcc-b6ee-468a-8ff7-adf218aecf27',
  'v2-phase6b-dec01-0600/capture/7de7250e-c828-49df-b8c5-14ce8b74d7f3'
)
$captureArgs = foreach ($file in $recordings) { '--capture'; "test-artifacts/$file.jsonl" }
pnpm research:evaluate-settlement @captureArgs --archive-panel test-artifacts/v2-phase6b-dec01-0600/foundation --output test-artifacts/chart-settlement-review
```

The settlement decision file contains 81 distinct contract/cutoff rows, including abstentions. Independent aggregation reproduced the paired scores. Its SHA-256 was `0b9367c938d0a1862ace224b335d7e9f6f76c5beb4327ea211ec00d6f97c8a08`. All three reports recorded working-source digest `da17ad8bca9e3ccb2c1afb2628f617b0eff5d591f54d48756e9da58f4875e775` on Node 24.20.0. The study opened the working database only for an immutable read of its archive inventory. Replays used local recordings and verification used separate storage.

### Runtime and interface verification

The signal tests replay identical candle histories twice and withhold one measured feature on the second pass. Bearish RSI divergence reduced a one-minute bullish price move from about $302 to $60. Exhaustion withheld a three-minute bullish forecast that would otherwise issue. A support rejection produced a one-minute bullish move of about $47 that was otherwise withheld. Other workflows cover developing and failed breakouts, contradictory timeframes, pressure and contract mutations, missing data, model selection, and agreement between the dashboard, collector and paper trader. [Chart tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast) · [Settlement and display](../../src/features/Forecasting/features/LiveEstimates/__tests__/ChartLedDisplay) · [Simulated inputs](../../src/features/SimulatedTrading/features/TradingAdvisor/__tests__/ChartDecisions)

Production-browser replays on 1440 × 900 and 390 × 844 displayed the chart heuristic's 53.9% UP estimate from the same recorded BRTI issue. A desktop fixture with a compatible test model displayed 15.9% UP. A mobile fixture with only Coinbase candles displayed the reason for withholding settlement odds. The checks also exercised contract switching and the research and model-rules dialogs. They used recorded or synthetic data behind the normal application interface.

On one local machine, 12 in-process repetitions after two warmups measured the live price tracker, contract projection and simulated-trading input validation together on 3,598 recorded BRTI samples. Median elapsed time was 16.2 ms for a fresh session, 15.0 ms on the next issue and 14.3 ms when the input became stale. Maximum times were 22.7, 19.8 and 26.0 ms respectively. The measurement excludes network, database and order-processing time.

The focused Jest run passed 105 tests in 19 suites across forecast, model, settlement, UI, storage, collector, simulated trading and replay paths. The full regression passed 382 tests in 48 suites. Repository Prettier and the Next production build passed. The package defines no standalone lint or typecheck scripts. Scoped Deno lint passed on 23 runtime files and three new tests. Node syntax checks and TypeScript 6.0.3 JavaScript diagnostics passed on the 23 runtime files, including the active chart, settlement, trading input and both replay paths. pnpm reported the existing installed workspace layout warning.

## December 1 chart-only cutover

The full Jest run passed 373 tests in 45 suites. The collector tests verified that the stored issue and the simulated trading callback return the same probability at the same cutoff. Separate trading workflows exercised UP and DOWN decisions, missing or stale odds, cancellation of earlier unfilled intents and settlement of existing positions against the official result. The storage tests used isolated databases. [Collector tests](../../src/features/ForecastResearch/features/EvidenceCollection/__tests__/PersistentCollector/RunPersistentCollector.test.js) · [Trading tests](../../src/features/SimulatedTrading/features/TradingAdvisor/__tests__/ChartDecisions/UseChartSettlement.test.js)

Production browser checks at 1440 × 900 and 390 × 844 matched the projector on the same recorded BRTI inputs. The chart heuristic displayed 53.9% UP. A separate test artifact displayed 15.9% UP and identified the trained model. Coinbase-only inputs displayed an unavailable settlement estimate. The browser requested only the Coinbase ticker and heartbeat socket channels. Formatting and the production build passed. HTTP checks returned 404 for the retired training, model and ingest routes, 405 for writes to the old monitor, and 200 for authenticated chart and historical exports.

## Historical validation records

The dated sections below retain the exact commands, model identities, calendars, evidence counts and conclusions of their original checkouts. Historical command blocks identify how previous reports were produced. The [current command list](../../README.md#forecast-and-data-commands) replaces the retired training, settlement comparison and rollout tools.

## Technical-only refactor · Subphase D

**Recorded browser replay.** Chrome ran the production dashboard against archived Kalshi market metadata and an actual hour of BRTI observations received on December 1, 2026. At 06:08:20.117 UTC the last observed price was $60,337.82 and the contract target was $60,367.82. The nine-minute chart path projected a $60,379.17 final average and produced 53.9% UP and 46.1% DOWN. Both viewport sizes displayed the values calculated independently by the projector. This is a functional example from one contract. It supplies no estimate of future accuracy.

**Controlled cases.** A test-only chart artifact delivered through the browser model response switched the same case to trained-price mode, $60,327.47 expected average and 84.1% DOWN. No model trained on the historical panels qualified for live use in Subphase C. A Coinbase-only browser fixture retained the independent outlook and withheld Kalshi odds. The numerical and UI suites also exercise pressure independence, target changes, lagged receipts, abstention, official precision, a missing elapsed second, exact ties and distinct local and official outcomes. [Numerical tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/ChartSettlement/ProjectChartSettlement.test.js) · [Wire and receipt tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/LiveChartForecast) · [Display tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/ChartLedDisplay)

**Runtime sample.** On a local i9-14900HX with Node 24.20.0, 41 recorded pre-expiry REST batches each contained 3,598–3,599 BRTI seconds. Observer median/p95 was 20.93/27.44 ms for new batches and 19.99/25.15 ms for the following one-second clock ticks. The projector took 0.58/0.78 ms median/p95. These measurements exclude network, browser rendering and research work.

**Engineering checks.** The isolated full Jest run passed all 703 tests in 99 suites. Owning tests covered chart evidence, settlement, causal model loading, contract selection, retained journal behavior and trading isolation. Tests for retired screens were replaced by chart-display tests and tests of the retained storage and research workflows. A collector recovery test now waits for the existing bounded Windows file-replacement retries. It passed ten repetitions and a run that forced all five transient rename failures. Production collector behavior was preserved.

Repository Prettier and the production build passed. Chrome verified the 1440 × 900 desktop and 390 × 844 mobile views, including changing contracts, choosing horizons and opening methodology and research data. Both widths fit without horizontal page scrolling. No removed forecast controls appeared. Browser exchange traffic was intercepted, research and rate-limit databases were isolated, and the test used no paid experiments. The registered Phase 8A and 8B fingerprints matched the previous checkpoint. pnpm reported its existing installed-dependency layout warning.

## Technical-only refactor · Subphase C

The training command verified the eight original market-foundation panels for September 15–19 and October 3–5, 2026, covering 2,820 distinct minute decisions. Each source was fitted separately over ten horizons. The October 10 panel and registered prospective studies were outside this training run. Each input manifest and snapshot digest was verified. BRTI additionally required a matching exact-second endpoint at the frozen label vintage. Native spot required a verified minute close at its own revision cutoff. [Dataset reader](../../scripts/research/chartTrainingPanel.mjs)

| Source                  | Scheduled horizon rows | Eligible chart features | Chart features with a mature return | Distinct chart setups including horizon | Trained setups |
| ----------------------- | ---------------------: | ----------------------: | ----------------------------------: | --------------------------------------: | -------------: |
| BRTI                    |                 28,200 |                   9,130 |                               8,938 |                                     900 |              0 |
| Coinbase native minutes |                 28,200 |                       0 |                                   0 |                                       0 |              0 |

All 900 BRTI setups had insufficient calibration and validation support under the per-setup sample and date floors. Of these, 806 also had insufficient development support. For example, the three-minute horizon contained 291 separated development rows, 72 calibration rows and 84 validation rows across 110 distinct setups. Observations assigned to different setups can overlap in time. The pooled validation sample at that horizon had ten nonoverlapping decisions. The fit produced no original-recording artifact and no calibrated directional probabilities. The BRTI dataset identity is `382481fc866d51d79e31c917b408f2a3021fb71f7f6a7554f3c336c7bbdc5ca1`. The spot identity is `1ba2d0c48941b1b8de7876e07ad3ff804a23b08b5212cfe9b41ddc0e433c337f`.

To reproduce the BRTI fit in PowerShell, use a new output directory. Use `coinbase-btc-usd` and another new directory to review native spot coverage. The destination appears after the examples, report and any qualifying model are fully written. An interrupted process can leave its own temporary sibling directory, and the final path is available for retry. Each report identifies the dataset, split boundaries, support, exclusions, held-out comparisons and reasons for every admitted or rejected setup.

```powershell
$panels = 'sep15','sep16','sep17','sep18','sep19','oct03','oct04','oct05' |
  ForEach-Object { Join-Path 'test-artifacts/v2-phase5b-historical' $_ }
pnpm research:train-chart @panels --source cf-brti --output test-artifacts/chart-brti-fit
```

The synthetic workflow fitted chart setups, verified the saved model hash and issued a trained forecast through the same command used for live price inputs. One held-out fixture at 60 seconds issued 0.125 down, 0.125 unchanged and 0.75 up. A separate fixture supported displacement and range while the probability gate withheld the distribution. Tests also cover rejected legacy and modified artifacts, mixed or late observations, separated time windows, pressure and target independence, unsupported horizons, and heuristic fallback. These are engineering checks on synthetic prices. [Train and issue tests](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ChartModel/TrainAndIssueChartForecast.test.js) · [Panel and label validation](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ChartPanel/TrainChartPanel.test.js)

## Technical-only refactor · Subphase B

At the second test of a 100 peak, the synthetic three-minute forecast issued a developing double top with a projected price of 98.52. The mirrored second trough at 100 issued a developing double bottom at 101.50. Each call preceded the neckline break. Successive receipts confirmed the same formations, then recorded their failure. A separate adverse close invalidated the developing top. An ascending triangle issued a bullish projection ahead of its breakout, while continued compression could issue a neutral point with a two-sided range. A higher-timeframe conflict or strengthening opposing momentum could withhold the point entirely. [Pattern and projection tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ForecastChartPatterns.test.js)

Holding all 33 candles' OHLC values fixed and changing only ordinary volume in the final five moved the same 60-second triple-top displacement from −1.235 to −2.280. Public-entry tests compare complete serialized issues under changed pressure, contract and model inputs. They also compare each issue to an independent replay of its receipt prefix, including a late correction, and verify source switches, same-cutoff retries and insufficient subminute resolution. The command tests cover both public candle warmup and a price feed outage. [Receipt and independence tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/ObserveChartCutoffs.test.js) · [REST input tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/PriceInputs/PrepareChartPriceHistory.test.js) · [Command tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__/ChartForecast/RunChartForecast.test.js)

The read-only September 15, 2026 BRTI replay processed 60 one-minute cutoffs, 01:00–01:59 UTC, from `test-artifacts/v2-phase1-covered`. The input snapshot file had SHA-256 `8bd20ed03188ad895a025e3aeaaf42b3a9e85b0f852f4d4f6efa5f315a817ce7`. Every cutoff had a genuine index anchor two seconds old. Across 600 horizon rows, 117 issued bullish, 109 bearish, 83 neutral and 291 uncertain. All 600 had finite ordered positive ranges and null directional probabilities. The one-hour lookback supplied three complete 15-minute bars and zero complete hourly bars. The replay read the manifest and market observations only. Measuring direction accuracy, displacement error and calibration requires subsequent outcome scoring.

On Node 24.20.0 on Windows, a local timing run measured one complete ten-horizon observation, including REST input preparation and analysis. With a rolling hour of 3,600 synthetic genuine-resolution index seconds and a new batch every two seconds, the initial observation took 39.3 ms. The next 60 had a median of 14.6 ms and a 95th percentile of 18.5 ms. With 180 native spot candles advancing one minute at a time, initial, median and 95th-percentile times were 14.4, 3.4 and 4.7 ms. Network, runtime startup and JSON serialization were outside these measurements. [Implementation and source limits](ARCHITECTURE.md#technical-only-refactor--subphase-b)

## Phase 6B paired settlement comparison

The December 1 engineering study selected all five checkpoints of the KXBTC15M contract closing at 06:15 UTC. The local schedule fixed the contract window, the five existing Phase 6A model bands and a 06:17:30 UTC label cutoff before the first checkpoint. The standard collector issued incumbent forecasts into a new, empty local research database. A separate recorder captured the contract specification, original BRTI decimals and receipt times. It collected REST and streaming reference data with book streaming disabled. V2 subsequently replayed the recorded evidence available at each actual incumbent decision time. The five checkpoints share one contract outcome.

Kalshi settled `KXBTC15M-26DEC010115-15` at **$60,293.73**, below the **$60,367.82** target, for an official **NO**. The collector recorded the result at 06:15:32.818 UTC. Three checkpoints had a scored pair.

| Checkpoint | Actual issue (UTC) | Incumbent YES |   V2 YES | V2 evidence                                  |
| ---------- | ------------------ | ------------: | -------: | -------------------------------------------- |
| 12 minutes | 06:03:00.608       |      0.595896 |        — | Insufficient validation blocks               |
| 9 minutes  | 06:06:00.987       |      0.621859 |        — | The anchor-to-close offset failed validation |
| 6 minutes  | 06:09:00.609       |      0.348962 | 0.311594 | Validated 6-minute paths                     |
| 3 minutes  | 06:12:00.980       |      0.273755 | 0.201646 | Validated 3-minute paths                     |
| 1 minute   | 06:14:00.531       |      0.010000 | 0.003906 | Validated 1-minute paths                     |

On the three pairs, mean Brier score was **0.06561** for the incumbent and **0.04592** for V2. Mean log loss was **0.25304** and **0.20083**, respectively. All six paired calls favored NO. Mean absolute settlement error was **$36.12** for the incumbent and **$36.75** for V2. The incumbent archive lacked central 80% bounds, leaving zero paired interval scores. These measurements describe one contract. The collector marked all five incumbent input snapshots unreplayable. The hash-verified decision events preserve the probabilities actually issued, which supply the incumbent scores.

The comparison export preserves the original incumbent event hashes, the receipt-time contract records and the independently hashed V2 issues. Scoring uses the official result in the frozen settlement panel. Brier score and log loss use paired probabilities. Log loss clips probabilities to the range from 0.000001 to 0.999999. Side accuracy requires a call from both models. Settlement error and central 80% interval metrics each use the rows where both models supplied that quantity. Comparison command (`settlement-shadow.mjs`) · Paired scoring (`settlementEvidenceReview.utils.js`)

Standalone 6A projections at the three actual cutoffs reproduced the forecast identities and probabilities in the comparison file (SHA-256 `cecd05b4d5b92d323cb6c35435e41c2e620c4d587578296f1a85c2f339897828`). An independent calculation reproduced the paired losses in the score file (SHA-256 `8ffc422d57b9bbb7117da142f0d7caf2302a7eb70e23289b67aafd5dd7b00b2f`). The September 16 and 17 Phase 5 replays also reproduced their original comparison files byte for byte. All 40 historical issues retain their original fallback and stay outside the December score denominators. [September archive and coverage](#phase-6-settlement-integration--november-30-2026)

To replay this study from its frozen local inputs, run the following from the project root. Choose a fresh output directory on each run.

```powershell
$study = 'test-artifacts/v2-phase6b-dec01-0600'
$models = foreach ($seconds in 720,540,360,180,60) {
  '--model'
  "test-artifacts/v2-phase6a-recorded/final-$seconds/model.json"
}
pnpm research:settlement-shadow "$study/foundation" @models --kalshi-directory "$study/capture" --output "$study/repeat"
```

The foundation contains ten evidence events through sequence 10. Its panel ID is `89f1a33a84e8f24c7700b3e4743e0b5f74cd641a9e98c70e0c6ce4417d35c585`. Its native recording content digest is `c5ebc7a61c3cd4123029aaeff08a0008fc94ba7525ffb34ec1df93e8bef172d7`. To rebuild the foundation from the stopped capture and isolated database, select a new output directory.

```powershell
$previousDatabaseUrl = $env:TURSO_DATABASE_URL
try {
  $env:TURSO_DATABASE_URL = ([uri](Resolve-Path "$study/incumbent.db").Path).AbsoluteUri
  pnpm research:market-foundation --start 2026-12-01T06:03:00Z --end 2026-12-01T06:14:00Z --as-of 2026-12-01T06:17:30Z --max-sequence 10 --data-directory $study --database "$study/incumbent.db" --kalshi-directory "$study/capture" --output "$study/foundation-repeat"
} finally {
  $env:TURSO_DATABASE_URL = $previousDatabaseUrl
}
```

## Phase 6A recorded settlement projection

**Recorded result.** At 04:59:15.500 UTC on November 7, 2026, the projector replayed `KXBTC15M-26NOV070000-00` with the captured $75,783.73 target. All 15 elapsed closing slots had arrived. The latest BRTI reading was $75,800.68, received 441 ms after its source second. Across 256 joint paths for the remaining 45 seconds, 244 rounded closing averages met or exceeded the target. The empirical YES probability was **95.3125%**, expected settlement was **$75,800.25**, and the 10th–90th percentile interval was **$75,787.79–$75,812.73**. This is a retrospective calculation. The [subsequent paired study](#phase-6b-paired-settlement-comparison) uses a separately recorded contract. Contract outcome calibration still requires a larger evaluation. Projection command (`project-settlement.mjs`) · [Recorded rule audit](#phase-6-settlement-integration--november-30-2026)

**Design.** Training used the five September 15–19 panels and validation used the three October 3–5 panels from [the historical development schedule](#phase-5b-multi-date-directional-comparison). Each model takes nonoverlapping blocks starting on a fixed UTC grid. A block contains the anchor and one original direct-index price per second for the forecast horizon plus five seconds of receipt lag. The next grid snapshot freezes revisions 55 seconds after the last required price. The reader excludes incomplete blocks and anchors that took more than five seconds to arrive. The full panel dates, source identities, scheduled counts and accepted counts travel with the report. The October 10 holdout and the Phase 8A.2 cohort were outside this study.

Each ensemble uses up to 256 evenly spaced training blocks with equal weights. Re-anchoring an entire block preserves its within-path dependence. The predictive input is the last eligible BRTI level. Previously observed closing prices contribute to the average at their recorded values. Conditioning the future distribution on recent volatility or trend would require a separate fit. Model and scoring (`recordedBrtiPaths.utils.js`)

**Admission.** A checkpoint band needs 60 complete training blocks on three dates and 30 complete validation blocks on two later dates. Within that band, each integer offset from the observed anchor to close has its own test. Its nominal 80% interval must have positive width, cover 65–95% of the validation averages, and the ensemble must beat a point forecast of the unchanged anchor on mean continuous ranked probability score (CRPS). Scores below use fractions of the anchor price. Counts of passing offsets include up to five seconds of anchor lag.

| Maximum time from decision to close | Complete / scheduled training blocks | Complete / scheduled validation blocks | Passing anchor offsets         | Coverage at nominal checkpoint | CRPS, model / unchanged anchor |
| ----------------------------------- | -----------------------------------: | -------------------------------------: | ------------------------------ | -----------------------------: | ------------------------------ |
| 1 minute                            |                            489 / 895 |                              216 / 507 | 1–65 s                         |                159/216 (73.6%) | 0.00015549 / 0.00019190        |
| 3 minutes                           |                            243 / 445 |                              107 / 252 | 61–185 s                       |                 79/107 (73.8%) | 0.00040521 / 0.00050959        |
| 6 minutes                           |                            138 / 253 |                               61 / 143 | 181–365 s                      |                  47/61 (77.0%) | 0.00052014 / 0.00067104        |
| 9 minutes                           |                             95 / 175 |                                37 / 99 | Only 361–372 s                 |                  22/37 (59.5%) | 0.00092548 / 0.00117876        |
| 12 minutes                          |                             71 / 134 |                                26 / 75 | Insufficient validation blocks |                              — | —                              |

The fit for each band applies only above the preceding band's maximum decision horizon and through its own maximum. The nine-minute fit failed at the nominal nine-minute checkpoint. It also withheld the November 7 05:06:41.448 UTC replay, where the anchor was 499 seconds from close. The twelve-minute fit withheld the 05:03:57.353 UTC replay for insufficient support. The same validation blocks contribute to many offsets. An independent calculation of the one-minute distribution using direct averages and all pairwise scenario distances reproduced its coverage and CRPS. September 18 and 19 supplied only one and three eligible one-minute blocks, respectively. These results describe the covered BRTI periods.

**Reproduction.** Use the existing frozen Phase 5B market panels. Choose a new directory per fit. The projection command reopens the original panels, verifies their digests, and repeats validation before accepting the model. Keep their relative locations when moving the export. The commands below reproduce the one-minute fit. Substitute 180, 360, 540 or 720 for the other bands.

```powershell
$study = 'test-artifacts/v2-phase5b-historical'
$training = foreach ($day in 'sep15','sep16','sep17','sep18','sep19') { '--training'; Join-Path $study $day }
$validation = foreach ($day in 'oct03','oct04','oct05') { '--validation'; Join-Path $study $day }
$fit = 'test-artifacts/v2-phase6a-repeat-60'
pnpm research:train-settlement-paths @training @validation --max-horizon 60 --output $fit
```

The closing-minute recording is the complete first session in `test-artifacts/phase4-live/capture`. The second session started after this cutoff and is incomplete. For this historical prefix, copy the original marker and the first session's unmodified manifest and JSONL to a fresh directory. Its normalized content digest is pinned in the command.

```powershell
$source = 'test-artifacts/phase4-live/capture'
$prefix = New-Item -ItemType Directory -Path 'test-artifacts/v2-phase6a-repeat-nov07'
$session = 'e9df5d86-72d4-4e2e-a7d9-174c91031526'
foreach ($file in '.kalshi-recording-directory.json', "$session.manifest.json", "$session.jsonl") {
  Copy-Item -LiteralPath (Join-Path $source $file) -Destination $prefix.FullName
}
pnpm research:project-settlement --model "$fit/model.json" --kalshi-directory $prefix.FullName --kalshi-sha256 47d38e469a80abce7a98668b498b0589e951eb592aa99755754428a1e16b8e6b --ticker KXBTC15M-26NOV070000-00 --as-of 2026-11-07T04:59:15.500Z --json
```

The model becomes eligible for retrospective use only after the entire validation schedule ends, including any trailing gaps. The one-minute model SHA-256 is `e8042f3e7c6524414e97edacc0837ce721ee9844d054e212f7ba10488d33534d`. The as-of issue SHA-256 is `4979da3e5ae94c567fe0006fe9f03e3bc730536824297b074a1e69771a50ff03`. Panel reader (`settlementPathPanels.mjs`) · [End-to-end recording tests](../../src/features/ForecastResearch/features/EventDatasets/__tests__/SettlementProjection)

## Phase 8B controlled rollout

**December 1, 2026 decision · keep the incumbent.** The saved 8A.2 development audit has zero paired 180-second forecasts across 60,480 scheduled validation minutes, and zero paired nine-minute settlement groups across 4,032 scheduled quarter-hours. None of the eight directional feature-group or pattern-family omissions had a shared sample on which to measure incremental value. The recorded BRTI settlement projector also lacks qualifying paired validation. Both targets stay closed. No 8B candidate has been frozen and the prospective pair count is zero. Inference cost for a qualified artifact, calibration drift, coverage by regime and live recovery remain unmeasured. The 8A.2 final outcomes mature February 15, 2027 at 00:00 UTC. Its fixed validation shortfalls persist beyond that date. [Registered study](#phase-8a2-registered-untouched-evaluation)

**Feature selection.** For the combined directional candidate, inspect each omission on the same cutoffs as the full model and both baselines. Retain a group when omission increases MAE in all three validation folds with at least 200 paired decisions per fold. An adequately measured omission that fails this rule identifies a reduced model to fit and evaluate separately. Insufficient data leaves the contribution unknown. For the settlement projector, require passing validation and positive paired Brier gains over both the incumbent and zero drift on at least 200 contract groups in each fold. Each admitted target also needs a calibrated, timely 8A artifact and a passing published untouched evaluation. Only the exact evaluated configuration can enter the new freeze. Selection and fold denominators (`phase8RolloutSelection.mjs`)

**Collection.** After the source's final outcome close, register one new calendar. The freeze period starts on the first subsequent Monday UTC and lasts seven days. Enrollment starts the following Monday and lasts 56 days. Labels mature seven days after enrollment ends. Earlier calendar blocks printed by the common calendar routine have no role in 8B fitting. Each scheduled minute or quarter-hour belongs to the new cohort even during an outage. The directional issuer pairs its 180-second forecast with contemporaneous zero change and momentum. Settlement matches the incumbent at its actual checkpoint cutoff and keeps its zero-drift and current-side comparisons. Restarts preserve the first timely issue. Settlement pairing requires a running incumbent checkpoint recorder. Collection (`phase8RolloutCollection.mjs`)

| Command                          | When and what it does                                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm research:rollout status`   | Show feature decisions and fold counts before registration, then the fixed calendar, lock and issue counts.                                    |
| `pnpm research:rollout register` | With a qualifying mature source, publish its separate 8B registration and ledger once.                                                         |
| `pnpm research:rollout freeze`   | During the lock period, verify the selected parameters, calibration, source seals and implementation.                                          |
| `pnpm research:rollout record`   | From enrollment start, run the native recorder through outcome close. Restart this command to resume the same cohort after interruption.       |
| `pnpm research:rollout review`   | Before registration, report the current evidence decision. For a registered cohort, publish the mature review once or return its saved result. |

All commands default to the December 1 source. To use an independently registered successor under the same protocol, supply `--source FILE` on each command. Restore its verified registration, evaluation journal and named market panels. Each source registration owns a separate ledger under `data/phase8b/<source-registration-id>/evaluation.sqlite`. A missed freeze closes its cohort. A changed artifact requires a newly evaluated source and fresh prospective evidence.

**Decision rules.** The review carries forward the registered paired losses, one- and two-day uncertainty estimates, calibration and interval gates, losing-side settlement results, coverage and latency budgets. It checks every issued parameter digest against the reference artifact, measures changes in classwise expected calibration error, and reports inference and cutoff-to-issue latency against the earlier evaluation. The maximum classwise calibration-error increase is 0.025. At least 80% of scheduled primary opportunities must have a known regime. Both directional volatility regimes or both settlement target-distance regimes must each have at least 30 paired quarter-hour groups and 80% pairing within that regime. The recovery audit reports missing runs, incident count and time to a subsequent usable pair, and checks capture during outcome maturation. Frozen review policy (`phase8RolloutReview.mjs`)

Recovery requires a timely, replay-matched pair following each observed enrollment interruption. During outcome maturation, a later native receipt can establish an upper bound on recovery time. The final healthy recorder session must supply a target-specific receipt in the last 60 seconds before outcome close. An unobserved recovery time stays unknown.

A closed target retains the incumbent. Shortfalls on a frozen target yield **collect more**. Retirement requires adequately supported paired harm against a required loss comparator in both uncertainty intervals. A passing target can yield **propose promotion** for explicit approval. The report names the affected targets and failed gates. To suspend the shadow study, stop its recorder and retain the ledger. For a separately approved release, restore the previously approved incumbent selection and verify its model identity at the next served checkpoint. Preserve the original evidence for audit.

## Phase 8A.2 registered untouched evaluation

The study registered at **2026-12-01 06:42:22.280 UTC**, before opening any new outcomes. Registration ID `6fe89fd39e604a200d71cfd078169127a00cd1d805ed2e14ed2eadf88029e6ae` binds the calendar, protocol, sources, fit recipes and operational recorder. [Machine-readable registration](phase8a2Registration.json) · Frozen protocol (`backtestProtocol.utils.js`)

| Stage                  | UTC start (inclusive) | UTC end (exclusive) |
| ---------------------- | --------------------- | ------------------- |
| Development            | Aug 17, 2026          | Oct 12, 2026        |
| Expanding validation 1 | Oct 12                | Oct 26              |
| Expanding validation 2 | Oct 26                | Nov 9               |
| Expanding validation 3 | Nov 9                 | Nov 23              |
| Calibration            | Nov 23                | Dec 7               |
| Artifact lock          | Dec 7                 | Dec 14              |
| Untouched enrollment   | Dec 14, 2026          | Feb 8, 2027         |

All boundaries are midnight UTC. Final outcomes mature **February 15, 2027 at 00:00 UTC**. The study uses all 14 original-recording market-foundation exports present at registration. Their content identities bind the source inventories, original snapshots and baseline files. The September and October panels supply earlier development data. The November 4 panel falls in the second validation fold. The December 1 panel and its verified native capture belong only to calibration. Every missing minute or quarter-hour remains in the corresponding schedule.

**Development evidence.** The 180-second BRTI target had 3,360 of 80,640 development minutes on nine dates. There were 61 separated chart examples and zero eligible out-of-fold confirmation examples for the combined model in the first fit. The three validation folds recorded 0, 60 and 0 of 20,160 scheduled minutes apiece. None supplied a verified primary endpoint or paired forecast. The nine-minute settlement model had 182 complete training trajectories across seven dates for its pre-calibration fit and zero trajectories in that fit's path-validation period. The three forward settlement folds supplied zero observed nine-minute checkpoints across 4,032 scheduled quarter-hours. Neither target established incremental skill.

The saved development report has canonical JSON SHA-256 `1ab87c64c481decc20e2cc7613f9a7e0375d2a14f59035fbd83dca4ef039147c`. The fitting code and dependency fingerprint is `512eb630e4e6f2bda562da51f6e0a9b58b794c577a1696af9172d3e7d05f7437`. Both calibration results are empty. The validation shortfalls already prevent either registered challenger qualifying, regardless of its later calibration result.

**Calibration and enrollment.** During the seven-day lock period the command fits on the permitted earlier periods, evaluates calibration support on the designated calibration panel, and seals each target's artifact or reason for closure. The seal binds the transformations, calibration, support, implementation, operational source and protocol. The final schedule contains 80,640 directional decisions and 5,376 quarter-hour contracts with five checkpoints each. Only a timely locked target can issue. Each issue retains its actual cutoff and artifact identity. Collection requires a running native recorder and, for settlement pairing, a contemporaneous incumbent. Interruptions and unsupported checkpoints count against coverage. Separate journal storage protects the research account.

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
pnpm research:untouched status
pnpm research:untouched develop
# December 7 through December 13 UTC
pnpm research:untouched lock
# From December 14 UTC, only if a target qualified
pnpm research:untouched record
# On or after February 15, 2027 at 00:00 UTC
pnpm research:untouched evaluate
```

The journal at `data/phase8a2/evaluation.sqlite` stores the registration, development audit, lock, original recording sequence, issues and final report. On a new checkout, restore the named source exports before fitting. Use `pnpm research:untouched register` before enrollment to initialize a missing journal from the published registration. Preserve the original journal once collection begins. Later calls to `develop`, `lock` or `evaluate` return the saved result of that stage.

The final review seals its input sequence and evaluator before reading any eligible label. It censors late, disputed or mismatched outcomes, retains outages and abstentions, and reports paired gains with the frozen daily and two-day block uncertainty estimates. The registered issues cover the primary 180-second and nine-minute challengers. Full formation outcomes and consecutive-minute settlement lead times remain unmeasured. If neither target qualified or the lock deadline passed, the mature report records the closure with zero outcome looks. The separate prospective rollout cohort remains in phase 8B. Study command (`phase8Untouched.mjs`) · Final scoring (`phase8FinalEvidence.mjs`)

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

The versioned protocol (`backtestProtocol.utils.js`) fixes the three-minute BRTI endpoint MAE against zero change and causal momentum, nine-minute official settlement Brier against the as-issued incumbent and zero drift, and a matched accuracy guard against the current side. Its JSON SHA-256 is `ccfd34c099db4f5b55d43fa136437be40747ed3f4dd1f62d8b00dbf606848e3d`. A registration time determines the 56-day development period, three 14-day expanding validation periods, a later 14-day calibration, seven days to lock the artifact, and one 56-day final window. Outcomes close seven days later. The protocol purges whole overlapping blocks and contracts using the maximum exposure, actual label availability and a 15-minute embargo. Each transform and confirmation adjustment belongs to its permitted earlier fold. An unsupported target stays closed. A later 8B shadow evaluation needs a separate, disjoint cohort.

The paired estimator (`backtestUncertainty.utils.js`) assigns one loss difference per scheduled market cutoff or intact settlement group on the shared labeled sample. Nearby market cutoffs can share prices. It retains missing-pair counts and reports the full paired mean. Uncertainty excludes and counts units spanning a UTC day boundary. It resamples intact occupied days, with a two-day sensitivity on the same units. The fixed seed, 10,000 replicates and five-comparison Bonferroni family give nominal 99% individual intervals. Only the prespecified primary comparisons participate in the family.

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

The projection tests (`ObserveMarketOutlook.test.js`) exercised causal receipt cutoffs, source revisions, warmup, target removal or mutation, pending targets, reconnect and the separation of settlement sensitivities from direction. A read-only check passed the 60 September 17 market snapshots through the Phase 7 directional projection. Of 600 horizon rows, 556 abstained and 44 were unavailable. All 60 fit the monitor's schema and 96 KiB payload limit in a no-contract presentation. These observations measure display compatibility and abstention coverage on a previously examined hour. No new model was fitted or scored.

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

The [monitor tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/ForecastMonitor/ReviewObservationHistory.test.js) exercised the actual HTTP route and isolated SQLite storage, including concurrent retries, conflicting evidence at the same cutoff, precise pagination, observer isolation, structured changes, projection failures, recovery and damaged records. The `MonitorLiveComparison.test.jsx`, `InspectForecastOutlook.test.jsx` and `ViewForecastHistory.test.jsx` cover freeze and resume, opt-in writes, archive failure, opposing forecasts, a point estimate without probability calibration and an empty exact-time lookup.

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

**Controlled cases.** Synthetic BRTI trajectories exercise rounded equality, weighted probabilities and quantiles, exactly and just either side of half a cent, higher strikes on identical paths, and sufficient or insufficient moves from either side. Two ensembles with identical per-second marginals and different dependence produce different settlement probabilities. Partial windows use fixed observations and require joint support for every missing elapsed and future second. A one-second-to-close case isolates the last settlement reading from later movement. Other tests cover stale anchors, revisions, source disagreement, official resolution, chronological input matching and independent incumbent fallback. Projection tests (`ProjectSettlementPaths.test.js`) · [Evidence tests](../../src/features/Forecasting/features/LiveEstimates/__tests__/SettlementEvidence/SelectSettlementSlots.test.js) · Replay tests (`ReplayIssuedCheckpoints.test.js`)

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

**Fit and calibration.** The trainer uses the existing chronological splits and embargo. For each event type it selects a single issued opportunity per separated window before reading that opportunity's label. A regularized logistic model fits occurrence on resolved opportunities. A second model fits time as a fraction of the reachable window on hits. Both use chart and pressure measurements, side, distance to the level and remaining exposure. Input normalization uses development observations. Trainer (`directionalEventModels.utils.js`)

Each fit requires 12 resolved opportunities on three development dates. Occurrence also requires three hits and three non-occurrences. Timing requires six hits on two dates. Calibration is specific to the opportunity's side and observed feature mask. Probability calibration requires at least 12 resolved opportunities on two calibration dates, including three hits and three non-occurrences. It chooses a temperature by binary log loss and shrinks toward the smoothed calibration frequency. Timing adjusts mean fractional hit time using three or more hits on two calibration dates. Both calibrations require training support on that side and mask and no unresolved selected calibration opportunities. Conditional timing and occurrence can qualify independently. These floors govern research issuance. Support rules and portable scorer (`directionalEventScoring.utils.js`)

**Estimates and denominators.** Event probability is measured with Brier score, binary log loss and reliability bins on issued opportunities with observed outcomes. The baseline is the smoothed occurrence rate in the training sample. Conditional time to event is measured in seconds with mean absolute error and signed bias on issued timing estimates whose events occurred. The timing baseline is the training mean hit time bounded to the opportunity's exposure. Each comparison uses the same observed opportunities for its model and baseline. The report counts scheduled cutoffs, eligible opportunities, observed outcomes, issued estimates and scored estimates separately. Multiple formations can contribute opportunities at one decision. Event evaluation (`directionalEventEvaluation.utils.js`)

Controlled fixtures supply enough dated observations to fit, calibrate, serialize and replay both estimates. They exercise separate formation sides, sparse and unresolved labels, future artifacts, market inputs with conflicting evidence, the UTC-minute grid and inconsistent touch/hold probabilities. The paired-score test recomputes metrics from individual forecasts and verifies that changing later outcomes preserves the fit. Calibration and support tests (`CalibrateEventOpportunities.test.js`) · Cohort and inference tests (`FitDirectionalCohort.test.js`)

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

**Sampling and fit.** All horizons use the same chronological split of scheduled 15-minute UTC blocks, approximately 60/20/20 for development, calibration and test. Remove earlier blocks if a decision's maximum 15-minute outcome window plus ten-minute revision allowance and 15-minute embargo reaches the next split. A later actual label-availability time extends protection. Select separated observations within fit periods. A base fit requires at least 12 separated examples on three UTC dates. Forward chart predictions use three expanding-window folds and require eight separated training observations on two dates. Confirmation learns residual displacement, magnitude and class logits from earlier out-of-fold predictions. At least two qualifying forward folds must contribute. Class calibration uses a later block with at least 12 separated observations, two dates and three observations of each class on the same availability mask. These are engineering support floors. A powered efficacy or promotion decision remains a Phase 8 requirement. [Split implementation](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalFolds.utils.js) · Trainer (`directionalTraining.utils.js`)

**Comparisons.** Compare regularized linear displacement and magnitude, pinball regression at 0.1/0.5/0.9, and multinomial logistic direction heads. Training-only means, scales, missing indicators, bounded standardized features and L2 slope shrinkage are frozen into each fit. Per-mask temperature fitting and shrinkage toward smoothed class frequencies use the calibration block. A point forecast can have an unavailable probability. Candidate reports include chart-only, indicators and pressure, pressure-only, chart plus learned confirmation, and removal of each major feature group and each of the four pattern families. The report preserves overall and paired coverage, baseline errors, direction, multiclass Brier/log loss, reliability counts, pinball loss, empirical interval coverage and width where available. Descriptive formation cells use the first observed issue per stable ID and horizon, with geometry band, timeframe, regime, confirmation, movement, censoring and conditional time to event. Numerical fits (`directionalModels.utils.js`) · Scoring and formation archive (`directionalEvaluation.utils.js`)

The fixed-budget gradient-boosted stump comparator first requires 48 separated development examples on six dates and chart-only out-of-fold MAE at least as high as matched momentum MAE. Neither September development support nor a measured simpler-model limitation warranted a library trial. LightGBM, XGBoost and CatBoost were deferred. No Python runtime, conversion layer or new model dependency is required. Boosting comparator (`directionalBoosting.utils.js`)

**Reproduction.** Start with the [frozen Phase 1 panels](#reproducing-the-two-panels). The commands below use the same local archive cutoff and sequence. Choose fresh output directory names for additional runs. Archive access is read-only. Omitting `--label-database` retains the separately verified endpoints and censors second-by-second paths. A Phase 1 manifest also fingerprints the implementation, so recreating the September 16 export from a later working tree can change its manifest ID even with identical input files. The final output digests are recorded in [State](STATE.md).

```powershell
$env:pnpm_config_verify_deps_before_run = 'warn'
pnpm research:market-foundation --start 2026-09-16T01:00:00Z --end 2026-09-16T01:59:00Z --as-of 2026-11-30T00:00:00Z --max-sequence 12418 --output test-artifacts/v2-phase5-next-day
pnpm research:directional-learning test-artifacts/v2-phase1-covered --holdout test-artifacts/v2-phase5-next-day --label-database data/bitcoin-research.db --output test-artifacts/v2-phase5-verified
pnpm research:directional-learning test-artifacts/v2-phase1-empty --output test-artifacts/v2-phase5-empty-verified
```

The historical panel tests coverage and denominators. Separate synthetic workflows exercise reproducible fitting and scoring where adequate class, date and feature support can be controlled, including sign reversals against recent price movement and later changes to holdout outcomes. Sparse-event probabilities, forecast timing, synchronized cross-venue effects and a joint price process lacked independent validation at this checkpoint. Adjacent horizons and repeated formation observations share prices. This experiment yields no estimate of trading profitability.

## Phase 4B recorded absorption responses

The recording study (`absorptionResponses.mjs`) runs the frozen Phase 4B policy on native Coinbase BTC-USD executions and heartbeats, observed Bybit BTCUSDT trades and separately recorded official BRTI readings. It accepts completed recording directories, verifies their native manifests and hashes the raw files. Coinbase and Kalshi normalizations must reproduce. Each UTC minute issues a 30-second window per venue using the same tape checks as technical confirmation. After freezing all decisions, the study joins the BRTI anchor known at each decision to the exact BRTI second one minute later. A label matures ten minutes after that second.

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

The confirmation verifier (`verify-technical-confirmation.mjs`) compares every complete issued decision three ways. It reads the archived snapshot, rebuilds that decision from its isolated receipt prefix, and replays the union of retained market receipts through the same decision. This time the reconstruction includes every venue and receipt-only book baseline. SHA-256 and byte counts bind the inputs to the Phase 1 manifest. The original Phase 3 verifier still reproduces both hashes recorded below. A v1 export may omit original messages behind an exclusion counter. A disagreement between the archived and reconstructed confirmation fails verification.

The September 15 hour contains 7,139 distinct BRTI receipt objects and 40 Coinbase quote receipts. The quotes lack the executions and heartbeat proof required for flow. Neither venue supplies an eligible 30-second absorption window. All 60 exact one-minute BRTI endpoints matured. The November 4 hour has no retained market receipts or eligible endpoints. Both panels therefore have **zero scored absorption candidates**. The [recorded absorption study](#phase-4b-recorded-absorption-responses) uses a separate grid and original venue executions.

| Frozen panel              | Decision cutoffs | Cutoffs with hypotheses | Distinct formations | SHA-256 over ordered confirmation decision hashes                  |
| ------------------------- | ---------------: | ----------------------: | ------------------: | ------------------------------------------------------------------ |
| September 15 covered hour |               60 |                      60 |                 255 | `eaeb478267eadd5549db2968505a8680f6c7c9d622a8b1935d185769d5635c10` |
| November 4 empty hour     |               60 |                       0 |                   0 | `30ea5c7c936e4a0ff2351ae34169ad50357b73ff357ecc97fbe992995c4842cd` |

Across the covered decisions, 49 regime assessments were corroborated, 76 abstained, 45 were unconfirmed and 190 were directionless. Formation assessments comprised 20 corroborated, 145 abstained, 23 unconfirmed, 352 directionless and 249 closed. Each active formation can appear at multiple cutoffs. There were 88 observations of RSI divergence across 47 distinct pivot pairs. On the one-minute chart the MACD histogram showed fading bullish momentum at 19 decisions and fading bearish momentum at seven. These are frequencies of observable states in one hour. No predictive accuracy or confidence interval follows from them.

The evaluation policy (`absorptionEvaluation.utils.js`) joins one 30-second venue window per decision to the separately matured BRTI endpoint 60 seconds later, with the Phase 1 ten-minute revision allowance. Only the index anchor and index endpoint enter its log return. Report counts per venue and flow quality, candidate direction, with/against/unchanged responses, missing labels, noncandidate controls and coverage exclusions. Report mean direction-adjusted log return in bps when candidates have labels. These are overlapping grid observations. Estimating an incremental effect requires independent periods, paired baselines and the chronological validation protocol.

Run both commands from the repository root against the frozen exports. They read local files and print the digest, source inventory, per-interval feature coverage, hypothesis statuses and absorption denominators.

```powershell
node --import tsx scripts/research/verify-technical-confirmation.mjs test-artifacts/v2-phase1-covered
node --import tsx scripts/research/verify-technical-confirmation.mjs test-artifacts/v2-phase1-empty
```

The [technical suites](../../src/features/Forecasting/features/TechnicalForecast/__tests__) exercise parity with the existing chart, RSI divergence clocks, causal ranks, flow and book resets, qualified quiet windows, event-only futures observations, contradictory evidence, neutral formations and closing invalidation levels. The absorption tests (`EvaluateAbsorptionResponses.test.js`) include an end-to-end export with sustained selling at a stable venue price. Changing only the later BRTI endpoint reverses the measured response while preserving the full confirmation digest. Additional fixtures retain flat, adverse, missing and immature endpoints.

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

Current-side uses a fresh, receipt-verified official reference, the cent comparator and YES equality. An undocumented exact-half-cent rule withholds the call. Current-side contributes hard-call accuracy. For probabilistic models, an issued 0.5 contributes to probability scores and abstains on the hard call. Log loss clips at `1e-6` and `1 − 1e-6`. Zero-drift uses the contemporaneous settlement-only variant after its saved input, model version and output reproduce. The production comparator always uses the issued probability. Of 2,650 referenced checkpoint snapshots, 2,613 reproduced, 26 were marked unreplayable at capture and 11 differed on replay. The JSON includes coverage, version and application status, calibration support, per-checkpoint and group-weighted metrics. Neighboring contract windows may remain serially dependent. These descriptive results provide no confidence bound or promotion evidence. Settlement scoring (`settlementBenchmarks.utils.js`)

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

The existing label builder uses the first whole second **at or after** the requested end timestamp. It requires an exact BRTI reading at that second and records the starting reference's price, calculation time and receipt time. A valid reference with a missing future sample can wait ten minutes. Displacement is relative to the observed reference, whose age can make the effective price-to-price span longer than the requested horizon. Preserve these fields and impose an explicit maximum reference age. Only these three forward horizons appear in this table. Endpoint labels alone cannot resolve intervening touches, invalidations or the order of two hits. Forward label builder (`researchForwardLabels.utils.js`)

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

Two frozen metadata fields materially limit what these snapshots can establish. Of 2,652 snapshots, 2,626 passed the capture-time replayability guard and 26 failed it. **Zero** had `timing.receiptTimeVerified = true`. A replayable snapshot can reproduce a calculation despite missing raw flow or incomplete receipt provenance. That aggregate flag leaves open the possibility that a narrower, timestamped set of inputs qualifies. Phase 1 must verify that set independently. The stored expected production records identify `kalshi-brti-derivatives-v2` on 1,604 snapshots and `kalshi-brti-derivatives-v1` on 1,048. Both groups have a null model ID. This describes the recorded incumbent versions in this archive through November 4; the presence of a derivatives policy version does not prove that its pressure adjustment applied on a particular call. Snapshot timing and capture (`researchExperiments.utils.js`)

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
- Outcome learning pairs contemporaneous decisions with verified official results and rejects conflicting records. It selects matching baseline version and feed source, groups overlapping windows, deduplicates checkpoints, and assigns total training weight one per group. The full classifier uses regularized logistic regression, training-only standardization, held-out Platt calibration, and chronological 50/25/25 partitions with outcome-publication boundary purges. Current minima of 120/60/60 independent groups are gates for that existing experiment. Full and early candidates can activate in the leased analysis cycle after prospective checks. Keep V2 out of this automatic activation path. Training and splits (`training.utils.js`) · Learning service (`learning.service.js`)
- Existing metrics include Brier score, log loss, calibration bins, call accuracy, same-timestamp current-side accuracy, coverage and central 80% interval coverage where recorded. Prospective monitoring distinguishes a used artifact from a baseline fallback. Pattern research compares a combined regularized fit, a baseline control and five leave-one-family-out variants. The target label is the official settlement result. Pattern activation requires an explicit action. Metrics (`statistics.utils.js`) · Pattern training (`patternTraining.utils.js`) · Pattern promotion (`patternPromotion.utils.js`)
- The exploratory directions command compares six frozen settlement-side rules on selected historical release/source versions. It keeps the earliest contract/checkpoint capture, scores grouped contracts, and reserves the final third of groups, purging earlier groups whose outcome was not yet published. Its `momentum3` tie falls back to the **contract** current side. The `forward-pressure` challenger does fit one-minute normalized BRTI return from pressure, then maps its bounded displacement into a settlement probability. Neither supplies V2's independent multi-horizon evaluation. Pattern comparison distinguishes saved holdouts, contemporaneous predictions and paper books. Directional rules (`exploratoryDirections.utils.js`) · Challenger training (`challengerTraining.utils.js`) · Pattern comparison (`compare-patterns.mjs`)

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
