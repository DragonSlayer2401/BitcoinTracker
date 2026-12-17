# Reading experimental opening context

## Forecast details

Choose a contract and open **Forecast details**. The official direction and the original V3
comparison retain their own labels. **Opening context · experimental** uses the first recorded
prospective checkpoint for that round. A later checkpoint can add a row to the timing table
without replacing the earlier explanation. A target published later still reads **Pending**
in a snapshot taken before publication.

The [opening panel](../../src/features/Forecasting/features/ContextualForecast/components/ContextualOpening.jsx)
shows the trend, the latest movement and the state of the structure. Each side has its own
supporting and opposing observations, objective, intervening obstacle when present, invalidation
and required movement per minute. Both cases share the same inputs. The number of observations
in a list has no voting weight.

- **Combined model** reports G's experimental estimate of the official UP event and its chosen
  direction when a fitted model issued a call. The score details show the largest signed changes
  in log odds before calibration. Positive changes favor UP. The scenario describes the case
  corresponding to the predicted direction. It does not assert that price will follow that path.
- **Historical evidence** reports the number of comparable rounds, effective sample size and
  eligible historical frequencies. The approximate interval describes the historical UP rate.
  Estimates can be absent even with many matches when the relevant paths are missing. A touch
  of an invalidation level and a sustained close through that level are different events.
  Consolidation, reversals and boundary events can overlap.
- **Experimental market event probabilities** shows separate fitted estimates when available,
  along with the baseline estimate for each event. Use **Market event prediction scores** in
  Model research to compare Brier scores and counts.
- **Trend, momentum and timeframe evidence** shows the available frame lengths and completed
  bars, impulse and pullback comparisons, market pressure and recorded level reactions.
- **Experimental calls and timing** shows actual cutoffs and issuance times for the combined
  model at recorded checkpoints, plus the models available at the first checkpoint. T means
  scheduled opening. Times appear in the browser's local time zone.

The [current assessment](../../src/features/Forecasting/features/ContextualForecast/components/ContextualAssessment.jsx)
appears separately in **Round monitoring** when a matching, fresh assessment is available.
The remaining time, recovery estimate and objective describe that observation. When the current
price favors the original side, a win estimate can appear without a recovery estimate. Any
objective touch estimate uses remaining complete minutes. Refresh errors,
stale readings and closed rounds suppress this experimental status. They leave the original
opening untouched.

## Chart overlays

In the live chart, open **Overlay settings** and scroll to **Opening context · experimental**.
All twelve switches start off. The controls appear when there is contextual geometry for the
selected round. Only recorded signals can draw a marking.

| Layer                                     | Reading                                                                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Directional impulses and corrective moves | Two independent switches trace up to six recent one-minute legs. The most recent unconfirmed leg is provisional.                               |
| Trend maturity                            | The vertical marker describes the trend stage at the decision cutoff.                                                                          |
| Structural deterioration                  | A point marks the protected level when known, otherwise the cutoff price.                                                                      |
| Momentum across impulses                  | A line joins the latest pair of impulse endpoints when momentum diverged.                                                                      |
| Developing reversals                      | A point marks a developing reversal at the cutoff.                                                                                             |
| Failed breakouts                          | A point marks the return through the tested level.                                                                                             |
| Support and resistance reactions          | Up to two recent contacts per boundary show where tests occurred.                                                                              |
| Bullish and bearish scenarios             | Two independent switches connect the cutoff price to each recorded objective at expiry. The straight line illustrates distance and time.       |
| Scenario invalidations                    | Horizontal lines mark the recorded levels through expiry.                                                                                      |
| Expected settlement range                 | A vertical band at expiry spans the historical 10th–90th percentile estimate for the official closing average, overlaid on the Coinbase chart. |

Use **Inspect a marking** and **Details** to read a marking from the keyboard. Hover or tap for
a preview. The [annotation adapter](../../src/features/Forecasting/features/ChartAnnotations/utils/contextualChartAnnotations.utils.js)
keeps the detection cutoff and issuance time distinct from the earlier vertices. The chart hides
context from future receipts, reconstructed examples, expired rounds and archived review mode.

## Comparing the experiments

In **Model research**, expand **Contextual models and opening times · experimental** when a
[contextual report](../../src/features/ForecastResearch/features/ContextualLearning/components/ContextualResults.jsx)
is available. The opening table compares G across checkpoints. A negative lead time means a call
after opening. **Matched opening times** compares common rounds with G at T-60.

Choose **Compare models at** to inspect the training count and live scores for one checkpoint.
A and B are the original V2 and V3 controls. C through F isolate feature families. G combines
them. H uses raw market inputs. The other rows test a statistical baseline, boosting, pressure
and historical matching. Reconstructed training examples stay outside prospective scores.

**Matched model comparisons** shows agreement on shared calls and corrections and losses on
settled pairs. Probability scores are absent for direction-only forecasts. Use **Accuracy by
market conditions and model version** to check which groups contributed. **Post-issuance trades
and simulated returns** separates 85¢ prints from observed entries and simulated net returns.
Those measures can cover different subsets of rounds. None of these controls places trades,
changes the issuance schedule or promotes a candidate.

Under **Recovery and simulated trades**, expand **Experimental recovery and reversal warnings**
when settled monitoring observations are available. Review Brier score and log loss on matched
estimates for the original side. False alarms and missed losses use all eligible observations
at each remaining time, including rounds without paired win estimates.
