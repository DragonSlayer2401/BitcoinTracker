# Reading Feature intelligence

Open **Model research** in the forecast journal. **Performance** retains the settlement,
training and promotion reports. Choose **Feature intelligence** to inspect the latest recorder
review. **Refresh results** reloads the active report. Before the first review the panel says
that it is waiting. A dash indicates an unavailable measurement. A measured zero remains zero.

The [dashboard](../../src/features/ForecastResearch/features/FeatureIntelligence/components/FeatureIntelligence.jsx)
loads an index, then the selected model and, on request, the selected prediction. It does not run
a training job. Changing the model or checkpoint changes the evidence under review. No selection
modifies a recorded call.

## Model overview

Review the version, training cutoff, publication, sample counts and verified settlement
accuracy. A model awaiting its first fit can already have recorded inputs. V2 uses a technical
rule, so it has no statistical coefficients. For the reconstructed V3 model expand **Historical
fit** to compare the predicted UP count with the verified UP count and inspect the fitted
normalization, coefficients, held-out contributions and training correlations.

Use the stability tables to compare earlier and later calls. A group dominates a call when it
accounts for at least half of the absolute contribution magnitude. A flip means that removing
the group’s signed contribution would have changed the direction. Group memberships can overlap,
so the shares across groups can sum to more than 100%. Small samples can produce large changes.

## Feature registry

Search by name, identifier, family, description or reason. Filter by category, status,
availability or model use. Activate a column heading to sort and activate it again to reverse
the order. Choose the feature name to read its definition, source, timing, eligibility,
dependencies and missing-value policy. The timestamp is an upper bound from the recorded
decision cutoff. A missing raw value can still affect the estimate through an absence flag.

Importance in this table measures the magnitude of a feature’s log-odds contribution for the
snapshot with matching attribution. Historical samples count the observations meeting the
feature condition in the separate research cohort. **Feature effectiveness** gives the
threshold and baseline. On a small screen, scroll a table horizontally to inspect additional
columns. The table regions also support keyboard scrolling.

## Prediction breakdown

Select a recorded prediction to see the original artifact, direction, evidence and any verified
settlement. The waterfall starts at the raw baseline. Positive steps favor UP. Negative steps
favor DOWN. The last bar gives the raw score. Read the probability and calibration fields for
the corresponding UP estimate. Individual steps are in log odds and cannot be added as
percentage points. **Original inputs, transformations and fitted terms** includes missing flags.

Group sensitivity removes a group’s terms from this score and reapplies the fitted calibration
with the remaining terms fixed. Tree attribution follows the original path. These are accounting
calculations. They do not establish causal effects. Compare them with the separately retrained
ablations under **Feature effectiveness**.

When the checkpoint also issued an event estimate, expand that event to inspect the fitted
baseline and ridge terms. Their positive class is the named event. Event probabilities and
settlement probabilities answer different questions.

V3.1 verified accuracy and call counts use the full [prospective checkpoint study](context-learning.md#prospective-comparison-and-repeated-reviews), covering up to 40 complete UTC days plus the current day. The latest held-out block can also flag directional bias and losses against simple baselines. These warnings describe validation, separate from the verified calls issued after publication.

Detailed comparisons, sensitivity, failures and drift use the latest 72 hours of contextual calls. Saved breakdowns from earlier reviews remain selectable. The checkpoint training counts and feature studies use their separate [history windows](feature-research.md#cohorts-and-observations).

## Feature effectiveness

The stability table ranks inputs by later mean absolute contribution and shows signed changes
across time. Descriptive frequencies compare each recorded condition with its observed baseline.
Single-input tests, family ablations and interaction tests use held-out rounds. The offline
comparison can include inputs outside the published model. A gain in a selected subgroup can
arise by chance. Check the paired sample, uncertainty and evidence assessment before drawing
a conclusion.

## Model independence

Compare the same rounds across models. The second model corrects a miss when it gets a
disputed round right. It spoils a correct call when the first model was right. Agreement can
include pending calls. Correctness requires a verified settlement. Cohen’s kappa adjusts for
agreement expected from the models’ UP and DOWN rates. It is undefined when expected agreement
is perfect. Probability correlation requires probabilities from both models.

## Failure analysis

Compare misses with correct predictions in the same regime, technical setup or confidence range.
Inspect a missed prediction using the example links. Contradictions were available at issuance.
Later price movement and settlement evidence appear separately. Objective and invalidation
touches do not establish which came first. A recorded 85¢ trade is distinct from both settlement
correctness and a simulated fill.
