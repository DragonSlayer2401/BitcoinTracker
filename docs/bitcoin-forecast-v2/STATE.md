# Bitcoin Forecast V2 project state

## Phase 5C event probabilities and timing

**The event training, calibration and inference workflow is implemented.** The historical replay fitted 64 occurrence models and 35 conditional timing models across 13 event types and ten horizons. No side and feature-availability combination met its calibration floor. On October 10 the forecast issued zero event probabilities and zero timing estimates. Predictive error on these recordings remains unmeasured. The [5C validation record](VALIDATION.md#phase-5c-event-probabilities-and-timing) gives the denominators, calibration shortfall, verification and reproduction command.

The research workflow freezes opportunities before labeling, fits them on separated earlier decisions and scores the later panel with the same JavaScript inference function used for replay. The forecast can load an event artifact independently of the displacement artifact. Original-recording issuance needs additional calibration observations for the same event, horizon, side and available features. Phase 6A still requires a joint BRTI process, and Phase 8A.2 still requires a prospectively registered cohort. [Forecast contract](ARCHITECTURE.md#phase-5-independent-directional-research)

The five focused suites passed 34 tests. The final full regression passed 661 tests in 78 suites using isolated temporary and database paths. An earlier run hit the existing Windows collector shutdown assertion after 50 polls. All 17 collector tests passed in isolation, followed by the successful full run. Repository-wide formatting, the production build, scoped TypeScript checks on ten runtime files and Deno lint on five files passed. The 5C changes add no user interface.

## Phase 5B historical comparison

**The historical fit-and-compare checkpoint is complete.** Nine of twelve variants fitted at every horizon. Zero change had lower paired error than every fitted variant on the October 10 holdout. The three-minute indicator/pressure fit recorded $20.49 MAE across 360 calls, compared with $15.33 for zero change and $23.10 for momentum. Zero to three independent confirmation examples per horizon left the combined fit unsupported. The experiment yielded no calibrated probabilities. The incumbent continues to serve live forecasts.

The [multi-date directional study](VALIDATION.md#phase-5b-multi-date-directional-comparison) uses eight development panels and a ninth, later historical test panel. Work ran on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7` with earlier V2 changes already staged, modified and untracked. All source reads, fits and scores used local files. Phase 8A.2 still requires registration of its prospective evaluation dates and data sources.

The [trainer](../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalTraining.utils.js) records `directional-forward-fit-v2` and freezes scorers for every fitted variant. A later conflict-free confirmation example can qualify when an earlier example in the same protected window conflicts. The [research command](../../scripts/research/directional-learning.mjs) preserves issue-time evidence clocks in its training rows and archives each model's external forecasts and paired scores. The [training suite](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/Training/FitDirectionalCohort.test.js) covers the sampling order, chronological boundaries and prediction parity. The [export suite](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ResearchPanel/RunDirectionalLearning.test.js) checks the comparison files and their independence from later outcomes.

Four focused suites passed **26 tests** covering training, research exports, directional labels and inference. The final `pnpm test` passed **653 tests in 77 suites** using isolated research, rate-limit, monitor and temporary paths. The first full run and a collector-only rerun hit the existing Windows collector shutdown assertion at 50 polls. The final full run passed after the large archive replay finished. Repository-wide `pnpm format:check`, `pnpm build` and scoped Deno checks passed with Node 24.20.0 and pnpm 11.25.0. The offline command has no browser interface.

## Earlier historical checkpoints

**Phase 8A.1 historical evidence checkpoint · November 30, 2026.** The archived comparisons support retaining the incumbent and collecting more evidence. No directional artifact qualified and the two published shadow windows supplied zero paired V2 settlement probabilities. The evaluation rules are frozen. A candidate, untouched evaluation window and later prospective rollout cohort still need to qualify. [Phase 8 evidence](VALIDATION.md#phase-8a-historical-evidence)

## Phase 4B recording study

The frozen 30-second policy produced its first scored original-recording candidate at 8:05 p.m. Central on November 30, 2026. BRTI moved against the bearish Bybit candidate, with a direction-adjusted log return of −6.651 bps. The completed grid contained 23 eligible venue windows and 12 matured index endpoints. The empirical result covers one candidate. [Measurements and reproduction](VALIDATION.md#phase-4b-recorded-absorption-responses)

Work continued on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7` with prior implementation already staged, modified and untracked. The [offline command](../../scripts/research/absorptionResponses.mjs) evaluates native Coinbase and Bybit tape against independently matured BRTI observations. The [recording reader](../../src/services/research/marketFoundation/absorptionRecordings.service.js) verifies completed native files and fingerprints each source. The [evaluator](../../src/features/ForecastResearch/features/EventDatasets/utils/absorptionEvaluation.utils.js) exports one row per scheduled minute and venue, including controls and exclusions.

Two feed checks changed during this study. The [pressure reader](../../src/features/Forecasting/features/TechnicalForecast/utils/marketPressure.utils.js) recovers numeric Bybit frame and entry order for tied timestamps in existing recordings. A raw frame with an explicit rejection flag interrupts coverage at receipt. The [Kalshi capture command](../../scripts/capture-kalshi.runtime.js) also supports `--reference-only` for bounded BRTI studies. The [validation record](VALIDATION.md#phase-4b-recorded-absorption-responses) identifies both recording attempts, their UTC grids and the replay invocation.

The 13 owning suites passed 123 tests, including native archive replay, revisions, missing and immature labels, venue-specific flow quality, tied Bybit trades and rejected frames. Both original 60-decision confirmation panels reproduced their published digests. Node syntax checks and Deno lint passed for the ten changed runtime files. Deno checked the pressure, evaluation and benchmark modules. An additional TypeScript check of all ten files reported eight diagnostics in the existing recorder modules. Checking their pre-change versions reproduced the same eight diagnostics. The package has no dedicated typecheck command. The study and its verification used isolated files. The change has no browser interface.

The final `pnpm test` passed **651 tests in 77 suites**. Earlier full runs failed the existing collector shutdown assertion that pending rows clear within 50 polls. All 17 collector tests passed in isolation. The successful full run used a fresh run-local temporary directory for `TMP`, `TEMP` and `TMPDIR`, along with isolated research, rate-limit and monitor paths. Repository-wide `pnpm format:check` and `pnpm build` passed on Windows with Node 24.20.0 and pnpm 11.25.0.

## Phase 8A.1 checkpoint

Work continued in `C:\Users\jacob\Documents\Projects\BitcoinTracker` on `main` at `eb6f66d9edf851b91946b8b4dba961ac2cc81fc7`, one commit ahead of the tracking reference. Earlier phases were present as staged changes, unstaged edits and untracked Phase 7 files. Before implementing the offline command, the Phase 7 projection reproduced its September 17 result of 556 abstentions and 44 unavailable horizon rows. Both saved comparison streams matched their Phase 6 SHA-256 values. Nine existing presentation, journal and research history suites passed 53 tests.

The [entry point](../../scripts/research/phase8Backtest.mjs) prints a protocol, reproduces historical evidence or benchmarks local inference. The [directional reader](../../scripts/research/phase8DirectionalEvidence.mjs) and [cohort review](../../src/features/ForecastResearch/features/Backtesting/utils/historicalDirection.utils.js) verify the split, inputs, coverage and previous scores. The [settlement reader](../../scripts/research/phase8Settlement.mjs) and [settlement metrics](../../src/features/ForecastResearch/features/Backtesting/utils/settlementEvidenceReview.utils.js) join the pinned baseline and shadow logs on exact archived identity and retain per-metric denominators. [Protocol](../../src/features/ForecastResearch/features/Backtesting/utils/backtestProtocol.utils.js) and [uncertainty](../../src/features/ForecastResearch/features/Backtesting/utils/backtestUncertainty.utils.js) define the new registration independently of those descriptive results. The [timing command](../../scripts/research/phase8Replay.mjs) measures the existing projection from verified market snapshots.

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

| Responsibility                        | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser market clock and presentation | [Observer and opt-in capture](../../src/features/Forecasting/features/LiveEstimates/hooks/useForecastComparison.js), [projection composition](../../src/features/Forecasting/features/LiveEstimates/utils/forecastPresentation.utils.js), [source receipts](../../src/features/Forecasting/features/LiveEstimates/utils/presentationMarket.utils.js), [independent horizons](../../src/features/Forecasting/features/LiveEstimates/utils/presentationDirection.utils.js) and [position and settlement](../../src/features/Forecasting/features/LiveEstimates/utils/presentationSettlement.utils.js). MarketData exposes browser arrival clocks. Optional frame access reuses the existing technical tracker calculation.  |
| Live and frozen views                 | [Comparison dialog](../../src/features/Forecasting/features/LiveEstimates/components/ForecastComparisonDialog.jsx), [outlook](../../src/features/Forecasting/components/ForecastOutlook.jsx), [evidence](../../src/features/Forecasting/components/OutlookEvidence.jsx), [settlement](../../src/features/Forecasting/components/SettlementComparison.jsx), [monitoring](../../src/features/Forecasting/components/OutlookMonitoring.jsx) and [responsive styles](../../src/features/Forecasting/assets/forecastOutlook.scss).                                                                                                                                                                                             |
| History and operations                | [Paged history](../../src/features/Forecasting/components/ForecastSnapshotHistory.jsx), [HTTP client](../../src/services/research/forecastMonitor/forecastMonitor.client.service.js), [protected route](../../src/app/api/research/forecast-v2/route.js), [record validation](../../src/services/research/forecastMonitor/forecastMonitorValidation.service.js), [append-only archive](../../src/services/research/forecastMonitor/forecastMonitor.service.js) and [structured change detection](../../src/features/Forecasting/features/LiveEstimates/utils/forecastPresentationChanges.utils.js). Research data browses across events. Checkpoints filter by ticker. The journal can inspect the exact fixed-call time. |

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

| Work                    | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6A · Rules and evidence | [Market rule verifier](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementRules.utils.js) checks a captured contract against the supported rules. [Slot selection](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementEvidence.utils.js) identifies the authoritative decimals knowable at the cutoff and retains unresolved gaps and amendments.                                                                                                                               |
| 6A · Aggregation        | [Settlement adapter](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/forecastSettlement.utils.js) distinguishes local estimates and official resolution. [Joint scenario projection](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementPaths.utils.js) validates conditioning and integrates common paths. The [market specification](../../src/features/MarketData/utils/kalshi/marketSpecification.utils.js) supplies the same exact comparison for the existing diagnostic and V2. |
| 6B · Comparison         | [Command](../../scripts/research/settlement-shadow.mjs), [recording adapter](../../scripts/research/settlementShadowEvidence.mjs) and [comparison records](../../src/features/ForecastResearch/features/EventDatasets/utils/settlementShadow.utils.js) preserve issued incumbent values, immutable forecast references and explicit fallback reasons. Usage is registered in the root package and [README](../../README.md).                                                                                                        |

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

| Package                      | Files and responsibilities                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5A · Issue and label         | [Feature projection](../../src/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js) selects a BRTI anchor, interval and chart/confirmation features per horizon. [Label context](../../src/features/ForecastResearch/features/EventDatasets/utils/directionalLabelContext.utils.js), [endpoints](../../src/features/ForecastResearch/features/EventDatasets/utils/directionalLabels.utils.js) and [events](../../src/features/ForecastResearch/features/EventDatasets/utils/directionalEvents.utils.js) preserve the issued conditions and separate subsequent observations, path completeness, censoring, competing events and lifecycle visits. |
| 5B · Fit and compare         | [DirectionalLearning](../../src/features/ForecastResearch/features/DirectionalLearning/utils) owns chronological grouped folds, forward-only chart predictions, confirmation fitting, per-feature-availability calibration, the gated boosted-stump comparator, paired performance and deduplicated formation summaries. The complete evaluation dataset ID and the artifact's fit-only data digest have separate scopes.                                                                                                                                                                                                                                                        |
| 5C · Inference and artifacts | [Portable scorer](../../src/features/Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js), [forecast contract](../../src/features/Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js) and [evidence projection](../../src/features/Forecasting/features/TechnicalForecast/utils/directionalEvidence.utils.js) return frozen marginal estimates or a reason for abstention. Verify imported artifacts through the research digest checker before passing them to pure inference. Artifact availability in historical evaluation is a simulated as-of time.                                                                            |
| Offline entry point          | The [command](../../scripts/research/directional-learning.mjs), [panel adapter](../../scripts/research/directionalPanel.mjs), [export writer](../../scripts/research/directionalArchive.mjs) and [shared panel reader](../../scripts/research/frozenMarketPanel.mjs) verify source files, freeze features, join labels, fit on development and evaluate a later external panel. The command is registered in the root package and README. Stored feature and label files are independent and the completion report binds their digests.                                                                                                                                          |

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

The 28 focused suites cover direction, chronological learning, labels, CLI export/retry and existing snapshot, chart, pressure and settlement workflows. A fitted synthetic artifact survived JSON round-trip and unchanged training after later holdout values changed. Mirrored decelerations produced opposite-sign forecasts while recent price legs still rose or fell. Contract mutation and absence preserved serialized forecasts. The CLI fixtures cover hash rejection, zero-calibration gates, censoring and rollback of an incomplete export. [Training](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/Training/FitDirectionalCohort.test.js) · [Inference](../../src/features/Forecasting/features/TechnicalForecast/__tests__/Direction/ForecastIndependentMovement.test.js) · [Labels](../../src/features/ForecastResearch/features/EventDatasets/__tests__/DirectionalLabels/LabelDirectionalMarkets.test.js) · [Export](../../src/features/ForecastResearch/features/DirectionalLearning/__tests__/ResearchPanel/RunDirectionalLearning.test.js)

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
- **Pressure.** [Market pressure](../../src/features/Forecasting/features/TechnicalForecast/utils/marketPressure.utils.js) selects the source stream. Its [trade windows](../../src/features/Forecasting/features/TechnicalForecast/utils/pressureTape.utils.js), [liquidity measurements](../../src/features/Forecasting/features/TechnicalForecast/utils/pressureLiquidity.utils.js) and [venue comparisons](../../src/features/Forecasting/features/TechnicalForecast/utils/pressureAgreement.utils.js) preserve coverage, clocks and units. The [Coinbase](../../src/services/coinbase/stream/coinbaseTrades.service.js) and [Bybit](../../src/services/derivatives/derivativesMarket.service.js) in-memory adapters accept extended diagnostic windows on opt-in.
- **Chart confirmation.** The [tracker](../../src/features/Forecasting/features/TechnicalForecast/utils/confirmation.utils.js) and [evidence policy](../../src/features/Forecasting/features/TechnicalForecast/utils/confirmationEvidence.utils.js) assess the original Phase 2 regimes and Phase 3 formation IDs. Support, contradiction, invalidation levels, abstention and grouped evidence remain inspectable beside the raw chart, indicator and pressure outputs.
- **Evaluation.** The [replay command](../../scripts/research/verify-technical-confirmation.mjs) uses the [panel reader](../../scripts/research/verify-market-panel.mjs) to compare all-source decision prefixes. The [absorption evaluator](../../src/features/ForecastResearch/features/EventDatasets/utils/absorptionEvaluation.utils.js) reads independently matured labels after replay. [Validation](VALIDATION.md) records coverage, denominators and reproduction commands.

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
| 1C · Frozen baselines        | [Movement](../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js) evaluates zero change and three-minute momentum at ten horizons. [Settlement](../../src/features/ForecastResearch/features/EventDatasets/utils/settlementBenchmarks.utils.js) and its [archive reader](../../src/services/research/settlementBenchmarks/settlementBenchmarks.service.js) compare receipt-verified current-side, reproduced zero-drift and the actual issued production forecast. The [report writer](../../src/services/research/eventDatasets/marketBenchmarkReport.service.js) exports hashed market inputs, predictions, labels, paired checkpoint rows and quality. The [offline command](../../scripts/research/market-foundation.mjs) is registered in [package.json](../../package.json) and linked from the [README](../../README.md).                                                                                                               |

The measured counts, cohort selection, baseline scores and reproduction commands are in [Validation](VALIDATION.md). The empty grid records an outage in local evidence. The covered grid demonstrates that the same pipeline can score an eligible hour. No network feed, paid experiment, training cycle, activation or account operation was run.

### Phase 1 verification

The [Phase 1A follow-up](VALIDATION.md#phase-1a-replay-and-inventory-verification) verified WebSocket identity through raw recordings and saved collector snapshots, as well as gap and retention reporting. All 102 targeted tests passed across 10 suites. The first regression run hit the previously recorded Windows collector shutdown timing failure. The final run passed all 643 tests in 76 suites. Repository formatting and the production build also passed. The original baseline measurements below refer to the implementation used for the frozen panels.

The full regression run passed **380 tests in 48 suites**. Repository-wide `pnpm format:check` and the production `pnpm build` passed. The five project documents, nine phase headings and 155 relative links were verified. An additional CLI run against an absent archive produced an empty settlement panel and an explicitly unavailable movement forecast.

Verification used Windows, Node 24.20.0, pnpm 11.25.0, Jest 30.5.1 and Prettier 3.9.6. The installed pnpm reported a workspace-state mismatch and attempted dependency installation on its default setting. The checks used `$env:pnpm_config_verify_deps_before_run = 'warn'` to run the existing installed tools. The production build used isolated research and rate-limiter paths and needed the Windows junction permission for Turbopack under `.next`.

| Check                              | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0 checkpoint                 | Four original suites, 44 tests passed before implementation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Owning and compatibility workflows | Fourteen suites, 126 tests passed. These cover [inventory and capture](../../src/features/ForecastResearch/features/EventDatasets/__tests__/MarketInventory/InventoryMarketArchives.test.js), [causal replay and bars](../../src/features/MarketData/features/MarketSnapshots/__tests__/Replay/BuildMarketSnapshot.test.js), [directional exports](../../src/features/ForecastResearch/features/EventDatasets/__tests__/MarketBenchmarks/FreezeMarketBenchmarks.test.js), [settlement comparisons](../../src/features/ForecastResearch/features/EventDatasets/__tests__/SettlementBenchmarks/CompareArchivedCheckpoints.test.js) and existing replay, spot and Kalshi capture, forecast inputs, display and settlement rules. |
| Export integrity                   | Rebuilt both pinned panels independently. Each rebuild reproduced its manifest, complete quality report and all five artifact hashes. Rehashed all written artifact bytes and checked their sizes against the manifest.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Lint and type tooling              | All 19 changed JavaScript source, command and test files passed `node --check`. The package defines no ESLint or standalone type-check command. The JavaScript project uses `jsconfig.json` aliases without `checkJs`. Next's build ran its configured TypeScript step.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Browser and data checks            | Phase 1 changes offline commands, a public-feed recording callback and pure market projection. Desktop and mobile UI checks were inapplicable. Recorder verification used isolated files and simulated feeds. The real archive was opened read-only and had no WAL, SHM or journal sidecars after verification.                                                                                                                                                                                                                                                                                                                                                                                                               |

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

| Phase 0 gate                                        | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing behavior traced                            | Browser and collector paths, source/fallback policies, immutable checkpoint and official-outcome lifecycle, API payloads, archive, UI and legacy selection are documented. [Architecture](ARCHITECTURE.md)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Reactive behavior explained from executable code    | The unshifted settlement path is anchored at the latest qualifying BRTI or Coinbase proxy. Capped, decaying flow can shift the path. The rounded-average threshold and shrinking variance generally favor a positive cushion. Displayed RSI/MACD, target-aware pattern research and activated outcome candidates have distinct roles. See `getSampleDistribution`, `getAverageDistribution`, `getAboveProbability` and `getResearchForecast`. [Settlement calculation](../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/forecast.utils.js) · [Selection](../../src/features/ForecastResearch/utils/researchForecast.utils.js) |
| Two independent responsibilities specified          | A market-only engine produces movement, uncertainty, evidence and joint paths. A one-way settlement adapter combines that frozen result with contract rules and observations. The plan includes target-mutation, contract-removal and path-conditioning tests in normal browser, replay and collector workflows. [Architecture](ARCHITECTURE.md) · [Validation](VALIDATION.md)                                                                                                                                                                                                                                                                  |
| All future phases specified against this repository | Phases 1–8 each identify deliverables, owners, dependencies, acceptance criteria and a stop. The plan preserves the incumbent and immutable archives and separates shadow evaluation from model selection and trading. [Plan](PLAN.md)                                                                                                                                                                                                                                                                                                                                                                                                          |
| Existing behavior preserved                         | The only checkout additions for this phase are the five Markdown files below. Four existing regression suites passed. No product code, tests, configuration, account history or versioned model changed.                                                                                                                                                                                                                                                                                                                                                                                                                                        |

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

**Next checkpoint, Phase 8A.2, awaits authorization.** Register actual calendar and data identities before examining new outcomes, audit eligible windows on the fixed development schedule, run the expanding fits and calibration, and lock the artifact before the untouched window. A target that lacks evidence stays closed. Settlement additionally requires verified per-market rules, exact known slots and a validated joint BRTI path distribution. After 8A.2, package 8B requires a separate fixed-version prospective cohort and explicit review of any rollout proposal. The project plan ends at Phase 8. [Phase 8 requirements](PLAN.md#phase-8--out-of-sample-evaluation-and-controlled-rollout)
