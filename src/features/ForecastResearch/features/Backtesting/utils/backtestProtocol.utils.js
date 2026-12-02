// Research registration. Values are deliberately pinned here so a change to a
// production default cannot silently change the experiment behind this version.
import { freezeEvidence } from '../../../../Forecasting/features/TechnicalForecast/utils/chartPatterns.utils.js';

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const mondayAt = Date.UTC(1970, 0, 5);

export const backtestProtocol = freezeEvidence({
  version: 'bitcoin-forecast-v2-phase8a-v1',
  clock: 'UTC epoch milliseconds; period starts inclusive, ends exclusive',
  identity: {
    beforeOpeningNewOutcomes: [
      'registration time, fixed schedule, protocol hash, source/instrument/venue/currency and provenance',
      'archive, source content and sequence bounds; exchange, receipt and revision clocks',
      'repository commit and uncommitted implementation hashes; runtime and dependency versions',
      'feature, label, rule, candidate and calibration versions; all validation lookups and exclusions',
    ],
    beforeTest: [
      'frozen artifact and calibration hashes, selection/abstention rule and training cutoff',
      'prospective issue log and exact-cutoff replay identity for each enabled target',
      'validation-only support, variance and dependence assessment',
    ],
    previouslyViewed:
      'Development or descriptive replay only. Synthetic, retrospective and prospective observations have separate provenance and denominators.',
  },
  folds: {
    developmentDays: 56,
    expandingValidationFolds: 3,
    validationDaysPerFold: 14,
    calibrationDays: 14,
    lockDays: 7,
    finalDays: 56,
    outcomeCloseDays: 7,
    atomicDecisionBlockMs: 900_000,
    maximumDirectionalHorizonMs: 900_000,
    minimumRevisionWaitMs: 600_000,
    embargoMs: 900_000,
    protection:
      'Purge earlier whole UTC decision blocks, contracts and intersecting exposures if the latest horizon, full pattern exposure, actual label publication or revision vintage plus embargo reaches the next period. An open exposure or unknown publication time cannot enter training.',
    training:
      'Fit imputation, scaling, class/volatility thresholds, basis, heads and feature selection on earlier training only. Learn confirmation on expanding out-of-fold chart predictions. Compare every variant on the same three forward validation periods.',
    selection:
      'The only confirmatory directional candidate is the Phase 5 combined linear stack. Preserve its support masks and abstentions. Ablations and stump comparisons are descriptive. Settlement also requires one independently frozen, validated joint BRTI path specification through the issued Phase 6 adapter. Fit probability calibration once on the later calibration block, then lock candidates, versions and rules. A changed candidate requires a new registration.',
    registration:
      'Register once before inspecting new outcomes. The first Monday strictly after registration ends calibration. The following seven days allow label maturation and an immutable artifact lock before the final window starts. An unsupported target stays closed. Missed locks, outages, or shortfalls cannot move or extend this window.',
    close:
      'Open the final outcomes once, seven days after enrollment ends. Use only verified labels available by that close and censor pending or disputed cases. Archive misses and abstentions. A later correction requires a separately identified report.',
    subsequentShadow:
      'Phase 8B requires a separately registered fixed prospective shadow window starting after the Phase 8A final outcome close and after the Phase 8B candidate lock. Its evidence must be disjoint from Phase 8A enrollment and outcomes and from any data used for selection, even when the Phase 8A final test was collected prospectively. Every changed candidate requires fresh evidence. Phase 8A alone cannot authorize promotion.',
    allowedFinalLooks: 1,
    permitsAutomaticPromotion: false,
  },
  directional: {
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    gridMs: 60_000,
    freshnessMs: 5000,
    endpointToleranceMs: 0,
    endpointRevisionWaitMs: 600_000,
    horizonsSeconds: [15, 30, 60, 120, 180, 300, 360, 540, 720, 900],
    primary: {
      horizonSeconds: 180,
      loss: 'absolute endpoint displacement error in USD/BTC',
      candidate: 'combined',
      baselines: ['zeroChange', 'momentum'],
    },
    endpoint:
      'Use the original nonrepeat cf-brti BRTI/USD anchor available by decision time, with both event and receipt age within five seconds or the tighter snapshot limit. Match exactly decision time plus horizon on the canonical seconds grid. Require a resolved original receipt and availability by due time plus ten minutes, or an independently verified archived endpoint of the same vintage. Preserve actual anchor age. Equality is neutral. Missing endpoints stay censored without interpolation, nearest-price substitution or forward filling.',
    baselines:
      'Zero displacement and causal extrapolation of the preceding 180-second log return from the same anchor.',
    variants: [
      'chartOnly',
      'indicatorsAndPressure',
      'pressureOnly',
      'combined',
      'withoutStructure',
      'withoutPatterns',
      'withoutIndicators',
      'withoutPressure',
      'without-reversalBias',
      'without-continuationBias',
      'without-consolidationBias',
      'without-candlestickBias',
    ],
    labelVersion: 'brti-directional-labels-v1',
    events:
      'Use the Phase 5 label version, frozen levels and stable formation IDs. Reversal or continuation requires a one-mean-true-range move against or with the issued trend for three consecutive canonical seconds. Breakout/breakdown requires three strictly beyond the preissued zone. Preserve touch, hold, lifecycle transitions, competing outcomes, gaps and censoring.',
    secondary: [
      'return MAE',
      'magnitude MAE',
      'signed displacement bias',
      'class counts and accuracy',
      'multiclass Brier and clipped log loss',
      'classwise reliability',
      'quantile pinball loss',
      'central 80% coverage and mean width',
      'maximum favorable and adverse excursions',
      'event prevalence, confusion, false alarms, recall, precision and time to event',
    ],
  },
  settlement: {
    checkpointsMinutes: [12, 9, 6, 3, 1],
    graceMs: 5000,
    primary: {
      checkpointMinutes: 9,
      loss: 'binary YES probability Brier loss',
      candidate: 'prospective V2 settlement',
      baselines: ['production', 'zeroDrift'],
      sideGuard: 'currentSide',
    },
    eligibility:
      'First archived checkpoint within grace; same actual cutoff, remaining horizon, contract and verified rule for all forecasts. Condition BRTI joint paths on known official slots, then compare with verified official resolution. Complete-window reconstructions are ineligible prospective forecasts.',
    secondary: [
      'accuracy vs currentSide at matched non-tie calls',
      'production and zeroDrift Brier and log loss',
      'settlement-average MAE',
      'central 80% coverage and mean width',
      'reliability',
      'all five checkpoint results',
      'equal checkpoint averages when all five supported',
      'overlapping-contract-group-weighted pooled scores',
      'losing-side rescues and false reversals',
    ],
    weighting:
      'One vote per overlapping contract group within the named primary checkpoint. Publish the paired intersection for each comparator and separately publish candidate-only, fallback-only and full served-system coverage. Hard current-side calls have no probability loss.',
  },
  uncertainty: {
    method: 'paired-nonoverlapping-utc-block-percentile-bootstrap-v1',
    blockMs: dayMs,
    sensitivityBlockMs: 2 * dayMs,
    seed: 0x8a202611,
    replicates: 10_000,
    familyAlpha: 0.05,
    comparisons: [
      'directional-zeroChange',
      'directional-momentum',
      'settlement-production',
      'settlement-zeroDrift',
      'settlementSide-currentSide',
    ],
    inference:
      'Baselines minus candidate loss on paired units. Resample whole occupied UTC blocks, keeping their paired unit counts and sums. The same units enter the two-day sensitivity. Exclude whole units crossing a daily boundary from uncertainty; count these alongside the full paired estimate. Each physical settlement group is one input.',
    dependence:
      'Blocks preserve within-period dependence. Validation must support stable daily differences and the planning SD; inspect daily losses, adjacent-day dependence and weekly/regime drift. Longer dependence, unresolved nonstationarity or incompatible variance leaves the claim inconclusive under this version.',
    planning:
      'Normal-approximation design per comparison, not measured power. N for power = ceil(((z + zPower) * assumed daily SD / (alternative - lower margin))^2); N for precision = ceil((z * SD / maximum half-width)^2). z = 2.57582930355 for 99% two-sided intervals, zPower = 0.84162123357 for 80% power. Effective block equivalents = (sum n)^2 / sum(n^2) for unequal paired counts; this does not establish independence.',
    criticalZ: 2.57582930355,
    powerZ: 0.84162123357,
    planningPower: 0.8,
    minimumSensitivityBlocks: 24,
    minimumForDescriptiveInterval: 8,
    primaryLooksPerComparison: 1,
    multiplicity:
      'Bonferroni across the fixed family of five, including unavailable tests. The two-day sensitivity can only veto. All other horizons, folds, variants, subsets and lead-time searches are descriptive. Record the number examined; any new claim requires fresh data.',
  },
  gates: {
    directional: {
      lowerGainMargin: 1,
      alternativeGain: 3,
      assumedBlockSd: 4,
      maximumHalfWidth: 1.5,
    },
    settlement: {
      lowerGainMargin: 0.002,
      alternativeGain: 0.006,
      assumedBlockSd: 0.008,
      maximumHalfWidth: 0.003,
    },
    settlementSide: {
      lowerGainMargin: -0.02,
      alternativeGain: 0,
      assumedBlockSd: 0.04,
      maximumHalfWidth: 0.015,
    },
    gain: 'For each required comparator the lower simultaneous bound must strictly exceed the declared margin. Require planned effective blocks, measured precision, and a two-day lower bound above the same margin. Both directional comparisons or all three settlement comparisons must qualify for that target.',
    coverage: {
      minimumIssuedPerScheduled: 0.8,
      minimumPairedPerScheduled: 0.8,
      minimumFinalLabelPerScheduled: 0.95,
      maximumCallCoverageDifference: 0.05,
    },
    support: {
      minimumPairedDecisionsOrContractGroups: 200,
      minimumDistinctGroupsPerRequiredClass: 30,
      minimumRareEventsAndNonEventsEach: 30,
      minimumRareEventUtcDates: 8,
    },
    supportUnit:
      'For direction, count unique UTC 15-minute groups per class; for settlement count distinct overlapping contract groups per class. Sparse neutral or event classes stay explicitly unvalidated. Rare-event claims cannot substitute for either primary target.',
    calibration: {
      equalWidthBins: 5,
      maximumClasswiseWeightedAbsoluteCalibrationError: 0.05,
      minimumGroupsPerReportedBin: 30,
      logLossClip: [0.000001, 0.999999],
      central80CoverageRange: [0.75, 0.85],
      maximumDirectionalWidthOverTrainingMedianAbsoluteMove: 8,
      maximumSettlementWidthOverPairedZeroDriftWidth: 1.1,
    },
    calibrationRule:
      'Report counts and observed vs predicted frequencies in fixed bins including empty bins. Each claimed probability class needs the declared group support in every occupied bin. Freeze the positive 180-second training scale before direction testing. A missing scale, comparator interval or calibrated output leaves the corresponding gate unmeasurable.',
  },
  subsets: {
    margin:
      'Signed issue-time BRTI minus target divided by the positive finite half-width of the same-cutoff zero-drift central 80% settlement interval. Near iff absolute ratio <= 1, far otherwise; retain side, equality and unknown scale. Report each checkpoint.',
    losingSide:
      'The strictly actionable settlement call opposes the current rounded winning side. Report rescues, losses introduced, all opportunities and abstentions.',
    patterns:
      'First eligible issue per stable ID and horizon, stratified by developing reversal, continuation, confirmed/unconfirmed, failed/invalidated/expired and censored formation.',
    pressure:
      'Use the archived as-of futures alignment and timeframe alignment categories, including support, contradiction, mixed, unavailable and disagreement.',
    volatility:
      'High iff issued realizedVolatility5 exceeds the training-period median on the same source and horizon, otherwise low. Retain the frozen cutpoint and missing group.',
    lead: 'Separate dense UTC-minute panel. First YES probability >= 0.60 or NO call at YES probability <= 0.40 on two consecutive grid times for the same side. Actionable time is the second issue. A gap resets persistence. One episode per contract and side. Measure first observed crossing toward that side, chart confirmation, incumbent same-side switch and resolution from contract open, minus actionable time. Also report the first subsequent crossing. Retain negative leads, misses, reversed switches, false alarms and interval/right censoring. Report success-conditioned lead and all-opportunity coverage/precision separately.',
  },
  operations: {
    maximumAnchorAgeMs: 5000,
    maximumInferenceP95Ms: 250,
    maximumInferenceP99Ms: 1000,
    maximumCutoffToIssueP99Ms: 5000,
    maximumMissedDeadlineRate: 0.01,
    maximumIssueErrorRate: 0.01,
    replayAbsoluteTolerance: 1e-10,
    reporting:
      'Include warmup, p50/p95/p99 end-to-end feature and inference cost, issue latency, identical-input replay, fallback, errors, flips, gap/out-of-domain rates, freshness and version coverage. Report machine, sample, provenance and missing measurements.',
  },
});

/** Calculate immutable period boundaries without consulting observations or outcomes. */
export const buildBacktestSchedule = (registeredAt) => {
  if (
    !Number.isSafeInteger(registeredAt) ||
    registeredAt < Date.UTC(1971, 0, 1) ||
    registeredAt > 8.64e15 - 100 * dayMs
  )
    throw new TypeError('Expected a valid UTC registration timestamp.');
  const policy = backtestProtocol.folds;
  const calibrationEnd = mondayAt + (Math.floor((registeredAt - mondayAt) / weekMs) + 1) * weekMs;
  const calibrationStart = calibrationEnd - policy.calibrationDays * dayMs;
  const validationMs = policy.validationDaysPerFold * dayMs;
  const validationStart = calibrationStart - policy.expandingValidationFolds * validationMs;
  const developmentStart = validationStart - policy.developmentDays * dayMs;
  const finalStart = calibrationEnd + policy.lockDays * dayMs;
  const finalEnd = finalStart + policy.finalDays * dayMs;
  return {
    registeredAt,
    development: { startAt: developmentStart, endAt: validationStart },
    validation: Array.from({ length: policy.expandingValidationFolds }, (_, index) => {
      const startAt = validationStart + index * validationMs;
      return {
        trainingStartAt: developmentStart,
        trainingEndAt: startAt,
        startAt,
        endAt: startAt + validationMs,
      };
    }),
    calibration: { startAt: calibrationStart, endAt: calibrationEnd },
    artifactLock: { startAt: calibrationEnd, endAt: finalStart },
    final: { startAt: finalStart, endAt: finalEnd },
    outcomeCloseAt: finalEnd + policy.outcomeCloseDays * dayMs,
  };
};
