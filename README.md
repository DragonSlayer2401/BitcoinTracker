# Bitcoin tracker for Kalshi

An internal dashboard for Kalshi's **KXBTC15M Bitcoin events**, built with Next.js App Router, React, React Bootstrap, SCSS, Redux Toolkit, RTK Query, React Select, ECharts, and jStat. JavaScript/JSX throughout.

## Run locally

Use Node 24 and install dependencies with the project's package manager:

```sh
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000). On Windows, if Turbopack cannot spawn its Sass worker, run `pnpm exec next dev --webpack`. The equivalent production verification is `pnpm exec next build --webpack`.

## Reading the dashboard

In the **Bitcoin forecast** panel, **Round closes in** counts down to the selected Kalshi contract's close each second. Type in any dropdown to filter its options, then choose a match with the mouse or arrow keys and Enter.

The main panel locks the **Original round prediction** before the round starts. **Forecast details** shows the Coinbase BTC-USD price, the Kalshi target and an estimate of the Coinbase price at the round close. Round warnings compare the move against historical Coinbase prices. Kalshi publishes the official result. [Round warning policy](docs/bitcoin-forecast-v2/FEATURES.md#round-warnings)

The **Price outlook** uses completed Coinbase BTC-USD candles. Public Coinbase trades can supply the 15-second, 30-second and one-minute outlooks. The one-minute trade outlook needs three minutes of recent history. The chart identifies insufficient or stale observations for the selected horizon. [Price and pattern evidence](docs/bitcoin-forecast-v2/ARCHITECTURE.md#current-forecast-path)

Coinbase BTC-USD is the price source for live forecasts, research panels and chart model training. Kalshi supplies the contract target and publishes the official result. The journal counts rounds with an actual retained opening call. A contract can retain its published result even when its original forecast has been removed.

The [Coinbase recovery benchmark](docs/bitcoin-forecast-v2/exceptional-recovery.md) compares the latest trade with historical price moves. A separate [settlement recovery estimate](docs/bitcoin-forecast-v3/monitoring.md) uses comparable recorded checkpoints with verified outcomes. It reports insufficient evidence until enough observations exist.

**Market regime** shows how much weight the recorder gives different kinds of evidence. Open **Indicators & changes** to inspect the seven readings. Use **Overlay settings** to hide transition markers or add Supertrend (300, 2). [How the weights work and what the backtest found](docs/bitcoin-forecast-v2/market-regime.md)

**Chart evidence** shows which observations support or oppose the outlook. When the panel has room, it also displays more recorded evidence, chart patterns and measurements. Open **View chart evidence** for the full record at the selected horizon.

**Forecast journal** shows how often the predicted side traded at 85¢ or higher on Kalshi during its round. Open **View journal** to see each round, its UP or DOWN call, and its result. A recorded hit is **Right**. A completed round with complete trade history and no hit is **Wrong**. Calls still awaiting evidence are **Pending** and excluded from the percentage. [Forecast journal storage and scoring](docs/bitcoin-forecast-v2/ARCHITECTURE.md#forecast-journal)

**Model research** shows V3 collection, training, prospective results and reasons a candidate cannot go live. The recorder freezes the original inputs and compares the incumbent with a separately versioned settlement forecast. The [V3 evaluation policy and commands](docs/bitcoin-forecast-v3/README.md) supersede the [historical four-day trial](docs/bitcoin-forecast-v2/next-round-direction.md). The dashboard shows V3 progress and any experimental prediction alongside V2. [Read the post-implementation audit](docs/bitcoin-forecast-v3/audit.md) for the historical model, separate promotion trial and settlement study. Use `pnpm research:v3 audit` for read-only per-round eligibility and replay, or `pnpm research:v3 report` for model results.

- **Next round prediction** starts checking one minute before the next 15-minute round. V2 needs a supporting Coinbase chart pattern. V3 can issue an independent shadow call without one once a trained model is available. Only the active model supplies **Original round prediction**. The local server can record it with the dashboard closed. Reloading or switching contracts reads the stored prediction and its timestamp. The official target can arrive later. [Timing and evidence](docs/bitcoin-forecast-v2/ARCHITECTURE.md#immutable-round-openings)
- **Forecast details** shows the experimental [contextual analysis](docs/bitcoin-forecast-v3/contextual.md), including both directional cases, consolidation and the evidence available at each checkpoint. Use `pnpm research:context report` for training and paired comparisons. The contextual model has no automatic promotion path.
- **Forecast details** shows the countdown, Coinbase price relative to the Kalshi target, round-close estimate and timestamped monitoring. [Monitoring an issued round](docs/bitcoin-forecast-v2/ARCHITECTURE.md#monitoring-an-issued-round)

- **Bitcoin price outlook** shows direction, projected price, range, and evidence for the selected horizon using Coinbase BTC-USD.
- **Round close estimate** compares the forecast Coinbase spot price at expiry with the published Kalshi target. Modeled percentages describe Coinbase spot finishing above or below the target. The journal scores official direction using the finalized Kalshi result.
- The horizon selector initially follows the round-close estimate. A manual selection changes which independent price outlook is displayed.

The price chart displays Coinbase BTC-USD prices and matching chart markings. Use **Chart round** to inspect saved rounds. Markings retain the source that produced them. [Chart marking controls](docs/bitcoin-forecast-v2/FEATURES.md#reading-chart-markings)

Use **Chart round (local time)** to review one of the last twelve completed quarter hours. The chart shows the stored opening prediction, risk changes and official outcome when those records exist. A time-only event has a vertical marker. Historical price coverage depends on the selected feed, and a round with no recorded opening is identified in the chart. Choose **Live round** to resume following the clock. [Recorded round history](docs/bitcoin-forecast-v2/ARCHITECTURE.md#displaying-chart-markings)

## Collecting chart evidence

On Windows, the **background round recorder** saves pre-round predictions, retrieves official settlements and checks the 85¢ rule while you are signed in. It starts at sign-in and runs independently of the dashboard. The recorder and local Next server share one background timer for the same database. After sleep or shutdown, recorded predictions can still be scored from exchange history. A prediction requires observations before its round opens.

Run the command for the action you want from the project folder.

```powershell
.\scripts\windows\enable-round-recorder.ps1 -Action Enable
.\scripts\windows\enable-round-recorder.ps1 -Action Status
.\scripts\windows\enable-round-recorder.ps1 -Action Restart
.\scripts\windows\enable-round-recorder.ps1 -Action Disable
```

For a foreground session, run `pnpm forecast:record` and press Ctrl+C to stop. The recorder uses the same database and `.env.local` settings as the dashboard.

`pnpm research:collect` runs the continuous collector. It records the first observed chart issue and settlement projection or abstention per active contract minute, and separately records the verified official outcome when available. `--once` captures the current observation. `--report` reads chart collection and heartbeat counts. The collector keeps pending chart work in a separate `.chart.json` sidecar so retries can reuse the original observations.

## Forecast and data commands

To evaluate original round predictions, run `pnpm research:evaluate-rounds freeze --database LOCAL.sqlite --output NEW_SNAPSHOT.json` with Node 22.13 or newer. Copy the SHA-256 from its receipt into `pnpm research:evaluate-rounds score --snapshot NEW_SNAPSHOT.json --sha256 DIGEST`. The freeze reads a local SQLite database in one read-only transaction. Scoring uses the saved bytes and prints aggregate coverage, paired opening baselines, warning and recovery observations. Use `pnpm research:evaluate-levels PANEL` to score the first issued call per distinct price boundary on a frozen Coinbase candle panel. [Registered windows](docs/bitcoin-forecast-v2/round-evaluation-protocol.json) · [Results and replay commands](docs/bitcoin-forecast-v2/VALIDATION.md#round-forecasting-phase-h-verification)

To inspect chart annotations at a recorded cutoff, run `pnpm --silent forecast:chart --input prices.json --annotations`. Each issue includes source-matched support and resistance, detector geometry, significant indicator confirmations and projected paths when the underlying evidence exists. Each item has a stable ID, timestamps, native-axis coordinates and an explanation. The protected `GET /api/research/round-annotations?startsAt=<UTC epoch milliseconds>` endpoint provides the stored round's opening, subsequent risk changes and verified settlement. [Annotation contract and paging](docs/bitcoin-forecast-v2/FEATURES.md#chart-annotation-contract)

To inspect possible BTC price paths, run `pnpm --silent forecast:chart --input prices.json --paths --remaining-ms 473250`. Each horizon shows how far the same scenarios travel and where they end. The optional duration is in milliseconds. The 30-second summary requires finer data than Coinbase minute candles.

With `pnpm research:collect --once --paths`, the collector prints the technical boundary events and the Coinbase spot price at the close of each eligible scenario. The paths are unweighted. The historical path and settlement replay commands can still evaluate archived index-based forecasts against their original data.

Use `pnpm --silent forecast:chart --structure --input prices.json` to inspect ranges, price levels and formations in a chronological replay. The dashboard and recorder request additional Coinbase history to warm these calculations.

| Command                                                                                        | Purpose                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --silent forecast:chart`                                                                 | Fetch public Coinbase candles and trades and print a source-labeled outlook for each supported horizon.                                     |
| `pnpm --silent forecast:chart --input prices.json`                                             | Replay one receipt-dated input or a chronological array. Add `--model FILE` for eligible trained estimates.                                 |
| `pnpm research:market-foundation --help`                                                       | Build a frozen price panel and inventory from archived observations. The report includes zero-change and momentum price baselines.          |
| `pnpm research:train-chart PANEL [PANEL ...] --source coinbase-btc-usd --output NEW_DIRECTORY` | Fit a chart-only model from frozen panels. The new directory contains examples and a fit report. A qualifying fit also writes `model.json`. |
| `pnpm research:evaluate-movement PANEL --output NEW_DIRECTORY`                                 | Replay the chart heuristic on a frozen price panel. Compare it with no change and trailing momentum at identical cutoffs.                   |
| `pnpm research:evaluate-paths PANEL`                                                           | Evaluate Coinbase price paths on completed native minute candles.                                                                           |
| `pnpm spot:capture --help` and `pnpm kalshi:capture --help`                                    | Inspect the separate raw Coinbase and Kalshi capture and replay commands.                                                                   |
| `pnpm research:dataset --help`                                                                 | Build fixed-time event snapshots with separate outcome labels from recordings.                                                              |
| `pnpm research:collect --help`                                                                 | See chart collection and reporting options.                                                                                                 |

Use `--lookback-minutes 60` on the forecast CLI to match the one-hour live price history when supplying REST inputs to a model fitted on that lookback. Configure the optional server-only `CHART_FORECAST_MODEL_PATH` with a verified model from original recordings for the dashboard and collector. A trained point forecast and trained direction probabilities have separate support requirements. Other eligible horizons use the chart heuristic. Insufficient price history or unresolved direction can withhold the point forecast.

On a chart-only database, the market-foundation report marks historical snapshot tables as absent. It still builds the panel from available raw recordings. Older databases with linked decision and input snapshot rows remain readable.

The offline evaluation commands write a new local directory. Their reports give the number of forecasts issued, withheld and eligible for each comparison. The movement replay also exports formation outcomes. The settlement replay uses frozen historical probabilities when available. Earlier training and rollout commands have been retired. [Chart verification results](docs/bitcoin-forecast-v2/VALIDATION.md#subphase-e-historical-verification)

## Data access and storage

Coinbase BTC-USD is the sole live Bitcoin price feed. Public Coinbase prices and Kalshi markets, contract trades and official results require no API key. Optional server-side Kalshi credentials support authenticated contract reads. Run `pnpm kalshi:check` to check contract access. [Environment example](.env.example)

Local development uses SQLite at `data/bitcoin-research.db`. Hosted deployments can configure `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Configure `RESEARCH_API_USERNAME` and `RESEARCH_API_PASSWORD` and protect remote access with HTTPS. **Research data** exports the chart records. The protected HTTP export at `/api/research/export?type=chart` returns the original chart events. Each browser removes its retired pre-chart evidence cache when it next opens the dashboard.

Deploy as a Next.js application with server routes. For continuous chart-evidence collection, run `pnpm research:collect` on an always-on host. The Windows background recorder covers round predictions and their journal results while the laptop is awake and the user is signed in. The journal reports observed forecast accuracy on scored rounds.

## Working on the code

Start with the [repository guide](AGENTS.md) for architecture, services and testing standards. Run `pnpm test`, `pnpm format:check` and `pnpm build` for changes to executable behavior. The [V3 report](docs/bitcoin-forecast-v3/README.md) covers the current learning workflow. The [V2 project state](docs/bitcoin-forecast-v2/STATE.md) preserves earlier checkpoints.
