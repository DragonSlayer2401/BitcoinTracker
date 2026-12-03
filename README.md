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

The panel shows the round prediction and **Position guidance** for a simulated or hypothetical position, including elevated risk and expired exit quotes. The **Price outlook** gives the direction for the selected horizon. **Expected move** is the projected dollar change from the forecast's reference price. **Expected price** is the projected price at the end of that horizon.

**Chart evidence** shows which observations support or oppose the outlook. When the panel has room, it also displays more recorded evidence, chart patterns and measurements. Open **View chart evidence** for the full record at the selected horizon.

- **Next round prediction** appears with about one minute left in the current contract. It locks an UP or DOWN call for the following 15-minute round using the price trend available at issuance. At rollover, **Original round prediction** shows that same call. The local server can record it with the dashboard closed. Reloading or switching contracts reads the stored prediction and its timestamp. The official target can arrive later. [Timing and evidence](docs/bitcoin-forecast-v2/ARCHITECTURE.md#immutable-round-openings)
- **Forecast details** includes the live contract countdown, current market position, settlement estimate and **Round monitoring**. Monitoring shows how the latest price, support, resistance and formations affect the opening. It reports conditional recovery through the BRTI closing average and labels advice for a recorded simulated position or a hypothetical one-contract holding. A sale requires strong technical failure, a qualified holding value and enough executable bids after costs. Monitoring timestamps its advice and expires a sale when its quote expires. [Monitoring and limits](docs/bitcoin-forecast-v2/ARCHITECTURE.md#monitoring-an-issued-round)

- **Bitcoin price outlook** estimates the direction, terminal price and range for a selected horizon from receipt-dated BRTI prices or Coinbase BTC/USD candles. Expand the evidence to see the measured chart structure, momentum, price levels and uncertainty for that issue. Contract targets, exchange quotes and trading pressure do not enter this calculation.
- **Kalshi UP/DOWN estimate** uses the shortest price horizon covering the close, the verified contract terms and the exact BRTI seconds already observed in its closing minute. UP requires the rounded average to meet or exceed the strike. For future readings the projector assumes a shared price path. Its modeled probabilities are **uncalibrated**, including when a trained chart model supplies the terminal price. The card distinguishes a local result from the exchange's official outcome.
- The horizon selector initially follows the settlement calculation. A manual selection changes the price outlook you are inspecting. With Coinbase candles alone, a price outlook can still issue. Stale BRTI, missing elapsed closing seconds, unverified rules or an unsupported forecast for the covering horizon can each withhold the modeled odds. The dashboard gives the reason.

The price chart opens with **Price source** set to **Follow analysis**. When the engine issues evidence, the chart draws the matching BRTI or Coinbase markings automatically. Solid lines and point symbols identify observed structure. Dashed paths show possible future prices. Click a mark or choose **Inspect a marking** to pin its explanation. Open **Marking details** to see its evidence. **Overlay settings** lets you choose the evidence timeframe and turn individual layers on or off. Use **Tools** to place drawings or toggle MACD, EMA, and RSI. [Chart marking controls](docs/bitcoin-forecast-v2/FEATURES.md#reading-chart-markings)

Use **Chart round (UTC)** to review one of the last twelve completed quarter hours. The chart shows the stored opening prediction, risk changes, sale advice, fills and official outcome when those records exist. A time-only event has a vertical marker. Historical price coverage depends on the selected feed, and a round with no recorded opening is identified in the chart. Choose **Live round** to resume following the clock. [Recorded round history](docs/bitcoin-forecast-v2/ARCHITECTURE.md#displaying-chart-markings)

## Collecting evidence and paper trading

`pnpm research:collect` runs the continuous collector. It records the first observed chart issue and settlement projection or abstention per active contract minute, and separately records the verified official outcome when available. `--once` captures the current observation. `--report` reads chart collection and heartbeat counts. The collector keeps pending chart work in a separate `.chart.json` sidecar so retries can reuse the original observations.

**Research** opens the paper-trading workspace. **Setup** configures a simulated allocation and risk setting. The collector options `--paper-trading` and `--trading-advisor` enable their respective simulated workflows. `--paper-report` and `--advisor-report` read the existing accounts. New probability-based decisions use the chart settlement estimate for the same contract. Missing or stale chart odds withhold a new recommendation or entry. Quotes, fees, depth, limits and risk settings can further restrict execution. Outstanding commitments, valuations, official settlements and existing paper balances retain their accounting history. Strategy comparisons and the optional AI shadow adviser operate under the same chart-source requirement. No real orders are submitted.

## Forecast and data commands

To evaluate original round predictions, run `pnpm research:evaluate-rounds freeze --database LOCAL.sqlite --output NEW_SNAPSHOT.json` with Node 22.13 or newer. Copy the SHA-256 from its receipt into `pnpm research:evaluate-rounds score --snapshot NEW_SNAPSHOT.json --sha256 DIGEST`. The freeze reads a local SQLite database in one read-only transaction. Scoring uses the saved bytes and prints aggregate coverage, paired opening baselines, recovery observations and exit economics. Use `pnpm research:evaluate-levels PANEL` to score the first issued call per distinct price boundary on a frozen BRTI panel. [Registered windows](docs/bitcoin-forecast-v2/round-evaluation-protocol.json) · [Results and replay commands](docs/bitcoin-forecast-v2/VALIDATION.md#round-forecasting-phase-h-verification)

To inspect chart annotations at a recorded cutoff, run `pnpm --silent forecast:chart --input prices.json --annotations`. Each issue includes source-matched support and resistance, detector geometry, significant indicator confirmations and projected paths when the underlying evidence exists. Each item has a stable ID, timestamps, native-axis coordinates and an explanation. The protected `GET /api/research/round-annotations?startsAt=<UTC epoch milliseconds>` endpoint provides the stored round's opening, subsequent risk changes, exit advice, fills and verified settlement. [Annotation contract and paging](docs/bitcoin-forecast-v2/FEATURES.md#chart-annotation-contract)

To inspect possible BTC price paths, run `pnpm --silent forecast:chart --input prices.json --paths --remaining-ms 473250`. Each horizon shows how far the same scenarios travel and where they end. The optional duration is in milliseconds. The 30-second summary requires finer data than Coinbase minute candles.

With `pnpm research:collect --once --paths`, the collector also prints the technical boundary events and, for an eligible Kalshi market, a closing average and recovery history for each scenario. Continuous collection with `--paths` prints at most one such report per UTC minute. The paths are unweighted. Use `pnpm research:evaluate-paths PANEL` to compare their primary price estimates with unchanged price and momentum on a frozen BRTI recording. Add `--paths` to `pnpm research:evaluate-settlement --capture CAPTURE.jsonl` for scenario coverage and closing-average errors on finalized markets. [Phase C results](docs/bitcoin-forecast-v2/VALIDATION.md#round-forecasting-phase-c-verification)

Use `pnpm --silent forecast:chart --structure --input prices.json` to inspect observed ranges, persistent support and resistance, and formation history alongside each price issue in a chronological replay. The dashboard and collector automatically request additional same-source bars for this analysis. Coinbase minute candles can cover twelve closed hours. BRTI starts with up to four completed hours and can accumulate more while the feed runs. Missing observations limit the timeframes available. Browser sessions save structure in IndexedDB. The collector saves a compressed checkpoint for each source next to its recorder state. [Structural evidence fields](docs/bitcoin-forecast-v2/FEATURES.md#observed-structural-evidence)

| Command                                                                               | Purpose                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --silent forecast:chart`                                                        | Fetch recent public Coinbase candles and print price forecasts for ten horizons. The 15- and 30-second horizons require finer observations.                                                                                     |
| `pnpm --silent forecast:chart --input prices.json`                                    | Replay one receipt-dated input or a chronological array. Add `--model FILE` for eligible trained estimates.                                                                                                                     |
| `pnpm research:market-foundation --help`                                              | Build a frozen price panel and inventory from archived observations. The report includes zero-change and momentum price baselines.                                                                                              |
| `pnpm research:train-chart PANEL [PANEL ...] --source cf-brti --output NEW_DIRECTORY` | Fit a chart-only model from frozen panels. The new directory contains examples and a fit report. A qualifying fit also writes `model.json`.                                                                                     |
| `pnpm research:evaluate-movement PANEL --output NEW_DIRECTORY`                        | Replay the chart heuristic on a frozen price panel. Compare it with no change and trailing momentum at identical cutoffs.                                                                                                       |
| `pnpm research:evaluate-settlement --capture CAPTURE.jsonl --output NEW_DIRECTORY`    | Replay original Kalshi recordings and score chart odds against official outcomes. Repeat `--capture` to include additional recordings. Add `--archive-panel PANEL` to compare saved forecast probabilities at matching cutoffs. |
| `pnpm spot:capture --help` and `pnpm kalshi:capture --help`                           | Inspect the separate raw Coinbase and Kalshi capture and replay commands.                                                                                                                                                       |
| `pnpm research:dataset --help`                                                        | Build fixed-time event snapshots with separate outcome labels from recordings.                                                                                                                                                  |
| `pnpm research:collect --help`                                                        | See collection, simulated-account and report options.                                                                                                                                                                           |

Use `--lookback-minutes 60` on the forecast CLI to match the one-hour live price history when supplying REST inputs to a model fitted on that lookback. Configure the optional server-only `CHART_FORECAST_MODEL_PATH` with a verified model from original recordings for the dashboard and collector. A trained point forecast and trained direction probabilities have separate support requirements. Other eligible horizons use the chart heuristic. Insufficient price history or unresolved direction can withhold the point forecast.

On a chart-only database, the market-foundation report marks historical snapshot tables as absent. It still builds the panel from available raw recordings. Older databases with linked decision and input snapshot rows remain readable.

The offline evaluation commands write a new local directory. Their reports give the number of forecasts issued, withheld and eligible for each comparison. The movement replay also exports formation outcomes. The settlement replay uses frozen historical probabilities when available. Earlier training and rollout commands have been retired. [Chart verification results](docs/bitcoin-forecast-v2/VALIDATION.md#subphase-e-historical-verification)

## Data access and storage

Public Kalshi contracts, quotes, results and Coinbase prices require no API key. Official BRTI samples require entitled Kalshi access and server-only `KALSHI_API_KEY_ID` and `KALSHI_PRIVATE_KEY`. Configure the ignored `.env.local` file, run `pnpm kalshi:check` to check feed access, then restart the app and collector. See the [environment example](.env.example).

Local development uses SQLite at `data/bitcoin-research.db`. Hosted deployments can configure `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Configure `RESEARCH_API_USERNAME` and `RESEARCH_API_PASSWORD` and protect remote access with HTTPS. **Research data** exports the chart records. The protected HTTP export at `/api/research/export` also reads original historical evidence (`type=evidence`) and forecast snapshots (`type=forecasts`), including their recorded probabilities and outcomes. Existing browser archives remain in their original storage. The protected forecast-monitor reader supports an existing comparison archive at `FORECAST_V2_MONITOR_DIRECTORY`.

Deploy as a Next.js application with server routes. Continuous collection while the browser is closed requires a separate always-on collector process. The chart engine and simulated trading have functional verification. Settlement calibration, prospective accuracy and profitability remain unestablished.

## Working on the code

Start with the [repository guide](AGENTS.md) for architecture, services and testing standards. Run `pnpm test`, `pnpm format:check` and `pnpm build` for changes to executable behavior. The [forecast project state](docs/bitcoin-forecast-v2/STATE.md) identifies the current workflow and preserves earlier checkpoints.
