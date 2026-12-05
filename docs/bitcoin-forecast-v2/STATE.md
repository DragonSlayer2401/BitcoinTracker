# Bitcoin Forecast V2 project state

Live predictions, round monitoring and price history use Coinbase BTC-USD. The exchange provides the official contract result. The dated checkpoints below describe the code and measurements at the time of each study. [Current round monitoring](ARCHITECTURE.md#monitoring-an-issued-round)

## Current operating state

The dashboard and collector use Coinbase BTC-USD for the chart and the projected price at the contract close. A qualifying model trained on original Coinbase recordings can supply a price forecast. The chart heuristic covers other supported setups. Missing or stale Coinbase evidence can withhold the estimate. Modeled spot probabilities are uncalibrated. Kalshi publishes the final outcome. [Current architecture](ARCHITECTURE.md#current-forecast-path)

The opening recorder issues a direction in the minute before each quarter-hour from native Coinbase candles or eligible Coinbase trades. It stores the technical evidence and decision together. The verified Kalshi reference can arrive later. A missing or late forecast stays missing in the journal. The monitor compares a fresh BTC-USD trade with historical Coinbase candle closes. The exchange grades the finished contract. [Round issuer](../../src/services/research/openingRound) · [Monitoring](exceptional-recovery.md) · [Forecast journal](../../src/services/research/forecastJournal)

## Round forecasting Phase H checkpoint

The evaluation freezes the UTC schedule and compares each original call with independently verified outcomes. It keeps unissued rounds in the denominator and measures data coverage separately from accuracy. Previously reported mixed-source scores do not measure the current Coinbase model. The development and forward cohorts are separate. [Evaluation protocol](round-evaluation-protocol.json) · [Validation](VALIDATION.md#round-forecasting-phase-h-verification)

## Round forecasting Phase G checkpoint

On December 2, 2026 the dashboard connected engine annotations to the price chart. The default view follows the source of analysis and draws eligible markings automatically. Users can inspect a formation, price level, projection or recorded event from the chart or its keyboard-accessible selector. A completed round retains its own original issue and chronology. Coverage depends on recorded round evidence and available price observations. [Chart workflow](FEATURES.md#reading-chart-markings) · [Architecture](ARCHITECTURE.md#displaying-chart-markings) · [Verification](VALIDATION.md#round-forecasting-phase-g-verification)

The [dashboard](../../src/app/_dashboard/TradingDashboard.jsx) supplies market and saved round evidence. [MarketData](../../src/features/MarketData/MarketData.jsx) selects the price series and separates historical prices from the live feed. [PriceChart](../../src/features/MarketData/features/PriceChart) owns display options, native-axis geometry, evidence selection and the detail panel. [RoundForecast](../../src/features/Forecasting/features/RoundForecast) owns the chart round selector and its read lifecycle. The [round history client](../../src/services/research/roundAnnotations/roundAnnotations.client.service.js) reads complete server vintages.

## Round forecasting Phase F checkpoint

On December 2, 2026 the live forecast hook, chart CLI and protected round-history endpoint gained a shared annotation contract. It preserves the detector's actual coordinates, the time they became visible, the source and timeframe, and the distinction between observed prices and projections. Recorded openings, call status changes and official outcomes retain separate identities. [Architecture](ARCHITECTURE.md#chart-annotation-infrastructure) · [Contract and paging](FEATURES.md#chart-annotation-contract) · [Verification](VALIDATION.md#round-forecasting-phase-f-verification)

- [ChartAnnotations](../../src/features/Forecasting/features/ChartAnnotations) owns the contract and deltas in `chartAnnotationContract.utils.js`, the `marketChartAnnotations` and `roundChartAnnotations` entry points and the `structureAnnotations`, `patternAnnotations`, `momentumAnnotations`, `forecastAnnotations` and `roundAnnotations` adapters. Its tests exercise geometry, indicator panels, revisions, source switches, stored rounds and chronological archive replay.

- [TechnicalForecast](../../src/features/Forecasting/features/TechnicalForecast/utils) owns the optional detector details in `chartForecast.utils.js`, chart confirmation and hypothesis attribution in `chartConfirmation.utils.js` and `chartHypothesis.utils.js`, original pattern anchors in `chartPatterns.utils.js` and retained zone-event publication clocks in `structureZoneSession.utils.js`. Older checkpoints can still supply the evidence they retained.

## Round forecasting Phase E checkpoint

The monitor records the original forecast, observation time, publication time, Coinbase evidence, and any verified Kalshi outcome available then. History can retain an observed Coinbase price or exchange outcome when the forecast that formerly occupied its quarter-hour has been removed. Those rows carry no issued warning.

## Round forecasting Phase D checkpoint

The opening issuer is shared by the collector, local recorder and dashboard. Two workers observing the same round can see only the first stored issue. The next-round decision uses the inputs available at issuance. [Opening decision tests](../../src/features/Forecasting/features/RoundForecast/__tests__/OpeningDecision) · [Concurrent writer tests](../../src/features/ForecastResearch/features/ResearchData/__tests__/RoundOpenings)

## Round forecasting Phase B checkpoint

**December 1, 2026 · Persistent technical structure.** The live application and collector track the observed range, support and resistance, pattern lifecycles and their evidence for a source and timeframe. A zone can survive the eviction of its seed candle, change role after a break and retest, or be reclaimed. A pattern retains its original anchors after later geometry changes and can complete its issued objective. Source-specific checkpoints support restart. The CLI exposes this evidence with `pnpm forecast:chart --structure`. [Current architecture](ARCHITECTURE.md#persistent-technical-structure) · [Plan](PLAN.md#round-based-forecasting-refactor) · [Feature register](FEATURES.md)

## Round forecasting Phase A checkpoint

The round calendar uses consecutive UTC quarter-hours. Source event time, arrival time and forecast publication time serve different purposes in replay. Historical calls and observations are eligible only once their respective clocks have passed.

## Earlier engineering checkpoints

The chart engine tracks price levels, break-and-retest events, swings, developing patterns and multi-timeframe structure. Observed chart evidence has its own cutoff, separate from the eventual outcome. The chart and indicator tests cover mirrored patterns, late data, flat prices and missing volume. [Chart tests](../../src/features/Forecasting/features/TechnicalForecast/__tests__)

- **Indicators.** [Technical indicators](../../src/features/Forecasting/features/TechnicalForecast/utils/technicalIndicators.utils.js) consumes the private vetted bar history, which now carries measured volume. [Price kernels](../../src/utils/priceIndicators.utils.js) supply identical EMA, RSI and MACD arithmetic to research and PriceChart. The indicator tests include warmup, numerical parity, flat/zero denominators, four RSI divergences and delayed receipt of an earlier RSI input.

- **Pressure.** Market pressure (`marketPressure.utils.js`) selects the source stream. Its trade windows (`pressureTape.utils.js`), liquidity measurements (`pressureLiquidity.utils.js`) and venue comparisons (`pressureAgreement.utils.js`) preserve coverage, clocks and units. The [Coinbase](../../src/services/coinbase/stream/coinbaseTrades.service.js) and [Bybit](../../src/services/derivatives/derivativesMarket.service.js) in-memory adapters accept extended diagnostic windows on opt-in.

- **Chart confirmation.** The tracker (`confirmation.utils.js`) and evidence policy (`confirmationEvidence.utils.js`) assess the original Phase 2 regimes and Phase 3 formation IDs. Support, contradiction, invalidation levels, abstention and grouped evidence remain inspectable beside the raw chart, indicator and pressure outputs.

An earlier study of trade pressure added checks for tied Bybit trade timestamps and rejected frames. On December 1 the Coinbase execution archive supplied 12 eligible windows out of 12 in the reported venue check. That small tape sample establishes ingestion coverage only. [Historical validation](VALIDATION.md#recorded-venue-coverage)

## Phase 8B controlled rollout

The December 1 decision retained the incumbent. The preceding registered evaluation lacked eligible paired validation evidence for promotion. A future change of model requires fresh chronological evidence and the declared evaluation gates.
