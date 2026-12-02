# Bitcoin tracker for Kalshi

An internal dashboard for Kalshi's **KXBTC15M Bitcoin events**, built with Next.js App Router, React, React Bootstrap, SCSS, Redux Toolkit, RTK Query, React Select, ECharts, and jStat. JavaScript/JSX throughout.

## Run locally

Use Node 24 and install dependencies with the project's package manager:

```sh
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000). On Windows, if Turbopack cannot spawn its Sass worker, run `pnpm exec next dev --webpack`. The equivalent production verification is `pnpm exec next build --webpack`.

## What it does

- Shows the chart, live forecasts, checkpoint controls, market data, forecast history and model/data controls on the main dashboard. **Research** opens the paper-trading workspace with simulated balances, position-aware guidance, performance, risk, setup and the original paper-trading results. **Setup** configures a $1–$100 allocation and conservative/balanced risk allowance, then starts or stops a local collector. The existing account's losses and history are retained.
- V2 sizes entries by cautious estimated edge, fees, liquidity and remaining risk capacity. Fresh account valuation, drawdown, correlated BTC exposure and reentry cooldowns constrain recommendations and delayed fills. There is no daily-loss entry cutoff. Partial orders fill what qualifies and cancel the remainder.
- Saved adviser reports remain readable when their frozen policy is unsupported by the current engine, including older risk-based checkpoint policies. Balances, losses and policy settings are preserved; the report explains the incompatibility and withholds current guidance. Unsupported policies cannot start new trading decisions or research trials, and report reads do not migrate them to current defaults.
- **Performance** compares three frozen entry/exit/sizing strategies with standard rules on future contracts, after fees and observed fills. A qualifying strategy can take over the same paper account; deterioration restores standard rules. Forecast-model learning remains separate. These are experiments, not proven profitability.
- Loads the actual Kalshi target and 15-minute close time. YES means the rounded final-minute BRTI average is at or above the target; equality is YES.
- Defaults to the current contract. Select an upcoming event to schedule it, even while its target is pending. Keep the page open for the scheduled start.
- Counts down to the original close time. Joining with 12 minutes left starts at 12 minutes, without extending the event.
- Shows a live estimate plus separate immutable fixed calls at any selected 12/9/6/3/1 minutes remaining. The default selection is 9 and 6 minutes. A call uses fresh data at its absolute checkpoint, with five seconds of scheduling grace; missed checkpoints are never backfilled. Valid weak and balanced estimates can publish without a confidence threshold. Previously saved calls keep their original policy.
- Optional **Auto record** starts the selected checkpoints for each newly open verified Kalshi event. Keep the browser open and the computer awake. Preferences persist; changes affect the next event, and turning Auto off prevents subsequent event starts. This does not place trades.
- Coordinates recording through one browser tab. Other tabs follow saved calls, and a waiting tab takes over when the writer closes. Automatic starts survive reloads and history clearing without recapturing the same event.
- Shows the estimated chance that a fixed call loses, plus current buying/selling pressure and market conditions.
- Models the final-minute average, including already observed benchmark readings and uncertainty in missing readings.
- Uses the full hour of BRTI history for responsive index volatility and movement features when complete; Coinbase trades remain an optional pressure input. Healthy native BRTI estimates continue through Coinbase outages.
- Displays a native Coinbase BTC/USD chart with separate candle, MACD and RSI panes, drawings, zoom and an expanded view. It reuses the existing three-hour Coinbase candle response and live ticker without additional market requests.
- Keeps the Kalshi BRTI reference price separate from the Coinbase chart. Chart indicators and drawings are visual tools; they do not change live estimates, fixed calls, model training or settlement.
- Scores forecasts only against the official finalized Kalshi result, retrying after reconnecting or reloading.
- Records real contracts at 12/9/6/3/1 minutes remaining for chronological evaluation and guarded outcome learning.
- Compares settlement-only, spot-only, futures-only and combined predictions on identical captured inputs; the continuous collector also checks replay and records future BRTI labels.

Coinbase candles, executed trades and order-book data remain market inputs. Their source is explicitly labeled. The old Coinbase forecast mode, custom targets, custom scheduling controls, and legacy research recorder have been retired.

The current Kalshi target appears as an amber line with a price label on the Coinbase chart. It is a reference strike; Kalshi still settles using the BRTI index. Completed exchange candles and the latest trade marker are distinct, with no invented intraminute candles. BRTI drawings remain stored separately from Coinbase drawings.

## Data access

For isolated append-only Coinbase BTC-USD capture, replay, status and retention, use
`pnpm spot:capture --help`. See [spot capture](docs/spot-capture.md) for commands and
data-quality limits. This command does not start the research collector.

For read-only Kalshi market, order-book and official BRTI recording, use
`pnpm kalshi:capture --help`. See [Kalshi ingestion](docs/kalshi-ingestion.md) for
record/inspect commands, entitlement, reference provenance and archive limits.

For contract event datasets and receipt-time replay, use `pnpm research:dataset --help`.
See [event datasets](docs/event-datasets.md) for fixed-horizon snapshots, separate outcome
labels, historical supplements and data-quality reports. These commands do not train models.

For the Bitcoin Forecast V2 market inventory and frozen movement and settlement baselines,
run `pnpm research:market-foundation --help`. The [Phase 1 validation record](docs/bitcoin-forecast-v2/VALIDATION.md)
includes the replay command, coverage, matched results and measurement limits.

Use `pnpm research:absorption --help` to evaluate recorded Coinbase or Bybit pressure against
the next minute's BRTI movement. The [Phase 4B validation record](docs/bitcoin-forecast-v2/VALIDATION.md#phase-4b-recorded-absorption-responses)
gives the recording inputs, UTC grid and replay command.

For offline directional forecasting and learning, run `pnpm research:directional-learning --help`.
It compares movement models with zero change and momentum on a later holdout. It also fits event
probabilities and the expected time to a hit, using a separate calibration period for each horizon.
The [movement comparison](docs/bitcoin-forecast-v2/VALIDATION.md#phase-5b-multi-date-directional-comparison)
and [event validation record](docs/bitcoin-forecast-v2/VALIDATION.md#phase-5c-event-probabilities-and-timing)
give the reproduction commands, support requirements and measured results.

Use `pnpm research:settlement-shadow --help` to compare the archived incumbent with Phase 5
holdout forecasts at the same cutoff and horizon. The offline command retains missed checkpoints
and source or model gaps. A new output directory stores the individual comparisons and their digest.

For the Phase 8 backtest, `pnpm research:backtest --protocol` prints the frozen evaluation rules.
Use `pnpm research:backtest --artifacts test-artifacts --output NEW_DIRECTORY` to reproduce the
historical evidence, or add `--benchmark` to measure offline projection latency in a separate run.
The [Phase 8 validation record](docs/bitcoin-forecast-v2/VALIDATION.md#phase-8a-historical-evidence)
identifies the required exports, measured coverage and decision.

On the dashboard, **Compare forecasts** shows the current contract position, independent BTC
movement by horizon, and both settlement estimates. **Freeze snapshot** holds one observation on
screen. **Save snapshots while open** records comparisons, including unavailable forecasts, in a
separate local archive. Reopen them in **Research data → Browse saved V2 comparisons**, look up
comparisons for a checkpoint event, or inspect the exact issue time of a saved journal call.
The incumbent supplies the dashboard's served estimate. [Phase 7 validation](docs/bitcoin-forecast-v2/VALIDATION.md#phase-7-presentation-and-monitoring)

The V2 monitor defaults to `data/forecast-v2-monitor/monitor.sqlite`. Set
`FORECAST_V2_MONITOR_DIRECTORY` to choose another directory. Hosted Vercel, Lambda and Netlify
instances require an explicitly configured durable filesystem for this archive. Research API
authentication also applies to its reads and writes.

Public Kalshi contracts, quotes, results and Coinbase inputs need no API key. The browser streams Coinbase trades and liquidity; server routes fetch market history and Kalshi data.

Official BRTI samples require server-only `KALSHI_API_KEY_ID` and `KALSHI_PRIVATE_KEY`, plus Kalshi's benchmark entitlement. See [.env.example](.env.example). Without entitled access, probabilities use a clearly labeled Coinbase proxy and additional index uncertainty. The proxy cannot determine settlement.

Enter the production Key ID and the full downloaded private key in the ignored `.env.local` file. Run `pnpm kalshi:check` to verify fresh BRTI access, then restart the development server and any running collector. The check prints only the feed status and safe guidance; it does not write research records.

The benchmark API documentation does not publish an entitlement price. Confirm any access charge and distribution terms with Kalshi. Existing entitled access supplies the required hour of BRTI history, with no additional subscription needed by this implementation.

## Reliability and learning

The settlement model is experimental. Passing implementation tests is not evidence of predictive accuracy. The proxy uncertainty floor is an explicit engineering assumption, not a fitted error estimate.

Candidates train on earlier real Kalshi outcomes, calibrate and test on separate later events, and must pass prospective comparisons before activation. All checkpoints from one event are grouped so repeated observations cannot inflate the independent sample count. Benchmarks include the current-side rule and contemporaneous Kalshi quotes where available. Training never rewrites captured calls.

Baseline v2 and learned v2 record their price and history sources. BRTI results qualify BRTI models; older model generations and proxy history do not substitute for new prospective evidence. Existing v1 forecasts retain their original probabilities and outcomes.

## Storage and deployment

Local development defaults to SQLite at `data/bitcoin-research.db`. Hosted/serverless deployments can use `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Configure `RESEARCH_API_USERNAME` and `RESEARCH_API_PASSWORD` plus HTTPS/access controls for access beyond localhost.

The Kalshi-only migration removes old non-Kalshi research, forecast snapshots, and model artifacts. Browser startup clears old journal records, schedules and pending uploads before sync resumes. Kalshi records are retained. An already-open old tab may request a reload to clear its previous in-memory state.

Deploy as a Next.js application with serverless route support. Continuous collection while the browser is closed requires a separate always-on process; a serverless request cannot own a permanent WebSocket.

```sh
pnpm test
pnpm format:check
pnpm build
pnpm research:collect --once
pnpm research:collect --report
```

No deployment or trading execution is included.

## Working on the code

Start with [AGENTS.md](AGENTS.md) for repository rules and documentation routing. Documentation under
`docs/` is being rebuilt in reviewed phases.

See [Bot implementation status](docs/BOT_IMPLEMENTATION_STATUS.md) for the current phase and Phase 1 audit,
observed checks, existing capabilities, and remaining acceptance evidence.

For the planned forecast redesign, use [Prediction redesign phases](docs/prediction-redesign-phases.md).
Forecast R1–R6 provide separate implementation prompts, visible deliverables and review checkpoints.
They are independent of the bot implementation phase numbering.
