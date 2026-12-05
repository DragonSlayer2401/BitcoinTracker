# Refactor Cryptocurrency Prediction Engine — Round-Based Forecasting, Price Structure, Position Management, and Visual Technical Analysis

The current product uses Coinbase BTC-USD to monitor the original call and estimate its risk at the close. Kalshi publishes the official result. The specification below records earlier requirements, including retired position management, simulated trades and priced exit evaluation. [Current round warnings](FEATURES.md#round-warnings)

## 1. Fundamental objective

Use Astra with Ultra reasoning and act as a senior quantitative software engineer, technical analysis specialist, and software architect.

Refactor the existing cryptocurrency prediction engine to behave more like an experienced technical trader rather than a continuously updating market sentiment indicator.

The current implementation is excessively reactive. It frequently switches between Bullish, Bearish, Neutral, and Conflicting within seconds as new candles appear or technical indicators fluctuate.

This is fundamentally different from what I want.

The intended behavior is:

1. With about one minute left in the current round, analyze the available price trend and predict UP or DOWN for the next 15-minute round.
2. Identify the market structure, relevant chart formations, expected price movement, support, resistance, and potential trading range.
3. Lock the original prediction.
4. Monitor whether the original prediction remains viable throughout the round.
5. Recommend holding through ordinary market fluctuations.
6. Recommend selling early only when exceptionally strong evidence indicates that the original prediction is likely to fail, recovery before settlement is highly unlikely, and selling is economically preferable to holding.
7. Visually annotate the application's candlestick chart to explain the technical reasoning behind predictions and position recommendations.

The system should teach the user how it analyzes charts through accurate visual explanations.

This is a forecasting and position-management engine, not a continuously changing technical sentiment indicator.

These requirements supersede previous project instructions that conflict with this objective.

---

# 2. Non-negotiable architectural requirements

Maintain distinct responsibilities for:

- Market data ingestion.
- Market structure analysis.
- Support and resistance tracking.
- Chart pattern recognition.
- Technical indicator analysis.
- Future price path forecasting.
- Initial round prediction.
- Original thesis monitoring.
- Breakout and recovery probability estimation.
- Settlement probability calculation.
- Position management.
- Chart annotation generation.

Do not conflate these responsibilities.

The independent directional forecasting engine must not receive:

- The contract target price.
- Distance from the contract target.
- The currently winning contract side.
- Kalshi market prices.
- Kalshi market probabilities.
- Existing settlement outcome probabilities.

The independent engine must predict cryptocurrency price movement without knowing which contract outcome benefits from that movement.

Only the settlement and position-management layers may consume relevant contract-specific information. Executable contract prices and fees may be used to assess exit economics, but never to determine the independent price forecast.

Do not reintroduce or retain obsolete legacy prediction engines, pressure-based fallbacks, or pressure-based directional adjustments.

Remove remaining obsolete legacy forecasting code rather than maintaining competing active implementations.

Preserve useful historical research records, market data infrastructure, technical analysis functionality, volatility calculations, and verified Kalshi contract settlement terms.

Maintain cryptocurrency-agnostic architecture wherever practical.

---

# 3. Implement persistent support and resistance analysis

Support and resistance should become foundational components of the prediction engine.

The system must identify where price consistently peaks, where it consistently finds support, and whether those boundaries are likely to remain intact.

## Level discovery

Detect support and resistance using:

- Confirmed swing highs and lows.
- Repeated price rejection.
- Repeated price bounces.
- Historical consolidation boundaries.
- Price action clusters.
- Candle wick rejection.
- Candle closing behavior.
- Trendline interactions.
- Previous breakout and breakdown levels.
- Support-to-resistance transitions.
- Resistance-to-support transitions.
- Multi-timeframe price structure.

Treat support and resistance as price zones rather than unrealistically precise fixed prices.

Use volatility-normalized tolerances.

## Level persistence

Each detected zone must maintain:

- Stable identifier.
- Upper and lower price boundaries.
- Formation timestamp.
- Relevant timeframe.
- Original structural anchors.
- Number of distinct tests.
- Number of successful rejections or bounces.
- Typical rejection magnitude.
- Time between tests.
- Latest interaction.
- Structural significance.
- Current lifecycle state.
- Evidence of strengthening or deterioration.
- Breakout history.
- Retest history.
- Expiration or invalidation conditions.

Do not rediscover and replace the same support or resistance zone every time a new candle arrives.

Reconcile new detections with existing zones.

Do not count several adjacent candles interacting with the same level as several independent successful tests.

## Level strength

Evaluate level reliability using:

- Number of distinct historical interactions.
- Magnitude of previous reactions.
- Recency of interactions.
- Candle close behavior.
- Relative volume.
- Rejection consistency.
- Changes in bounce magnitude.
- Increasing or decreasing proximity between successive tests.
- Higher lows approaching resistance.
- Lower highs approaching support.
- Failed attempts to break a level.
- Successful or unsuccessful retests.
- Broader market structure.

Do not assume that more touches automatically make a level stronger.

Repeated testing can indicate either established support/resistance or increasing pressure toward a breakout. Evaluate which interpretation is supported by the developing price structure.

Geometric level quality must not be represented as a calibrated breakout probability without historical validation.

---

# 4. Implement price range and boundary forecasting

The engine should determine where price is likely to travel during the upcoming round.

Generate:

- Expected trading range.
- Relevant upper price boundaries.
- Relevant lower price boundaries.
- Expected price trajectory or scenario distribution.
- Expected settlement displacement.
- Potential breakout directions.
- Potential reversal locations.
- Relevant support and resistance objectives.
- Forecast uncertainty.

Distinguish between:

- Current observed trading range.
- Structurally identified support and resistance.
- Forecasted future trading range.
- Traditional chart pattern objectives.
- Statistically estimated forecast intervals.

These are related but different concepts.

Do not assume that price will remain inside its existing range.

Evaluate multiple potential developments:

- Continued range-bound movement.
- Bullish breakout.
- Bearish breakdown.
- False breakout.
- Failed breakdown.
- Trend continuation.
- Trend reversal.
- Breakout followed by a retest.
- Breakout followed by a return into the original range.

Estimate the likelihood, magnitude, timing, and uncertainty of these scenarios where supported by available data.

Do not reduce forecasting to determining whether the latest candle is bullish or bearish.

## Example

Suppose Bitcoin has repeatedly:

- Peaked near $100,080.
- Bounced near $100,035.
- Remained above a contract target of $100,000.

The independent technical engine should recognize the established trading range without knowing the contract target.

The settlement and monitoring engines should then recognize that the established lower boundary remains above the contract target.

Ordinary bearish candles within this range should not automatically cause an early exit.

However, if support breaks, recovery attempts fail, and a new bearish structure develops, reassess whether the original prediction remains viable.

These prices are illustrative and must not be hardcoded.

---

# 5. Preserve and improve chart pattern recognition

Maintain all useful existing chart pattern detectors.

## Continuation formations

- Bull flags.
- Bear flags.
- Bullish and bearish pennants.
- Ascending triangles.
- Descending triangles.
- Rising and falling channels.

## Reversal formations

- Double tops.
- Double bottoms.
- Triple tops.
- Triple bottoms.
- Head and shoulders.
- Inverse head and shoulders.
- Rising wedges.
- Falling wedges.
- Failed continuation formations.

## Consolidation formations

- Rectangles.
- Symmetrical triangles.
- Converging trendlines.
- Volatility compression.
- Narrowing channels.

Do not assign an unconditional bullish or bearish bias to neutral formations.

## Price action and candlestick formations

- Bullish and bearish engulfing.
- Hammers.
- Shooting stars.
- Morning and evening stars.
- Rejection candles.
- Inside and outside bars.
- Break of structure.
- Change of character.
- Failed breakouts.
- Failed breakdowns.
- Support and resistance retests.

## Persistent pattern lifecycle

Patterns must maintain stable identities and progress through appropriate states:

- Emerging.
- Developing.
- Formed.
- Confirmed.
- Completed.
- Failed.
- Invalidated.
- Expired.

New candles should update existing formations rather than repeatedly replace them.

Maintain competing patterns across timeframes where appropriate.

An existing pattern should not disappear merely because another pattern receives a marginally higher geometric score.

Track:

- Original anchor points.
- Formation boundaries.
- Detection timestamp.
- Confirmation level.
- Invalidation level.
- Pattern objective.
- Expected completion timing.
- Supporting and contradictory evidence.
- Development history.

Detect developing formations before full breakout confirmation when sufficient geometric evidence exists.

However, do not treat an incomplete pattern as guaranteed to complete.

---

# 6. Use technical indicators as contextual confirmation

Preserve and meaningfully utilize:

- RSI and divergence.
- MACD and MACD histogram.
- Awesome Oscillator.
- Know Sure Thing.
- DMI and ADX.
- EMA slopes and separation.
- VWAP.
- Bollinger Bands and Bandwidth.
- ATR.
- Realized volatility.
- Ordinary candle volume.
- Relative volume.
- On-balance volume.

Technical indicators should help evaluate price structure and future scenarios rather than independently dictate the primary round prediction.

Analyze:

- Indicator progression.
- Momentum acceleration and deterioration.
- Divergence.
- Persistence.
- Rate of change.
- Relationship to support and resistance.
- Relationship to developing patterns.
- Multi-timeframe alignment.

For example, declining RSI during an ordinary retracement toward strong support should not automatically produce a bearish round prediction or sell recommendation.

Distinguish between:

- Temporary retracement.
- Normal movement inside a trading range.
- Trend exhaustion.
- Genuine structural deterioration.
- Emerging reversal.
- Confirmed reversal.

Avoid treating correlated indicators as independent votes.

Do not require every indicator to agree before a prediction can be issued.

Conflicting present-time indicators may coexist with a meaningful future forecast.

---

# 7. Implement breakout and breakdown forecasting

Develop a dedicated component that evaluates the likelihood of price escaping an established trading range.

For each relevant price boundary, evaluate:

- Probability of reaching the boundary.
- Probability of touching the boundary.
- Probability of breaking through the boundary.
- Probability of maintaining movement beyond the boundary.
- Probability of a false breakout.
- Probability of returning into the previous range.
- Potential movement magnitude after a breakout.
- Estimated time to reach relevant price levels.

Use:

- Existing market structure.
- Pattern geometry.
- Changes in rejection magnitude.
- Trendline convergence.
- Price compression.
- Volatility contraction and expansion.
- Candle closing behavior.
- Relative volume.
- Momentum divergence.
- Historical behavior of comparable formations, when available.

Distinguish temporary wick penetration from meaningful structural breaks.

Where justified, use breakout confirmation conditions that account for candle closes, volatility-adjusted displacement, subsequent price behavior, and retests.

Do not impose universal confirmation requirements that are inappropriate for short-duration forecasts.

Do not treat every support or resistance break as permanent.

Forecast alternative scenarios and the possibility of recovery.

---

# 8. Implement genuine future price forecasting

The engine must forecast future market behavior rather than classify current conditions.

Support relevant horizons such as:

- 30 seconds.
- 1 minute.
- 3 minutes.
- 5 minutes.
- 10 minutes.
- 15 minutes.
- Remaining time until settlement.

For each forecast, produce appropriate outputs:

- Expected price displacement.
- Expected future price.
- Forecast range.
- Primary directional hypothesis.
- Alternative price scenarios.
- Potential price objectives.
- Potential invalidation levels.
- Estimated timing.
- Forecast uncertainty.
- Forecast methodology.

Use statistically coherent price paths or scenario distributions where available.

Do not independently generate disconnected future price estimates and pretend that they constitute a coherent price trajectory.

Account for temporal dependence when projecting the Coinbase price at the close.

## Trained forecasting

Where compatible training data exists, learn relationships between:

- Chart formations.
- Support and resistance behavior.
- Market structure.
- Momentum progression.
- Breakout behavior.
- Future price displacement.
- Future volatility.
- Time to relevant levels.
- Pattern completion.
- Pattern failure.
- Recovery behavior.

Use chronological out-of-sample evaluation.

Do not artificially inflate chart pattern weights just because this is intended to be a chart-led model.

## Untrained forecasting

The application must remain capable of performing technical analysis and generating provisional directional forecasts without requiring the user to manually run the research collection tool, provided sufficient recent candle history is available.

Automatically obtain necessary candle history where supported.

When no compatible trained model exists:

- Generate chart-based directional hypotheses.
- Identify meaningful price objectives.
- Evaluate likely technical scenarios.
- Produce provisional ranges based on documented assumptions.
- Report uncertainty and conflicting evidence.

Clearly label these results as heuristic and unvalidated.

Do not fabricate calibrated probabilities.

Do not silently fall back to legacy forecasting algorithms.

If there is insufficient evidence to produce a meaningful forecast, report that limitation.

---

# 9. Implement immutable initial round predictions

Begin issuing the next 15-minute round's authoritative prediction when the current round has one minute left. Retry while that minute remains if price data are still arriving.

Use only market data that was actually available at the prediction timestamp.

Analyze the candle history preceding the round, including relevant higher-timeframe context.

Do not use incomplete future candles, retroactively confirmed swing points, or subsequent round information.

Issue the directional prediction using the available trend before the round opens. Record the actual issuance time. Attach the official reference separately when it becomes available.

The independent technical engine should forecast price movement throughout the upcoming round.

The settlement engine uses verified contract terms for subsequent settlement estimates.

Record an immutable initial prediction containing:

- Round identifier.
- Prediction timestamp.
- Round settlement timestamp.
- Originally predicted side, either UP or DOWN.
- Entry-time technical outlook.
- Expected settlement displacement.
- Expected settlement value where available.
- Forecast uncertainty.
- Primary technical thesis.
- Supporting chart patterns.
- Relevant support zones.
- Relevant resistance zones.
- Expected trading range.
- Potential price objectives.
- Alternative scenarios.
- Structural invalidation conditions.
- Forecast methodology.
- Model version.
- Data quality.

Once the initial round prediction is issued, never overwrite it.

Do not replace an original UP prediction with Bullish, Neutral, Conflicting, or DOWN as live conditions fluctuate.

Record subsequent forecasts and monitoring assessments separately.

---

# 10. Transition into thesis-monitoring mode

After the original round prediction is issued, the primary task becomes evaluating its continued viability.

Continue collecting and analyzing market data, but stop treating every incoming candle as an opportunity to replace the original prediction.

Monitor:

- Original technical thesis.
- Original chart patterns.
- Relevant support and resistance.
- Original expected trading range.
- Whether price is progressing toward its objectives.
- Whether ordinary retracements remain structurally acceptable.
- Whether significant boundaries are deteriorating.
- Whether the original pattern has become invalidated.
- Whether new opposing structures are developing.
- Whether opposing structures have become confirmed.
- Whether enough time remains for the original prediction to succeed.

Maintain the original prediction during ordinary fluctuations.

Examples that must not independently trigger an exit:

- One opposing candle.
- Temporary declining momentum.
- Conflicting technical indicators.
- An emerging opposing pattern.
- A temporary movement beyond the contract target.
- A temporary change in the live favored outcome.
- A minor decrease in forecast confidence.
- Normal movement between support and resistance.

These developments may affect the risk assessment and updated settlement forecast.

They must not automatically replace the original prediction or position recommendation.

Maintain immediate responsiveness to material structural changes.

Do not artificially delay recognition of genuine reversals through arbitrary cooldown periods or mandatory holding periods.

---

# 11. Implement flip probability and recovery forecasting

This is a critical feature.

The engine must evaluate not only whether price might move against the original prediction, but also whether it can recover sufficiently before settlement.

Distinguish between:

- Probability of price crossing the contract target.
- Probability of price crossing and remaining beyond the target.
- Probability of breaking an important technical boundary.
- Probability of returning into an established trading range.
- Probability of recovering after a temporary adverse movement.
- Probability of the original prediction winning at official settlement.

For an original UP prediction, evaluate scenarios including:

- Price remains above the target.
- Price temporarily crosses below the target and recovers.
- Price crosses below the target and fails to recover.
- Price breaks support but subsequently reclaims it.
- Price develops a sustained bearish trend.
- Price approaches settlement while below the target.

Implement mirrored behavior for original DOWN predictions.

Use the independent price path forecasts to estimate these events within the remaining round duration.

Account for:

- Distance from relevant technical boundaries.
- Distance from the settlement target within the settlement layer.
- Remaining time.
- Expected remaining movement.
- Current volatility.
- Forecast uncertainty.
- Nearby support and resistance.
- Failed recovery attempts.
- Developing opposing patterns.
- Historical breakout and recovery behavior.
- Published Kalshi settlement rules.
- Already observed settlement-window readings.

Estimate the timing distribution of potential recoveries rather than merely checking whether a recovery is physically possible.

Do not assume that recovery is impossible unless it is actually mathematically impossible under the applicable settlement rules.

Low recovery probability and absolute impossibility are different concepts.

---

# 12. Implement conservative position management

Maintain the following position states:

- WAIT / PASS.
- HOLD UP.
- HOLD DOWN.
- HOLD — ELEVATED RISK.
- SELL UP.
- SELL DOWN.
- EXITED.
- SETTLED.

A prediction alone does not establish that a position was purchased. Distinguish hypothetical recommendations from actual position state where relevant.

The default behavior for an existing position should be to maintain the originally predicted side while it remains sufficiently viable.

Do not continuously recommend purchasing whichever side is currently favored.

## Early-exit requirements

An early exit should generally require a meaningful combination of:

- Original technical thesis deterioration or invalidation.
- Significant opposing price structure.
- Material breakout or breakdown evidence.
- Failed recovery or reclaim attempts.
- Unfavorable expected remaining price movement.
- Low probability of sufficient recovery before settlement.
- Low probability of the originally predicted outcome winning.
- Executable exit value that is preferable to the expected remaining settlement value, accounting for applicable fees and uncertainty.

Do not mechanically require every condition if other reliable evidence establishes an exceptionally strong exit case.

Do not recommend selling solely because the opposing outcome temporarily becomes more probable.

Do not assume that selling is always economically appropriate merely because the position is likely to lose.

Compare the available net exit proceeds with the expected value of continuing to hold.

If executable price or fee information is unavailable, report technical exit risk separately rather than claiming that selling is economically optimal.

Use configurable, conservative exit criteria and validate them historically.

Do not fabricate confidence or arbitrarily hardcode a 95% probability to represent certainty.

Once an exit occurs, do not automatically recommend entering the opposing position.

Preserve the original round prediction regardless of whether the position was exited.

Keep all execution behavior unchanged unless separately authorized.

---

# 13. Implement visual chart annotations

This is a mandatory feature, not an optional enhancement.

I want the application to visually explain its technical analysis so users can learn how chart formations, support, resistance, momentum, and price structure contribute to predictions.

Inspect the existing candlestick chart implementation and extend its existing charting library where practical.

Do not replace the charting library unnecessarily.

Create a dedicated annotation layer driven by structured output from the actual technical analysis engine.

Do not generate decorative annotations that are disconnected from the forecasting logic.

## A. Support and resistance overlays

Display:

- Horizontal support lines or shaded zones.
- Horizontal resistance lines or shaded zones.
- Repeated support bounce markers.
- Repeated resistance rejection markers.
- Number of distinct historical tests.
- Support or resistance strength classification.
- Broken levels.
- Retested levels.
- Support-to-resistance transitions.
- Resistance-to-support transitions.

Make the boundaries visually distinguishable from the contract target price.

When hovering over or selecting a zone, explain:

- Why the zone exists.
- Which candles established it.
- How many distinct interactions have occurred.
- Whether reactions are strengthening or weakening.
- Whether the zone contributes to the active forecast.
- What would invalidate the zone.

## B. Chart pattern overlays

Draw the actual geometry used by the pattern detectors.

Examples:

### Bull and bear flags

- Flagpole.
- Upper flag trendline.
- Lower flag trendline.
- Consolidation channel.
- Breakout or breakdown level.
- Invalidation level.
- Potential measured-move objective.

### Triangles

- Upper trendline.
- Lower trendline.
- Convergence region.
- Structural anchor points.
- Potential breakout directions.
- Confirmation levels.

### Double tops and bottoms

- Both peaks or troughs.
- Neckline.
- Peak or trough similarity.
- Invalidation level.
- Potential measured-move objective.

### Head and shoulders formations

- Left shoulder.
- Head.
- Right shoulder.
- Neckline.
- Confirmation level.
- Invalidation level.
- Potential measured-move objective.

### Rectangles and consolidation

- Upper range boundary.
- Lower range boundary.
- Relevant price interactions.
- Potential breakout levels.

Draw lines using the actual timestamps and price values of detected structural anchors.

Do not approximate geometry using arbitrary pixel coordinates unrelated to market data.

## C. Market structure markers

Add unobtrusive symbols and labels for:

- HH — Higher High.
- HL — Higher Low.
- LH — Lower High.
- LL — Lower Low.
- BOS — Break of Structure.
- CHoCH — Change of Character.
- Support bounce.
- Resistance rejection.
- Breakout.
- Breakdown.
- Failed breakout.
- Failed breakdown.
- Successful retest.
- Failed retest.

Differentiate provisional swing points from confirmed swing points.

Only show historical annotations as known at the time they became observable.

Do not backdate detections in replay mode to make the system appear more predictive than it was.

## D. Momentum and divergence annotations

Where relevant, visually identify:

- Bullish RSI divergence.
- Bearish RSI divergence.
- Hidden divergence.
- Momentum exhaustion.
- Significant MACD transitions.
- Volume confirmation.

When divergence involves an indicator panel, connect corresponding price and indicator swing points if the existing chart supports it.

Otherwise provide synchronized markers or a clearly associated explanation.

Avoid annotating every minor indicator fluctuation.

Prioritize evidence that materially contributes to an active forecasting thesis.

## E. Forecast overlays

Display:

- Expected future price trajectory or scenario paths.
- Forecast uncertainty range.
- Expected future trading range.
- Potential price objectives.
- Relevant invalidation boundaries.
- Forecast issuance timestamp.
- Forecast target timestamp.
- Original round prediction marker.
- Early-exit recommendation marker where applicable.

Clearly distinguish:

- Observed historical price.
- Predicted future movement.
- Traditional measured-move objectives.
- Forecast uncertainty.
- Alternative scenarios.

Use dashed lines or another distinguishable visual treatment for speculative future price paths.

Do not render forecasted candles as though they have already occurred.

Do not label heuristic ranges as statistically calibrated prediction intervals.

## F. Round prediction and exit annotations

Mark the chart at the exact time the original prediction was issued.

Display a label such as:

- ROUND START — UP.
- ROUND START — DOWN.

If the model recommends an early exit, add a separate marker such as:

- SELL UP — SUPPORT FAILURE.
- SELL DOWN — RESISTANCE BREAK.

Show the technical reason behind the exit.

Preserve the original entry prediction marker even after an early exit.

When reviewing completed rounds, show the original prediction, any risk transitions, exit recommendations, and eventual settlement result.

## G. Educational interactions

When a user selects a chart pattern or annotated level, display an explanation containing:

- Pattern or level name.
- Relevant timeframe.
- Current lifecycle state.
- Why the formation was detected.
- Which candles and swing points define it.
- What movement it traditionally suggests.
- What supporting evidence exists.
- What contradictory evidence exists.
- What would confirm the formation.
- What would invalidate it.
- Potential price objectives.
- How it contributes to the current prediction.
- Whether its predictive reliability has been historically validated.

For example:

Double Top — Developing

Bitcoin has reached approximately the same resistance zone twice. The second peak shows weaker upward momentum. A break below the neckline would strengthen the bearish reversal thesis. A sustained move above the resistance zone would invalidate it.

Do not present traditional pattern interpretations as guaranteed outcomes.

Generate explanations from structured detector output and actual forecasting evidence rather than inventing reasoning afterward.

## H. Chart overlay controls

Provide independent visibility controls for:

- Support and resistance.
- Chart patterns.
- Market structure.
- Trendlines and channels.
- Momentum divergence.
- Forecast paths.
- Forecast ranges.
- Entry and exit markers.
- Invalidation levels.
- Historical or completed patterns.

Allow users to select relevant timeframes.

Prioritize patterns actually influencing the active round prediction.

Use sensible default visibility to avoid overwhelming the chart.

Preserve annotations during zooming, panning, chart resizing, timeframe changes, and live candle updates.

Do not recreate annotations unnecessarily every time new market data arrives.

Use stable annotation identifiers and incremental updates where supported.

Ensure annotations are understandable through text labels, symbols, and line styles rather than relying solely on color.

---

# 14. Implement structured annotation data contracts

The backend or analysis engine should expose structured chart annotation objects rather than requiring the frontend to independently infer chart patterns.

Adapt types to the existing project architecture.

Annotation data should include relevant fields such as:

- Annotation identifier.
- Associated pattern or level identifier.
- Annotation type.
- Source timeframe.
- Price coordinates.
- Timestamp coordinates.
- Detection availability timestamp.
- Lifecycle state.
- Directional relevance.
- Active forecast relevance.
- Visual grouping identifier.
- Label.
- Educational explanation.
- Supporting evidence.
- Invalidation conditions.
- Whether the annotation represents observed or projected data.

Possible annotation types include:

- Horizontal level.
- Price zone.
- Trendline.
- Channel.
- Pattern boundary.
- Swing marker.
- Event marker.
- Divergence line.
- Forecast path.
- Forecast interval.
- Price objective.
- Invalidation boundary.

Maintain one authoritative source of technical analysis data.

The frontend must render analysis results rather than implementing a separate competing interpretation of the chart.

When an annotation changes, it should reflect an actual change in the corresponding analysis entity.

---

# 15. Redesign the prediction presentation

Prioritize the original round prediction and position recommendation.

Display the following separately.

## Original round prediction

- UP or DOWN for the upcoming round.
- Issuance time.
- Original technical thesis.
- Original expected price movement.
- Original forecast uncertainty.
- Relevant chart patterns.
- Initial support and resistance.

## Current thesis assessment

- Still viable.
- Strengthening.
- Deteriorating.
- At risk.
- Invalidated.

## Current market conditions

- Trending.
- Consolidating.
- Reversing.
- Conflicting.
- Other appropriate market regimes.

## Current risk assessment

- Relevant price boundaries.
- Breakout risk.
- Recovery potential.
- Remaining time.
- Updated settlement probabilities where supported.
- Material opposing technical evidence.

## Position recommendation

- HOLD UP.
- HOLD DOWN.
- HOLD — ELEVATED RISK.
- SELL UP.
- SELL DOWN.
- PASS.
- SETTLED.

Provide a concise reason for the recommendation.

Example:

Original prediction: UP

Current market conditions: Conflicting

Original thesis: Still viable

Support: $100,035

Resistance: $100,080

Contract target: $100,000

Position recommendation: HOLD UP

Reason: Price continues to find support above the contract target. Current bearish momentum remains consistent with ordinary range movement and does not sufficiently invalidate the original thesis.

The original round prediction must remain the primary visible prediction.

The live technical sentiment must not replace it.

---

# 16. Correct historical statistics and model evaluation

Do not count repeated detections of the same formation as independent historical samples.

Historical pattern reliability must be updated from distinct, resolved pattern occurrences.

Distinguish between:

- Current formation quality.
- Current evidence strength.
- Historical pattern reliability.
- Forecast confidence.
- Calibrated event probability.

Evaluate the system using chronological historical replay.

## Initial prediction performance

Measure:

- Accuracy at round opening.
- Accuracy by initial technical thesis.
- Initial settlement probability calibration.
- Future price direction accuracy.
- Expected settlement displacement error.
- Forecast interval coverage.
- Prediction coverage.
- Frequency of flat-price tie-breaks and rounds with no usable price input.

Initial round prediction accuracy is a primary success metric.

High accuracy with one minute remaining is not a substitute for predicting the round correctly at its beginning.

## Support and resistance performance

Measure:

- Bounce prediction accuracy.
- Rejection prediction accuracy.
- Level breakout prediction accuracy.
- False breakout detection accuracy.
- Estimated time-to-level accuracy.
- Performance by level strength and timeframe.

## Recovery forecasting performance

Measure:

- Target crossing prediction accuracy.
- Recovery prediction accuracy.
- Failed recovery prediction accuracy.
- Probability calibration.
- Settlement outcome accuracy after adverse movements.

## Early-exit performance

Measure:

- Correct early exits.
- Premature exits where the original prediction eventually won.
- Losses avoided.
- Potential profits forfeited.
- Exit timing.
- Net performance after fees and slippage where data permits.
- Performance compared with holding every initial prediction to settlement.
- Performance compared with simpler exit policies.

Do not evaluate early exits solely by whether the position eventually lost.

Evaluate whether exiting at the available price was economically preferable to holding.

If historical executable price information is unavailable, clearly disclose the limitation and separate technical exit evaluation from economic evaluation.

## Forecast integrity

Use:

- Chronological train, validation, and test splits.
- Walk-forward evaluation.
- Appropriate purging of overlapping forecast windows.
- Causal feature extraction.
- Immutable prediction records.
- Model version tracking.
- Identical samples for baseline comparisons.

Do not optimize against the final test dataset.

Do not retroactively annotate successful formations before their actual detection timestamp.

Do not fabricate historical data, calibrated probabilities, or performance improvements.

---

# 17. Required automated tests

Implement comprehensive tests covering the following.

## Original prediction persistence

Verify that:

- An initial UP prediction remains UP throughout ordinary market fluctuations.
- An initial DOWN prediction remains DOWN throughout ordinary market fluctuations.
- Conflicting indicators do not overwrite the original prediction.
- New candles do not automatically create replacement round predictions.
- The original prediction remains immutable after an exit.
- A new round generates its own independent prediction.

## Persistent technical structure

Verify that:

- Support and resistance zones retain stable identifiers.
- Existing chart patterns retain stable identifiers.
- Repeated detections do not inflate historical occurrence counts.
- Ordinary retracements do not automatically invalidate patterns.
- Genuine structural invalidation is detected promptly.
- Competing patterns can coexist.

## Position management

Verify that:

- Ordinary adverse price movement produces HOLD when the original thesis remains viable.
- Temporary target crossings do not automatically produce SELL.
- Support and resistance deterioration changes the risk assessment.
- Genuine structural failures can trigger an early-exit assessment.
- Insufficient recovery potential contributes to exit decisions.
- Exit economics are evaluated separately from technical risk.
- The engine does not automatically enter the opposite side.

## Architectural independence

Verify that:

- Changing the contract target does not change the independent directional forecast.
- Changing obsolete pressure inputs has no effect on predictions.
- Missing pressure data does not prevent forecasting.
- No incompatible legacy model artifacts are loaded.
- Basic technical forecasting works without manually running research collection when sufficient candle data exists.

## Chart annotations

Verify that:

- Annotated patterns correspond to actual detected formations.
- Annotation coordinates correspond to actual candles and price values.
- Support and resistance overlays correspond to actual tracked zones.
- Active forecast evidence is correctly highlighted.
- Pattern annotations update without unnecessary duplication.
- Invalidated patterns are appropriately identified.
- Forecast paths are visually distinguishable from actual price history.
- Original prediction and exit markers remain persistent.
- Historical replay annotations respect detection availability timestamps.
- Zooming, panning, timeframe changes, resizing, and live updates do not corrupt annotation placement.

Create deterministic synthetic chart fixtures alongside real historical replay tests.

Synthetic examples verify functional correctness, not actual forecasting accuracy.

---

# 18. Phased implementation and context management

Implement this refactor incrementally.

Do not attempt all phases in one context window.

Reuse the existing persistent project documentation, including the established architecture, state, features, and validation documents.

Update those documents to reflect this specification.

## Phase A — Runtime audit and revised architecture

Inspect the existing implementation.

Identify:

- Why forecasts change every few seconds.
- Whether chart patterns are persistently tracked.
- Whether support and resistance are actually used in forecasting.
- Whether the system forecasts future price paths or merely classifies current conditions.
- Whether the original round prediction is immutable.
- Whether an actual recovery forecasting engine exists.
- Whether legacy forecasting logic remains.
- Which charting library and annotation capabilities already exist.
- Which components can be preserved.
- Which components require replacement.

Produce a repository-specific implementation plan.

Do not make substantial production changes during this phase.

## Phase B — Persistent market structure and technical boundaries

Implement persistent support and resistance zones, price range analysis, pattern lifecycle management, and structural invalidation.

Ensure new candles update existing technical entities rather than constantly replacing them.

## Phase C — Price path, breakout, and recovery forecasting

Implement future movement scenarios, breakout probabilities where statistically supported, time-to-level estimation, and recovery forecasting.

Preserve explicitly labeled heuristic forecasting when compatible trained models are unavailable.

## Phase D — Initial round prediction

Implement immutable opening predictions, original technical thesis snapshots, and round-specific forecast records.

Replace continuous primary prediction switching.

## Phase E — Thesis monitoring and early-exit management

Implement persistent round monitoring, risk assessment, conservative exit decisions, recovery evaluation, and settlement integration.

Do not change automated execution behavior.

## Phase F — Chart annotation infrastructure

Implement structured annotation data contracts and connect them directly to market structure, support and resistance, pattern detection, forecasting, and position management.

## Phase G — Educational chart UI and prediction presentation

Render chart patterns, trendlines, support and resistance zones, structural markers, divergence annotations, forecast paths, and prediction and exit markers.

Implement overlay controls, educational explanations, and the revised round-based prediction presentation.

Preserve existing chart functionality and UI conventions.

## Phase H — Testing, historical evaluation, and optimization

Run automated tests, historical replay, baseline comparisons, calibration evaluation, annotation verification, and real-time performance testing.

Evaluate initial prediction accuracy and early-exit effectiveness separately.

Do not assume that a more stable prediction engine is necessarily more accurate.

Report all limitations honestly.

## Phase completion requirements

At the end of every phase:

- Run relevant tests.
- Run applicable linting and type checking.
- Review regressions.
- Update persistent project documentation.
- Record modified files.
- Record architecture decisions.
- Record remaining blockers.
- Record validation results.
- Document exact next steps.
- Stop before beginning the next phase.

If a phase becomes too large, divide it into documented subphases.

---

# 19. Final acceptance criteria

The project is not complete until:

- The engine makes a forward-looking UP or DOWN prediction for the next round during the preceding round's final minute.
- The original prediction remains immutable.
- Ordinary market fluctuations do not constantly change the primary recommendation.
- Persistent support and resistance influence forecasting and position management.
- Chart patterns are tracked throughout their lifecycle.
- Future price movement is forecast independently of contract target information.
- Breakout, breakdown, and recovery scenarios are meaningfully evaluated.
- Early exits require exceptionally strong evidence and appropriate economic justification.
- The chart visually displays the actual technical formations used by the prediction engine.
- Users can inspect annotations and learn why the engine makes particular predictions.
- Forecasted price movement is distinguishable from observed historical price movement.
- Initial prediction accuracy and early-exit effectiveness are independently evaluated.
- No obsolete pressure-based forecasting engine or fallback remains active.
- The architecture remains reusable across cryptocurrencies.
- No unsupported statistical certainty or fabricated predictive performance is presented.

The final system should behave like a technical trader who makes an informed prediction, understands the likely price boundaries, monitors whether the prediction remains viable, and intervenes only when substantial evidence warrants doing so.

It should not behave like a dashboard that changes its opinion every time a new candle appears.

Begin with Phase A only.

Read the existing repository and project documentation, audit the actual execution pipeline, save this revised specification to the persistent project plan, and stop after establishing the repository-specific implementation strategy.

Do not begin Phase B until explicitly authorized.
