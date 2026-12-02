// @ts-check
import { directionalEventTypes, directionalLabelVersion } from './directionalFeatures.utils.js';
import {
  directionalHoldSamples,
  getBarrierExclusion,
  lifecycleTargets,
} from './directionalEventTargets.utils.js';
import {
  directionalCoverageMask,
  encodeDirectionalFeatures,
  linearScore,
} from './directionalScoring.utils.js';

export const directionalEventModelVersion = 'directional-event-logistic-v1';
export const directionalEventCalibrationVersion = 'directional-event-calibration-v1';
const chartNames = [
  'regimeBias',
  'sixBarEfficiency',
  'recentLegMove',
  'rsi',
  'atr',
  'spotFlowImbalance',
];
export const eventFeatureNames = [...chartNames, 'scenarioSide', 'distanceBps', 'exposureFraction'];
const formationBarrier = [
  'objectiveTouch',
  'objectiveHold',
  'invalidationTouch',
  'invalidationHold',
];
const isLifecycle = (type) => Object.hasOwn(lifecycleTargets, type);
const minimumSeconds = (type) =>
  isLifecycle(type) ? 60 : type.endsWith('Touch') ? 1 : directionalHoldSamples;
export const eventTimeBounds = (row, opportunity) => {
  const seconds = (opportunity.deadline - row.decisionAt) / 1000;
  const grid = isLifecycle(opportunity.type) ? 60 : 1;
  return { min: minimumSeconds(opportunity.type), max: grid * Math.floor(seconds / grid), grid };
};

// Copy only issue-time fields. An ambiguous duplicate cannot identify a forecast target.
export const getDirectionalEventOpportunities = (row) => {
  const unique = new Map();
  if (!Array.isArray(row?.eventOpportunities)) return [];
  const dueAt = row.decisionAt + row.horizonSeconds * 1000;
  for (const entry of row.eventOpportunities) {
    if (!entry || !directionalEventTypes.includes(entry.type)) continue;
    const { type, id, intervalSeconds, side, deadline, level = null } = entry;
    if (
      typeof id !== 'string' ||
      !id.length ||
      id.length > 512 ||
      intervalSeconds !== row.intervalSeconds ||
      (!['bullish', 'bearish'].includes(side) && !(isLifecycle(type) && side === null)) ||
      !Number.isSafeInteger(deadline) ||
      deadline <= row.decisionAt ||
      deadline > dueAt ||
      (!formationBarrier.includes(type) && deadline !== dueAt) ||
      (isLifecycle(type) ? level !== null : !(Number.isFinite(level) && level > 0))
    )
      continue;
    if (!isLifecycle(type)) {
      if (
        !Number.isFinite(row.anchor?.price) ||
        row.anchor.price <= 0 ||
        (type === 'breakout' && side !== 'bullish') ||
        (type === 'breakdown' && side !== 'bearish')
      )
        continue;
      const scenarioSign = side === 'bullish' ? 1 : -1;
      const direction = type.startsWith('invalidation') ? -scenarioSign : scenarioSign;
      const inclusive = type === 'continuation' || type === 'reversal' || type.endsWith('Touch');
      if (getBarrierExclusion(row.anchor.price, level, direction, inclusive)) continue;
    }
    const key = JSON.stringify([type, id, side]);
    unique.set(key, unique.has(key) ? null : { type, id, intervalSeconds, side, deadline, level });
  }
  return [...unique.values()].filter(Boolean);
};

export const projectEventFeatures = (row, opportunity) => {
  const distance = 10000 * Math.abs((opportunity.level - row.anchor.price) / row.anchor.price);
  return {
    ...Object.fromEntries(chartNames.map((key) => [key, row.featureValues?.[key] ?? null])),
    scenarioSide: opportunity.side === 'bullish' ? 1 : opportunity.side === 'bearish' ? -1 : 0,
    distanceBps: opportunity.level !== null && Number.isFinite(distance) ? distance : null,
    exposureFraction: (opportunity.deadline - row.decisionAt) / (1000 * row.horizonSeconds),
  };
};

export const eventMask = (columns, values) =>
  (values.scenarioSide === 1 ? 'bullish/' : values.scenarioSide === -1 ? 'bearish/' : 'neutral/') +
  directionalCoverageMask(
    values,
    columns.map(({ name }) => name),
  );
export const eventLogistic = (score) => 1 / (1 + Math.exp(-Math.max(-35, Math.min(35, score))));
export const calibratedEventProbability = (score, calibration) =>
  calibration.weight * eventLogistic(score / calibration.temperature) +
  (1 - calibration.weight) * calibration.prior;

const bounded = (value, lower, upper) => Math.max(lower, Math.min(upper, value));
const atLeast = (value, min) => Number.isSafeInteger(value) && value >= min;
const validSummary = (sample) =>
  sample &&
  [sample.rows, sample.dates, sample.yes, sample.no, sample.timedDates, sample.unresolved].every(
    (n) => atLeast(n, 0),
  ) &&
  sample.rows === sample.yes + sample.no &&
  sample.dates <= sample.rows &&
  sample.timedDates <= Math.min(sample.yes, sample.dates) &&
  (sample.rows ? sample.dates >= 1 && atLeast(sample.cutoff, 1) : sample.cutoff === null);
export const supportsEventFit = (sample) => sample.rows >= 12 && sample.dates >= 3;
export const supportsEventOccurrence = (sample) =>
  supportsEventFit(sample) && Math.min(sample.yes, sample.no) >= 3;
export const supportsEventTiming = (sample) =>
  supportsEventFit(sample) && sample.yes >= 6 && sample.timedDates >= 2;
export const supportsEventCalibration = (training, calibration) =>
  training.rows >= 4 &&
  Math.min(training.yes, training.no) >= 1 &&
  calibration.unresolved === 0 &&
  calibration.rows >= 12 &&
  calibration.dates >= 2 &&
  Math.min(calibration.yes, calibration.no) >= 3;
export const supportsTimingCalibration = (training, calibration) =>
  training.rows >= 4 &&
  training.yes >= 3 &&
  training.timedDates >= 2 &&
  calibration.unresolved === 0 &&
  calibration.yes >= 3 &&
  calibration.timedDates >= 2;

const validWeights = (weights, width) =>
  weights === null ||
  (width > 1 &&
    Array.isArray(weights) &&
    weights.length === width &&
    weights.every(Number.isFinite));
const validHead = (head, fit) => {
  if (
    !validSummary(head?.training) ||
    !Array.isArray(head.columns) ||
    !head.byMask ||
    Array.isArray(head.byMask) ||
    typeof head.byMask !== 'object'
  )
    return false;
  const { columns, occurrence, timing, training } = head;
  const width = 1 + 2 * columns.length;
  if (
    new Set(columns.map((column) => column?.name)).size !== columns.length ||
    !columns.every(
      (c) =>
        c &&
        eventFeatureNames.includes(c.name) &&
        Number.isFinite(c.mean) &&
        Number.isFinite(c.scale) &&
        c.scale > 0,
    ) ||
    !validWeights(occurrence, width) ||
    !validWeights(timing, width) ||
    (occurrence !== null && !supportsEventOccurrence(training)) ||
    (timing !== null && !supportsEventTiming(training)) ||
    ((occurrence || timing) && !(training.cutoff <= fit.trainingCutoff))
  )
    return false;
  return Object.entries(head.byMask).every(([mask, cell]) => {
    if (
      !/^(bullish|bearish|neutral)\/[01]+$/.test(mask) ||
      mask.split('/')[1].length !== columns.length ||
      !cell ||
      !validSummary(cell.training) ||
      !validSummary(cell.calibration) ||
      cell.training.rows > training.rows ||
      cell.training.dates > training.dates ||
      cell.training.yes > training.yes ||
      cell.training.no > training.no ||
      cell.training.cutoff > training.cutoff ||
      (cell.training.yes
        ? !(Number.isFinite(cell.meanHitSeconds) && cell.meanHitSeconds > 0)
        : cell.meanHitSeconds !== null)
    )
      return false;
    const { probability, timeAdjustment } = cell;
    if (
      (probability || timeAdjustment !== null) &&
      !(
        cell.calibration.cutoff > fit.trainingCutoff &&
        cell.calibration.cutoff <= fit.calibrationCutoff
      )
    )
      return false;
    if (
      probability !== null &&
      !(
        occurrence &&
        probability &&
        supportsEventCalibration(cell.training, cell.calibration) &&
        [0.5, 0.75, 1, 1.5, 2, 4].includes(probability.temperature) &&
        probability.prior === (cell.calibration.yes + 1) / (cell.calibration.rows + 2) &&
        probability.weight === cell.calibration.rows / (cell.calibration.rows + 12)
      )
    )
      return false;
    return (
      timeAdjustment === null ||
      (timing &&
        supportsTimingCalibration(cell.training, cell.calibration) &&
        Number.isFinite(timeAdjustment) &&
        Math.abs(timeAdjustment) <= 1)
    );
  });
};

export const validateDirectionalEventHeads = (fit) => {
  if (
    fit?.version !== directionalEventModelVersion ||
    fit.calibrationVersion !== directionalEventCalibrationVersion ||
    typeof fit.fitDataId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(fit.fitDataId) ||
    !fit.heads ||
    Object.keys(fit.heads).length !== directionalEventTypes.length ||
    !directionalEventTypes.every((type) => validHead(fit.heads[type], fit))
  )
    return false;
  const fitted = Object.values(fit.heads).filter((head) => head.occurrence || head.timing);
  const calibrated = fitted
    .flatMap((head) => Object.values(head.byMask))
    .filter((cell) => cell.probability || cell.timeAdjustment !== null);
  return (
    fit.hasIssuableHead === Boolean(calibrated.length) &&
    fit.trainingCutoff ===
      (fitted.length ? Math.max(...fitted.map((head) => head.training.cutoff)) : null) &&
    fit.calibrationCutoff ===
      (calibrated.length ? Math.max(...calibrated.map((cell) => cell.calibration.cutoff)) : null)
  );
};

const noEstimate = (reason, fittedSamples = 0) => ({
  status: 'unsupported',
  reason,
  fittedSamples,
  probability: null,
  expectedTimeSeconds: null,
  probabilityReason: reason,
  timingReason: reason,
  baselineProbability: null,
  baselineTimeSeconds: null,
});

const predictOpportunity = (row, opportunity, head, veto) => {
  if (veto || !head) return noEstimate(veto ?? 'no_fitted_event_head');
  const { min, max } = eventTimeBounds(row, opportunity);
  if (max < min) return noEstimate('event_window_too_short');
  const values = projectEventFeatures(row, opportunity);
  const cell = head.byMask[eventMask(head.columns, values)];
  if (!cell)
    return noEstimate(
      head.columns.length
        ? 'unsupported_event_feature_coverage'
        : 'insufficient_event_training_support',
    );
  const x = encodeDirectionalFeatures(head.columns, values);
  const logOdds = cell.probability && linearScore(head.occurrence, x);
  const timeScore = cell.timeAdjustment === null ? null : linearScore(head.timing, x);
  const probability = Number.isFinite(logOdds)
    ? calibratedEventProbability(logOdds, cell.probability)
    : null;
  const expectedTimeSeconds = Number.isFinite(timeScore)
    ? bounded(max * (eventLogistic(timeScore) + cell.timeAdjustment), min, max)
    : null;
  const probabilityReason = probability !== null ? null : 'insufficient_event_probability_support';
  const timingReason = expectedTimeSeconds !== null ? null : 'insufficient_event_timing_support';
  const issued = probability !== null || expectedTimeSeconds !== null;
  return {
    status: issued ? 'issued' : 'unsupported',
    reason: issued ? null : probabilityReason,
    fittedSamples: cell.training.rows,
    calibrationSamples: cell.calibration.rows,
    timedTrainingSamples: cell.training.yes,
    probability,
    probabilityReason,
    expectedTimeSeconds,
    timingReason,
    baselineProbability:
      probability === null ? null : (cell.training.yes + 1) / (cell.training.rows + 2),
    baselineTimeSeconds:
      expectedTimeSeconds === null ? null : bounded(cell.meanHitSeconds, min, max),
  };
};

// Aggregate only a unique opportunity. Two formations or two sides of a neutral
// formation have distinct, potentially competing outcomes and separate probabilities.
export const scoreDirectionalEventHeads = (row, fit, reason = null) => {
  const predictions = getDirectionalEventOpportunities(row).map((opportunity) => ({
    ...opportunity,
    ...predictOpportunity(row, opportunity, fit?.heads?.[opportunity.type], reason),
  }));
  // Three consecutive strict crossings imply an inclusive first touch of the
  // same barrier. Independent binary calibrators can violate this constraint.
  const barrierKey = ({ type, id, side, level, deadline }) =>
    JSON.stringify([type.replace(/(Touch|Hold)$/, ''), id, side, level, deadline]);
  const touches = new Map(
    predictions
      .filter((item) => item.type.endsWith('Touch'))
      .map((item) => [barrierKey(item), item]),
  );
  for (const hold of predictions.filter((item) => item.type.endsWith('Hold'))) {
    const touch = touches.get(barrierKey(hold));
    if (
      touch?.probability == null ||
      hold.probability === null ||
      hold.probability <= touch.probability
    )
      continue;
    for (const prediction of [touch, hold]) {
      prediction.probability = null;
      prediction.baselineProbability = null;
      prediction.probabilityReason = 'inconsistent_touch_hold_probabilities';
      if (prediction.expectedTimeSeconds === null) {
        prediction.status = 'unsupported';
        prediction.reason = prediction.probabilityReason;
      }
    }
  }
  return Object.fromEntries(
    directionalEventTypes.map((type) => {
      const head = fit?.heads?.[type];
      const opportunities = predictions.filter((entry) => entry.type === type);
      const summary =
        opportunities.length === 1
          ? opportunities[0]
          : noEstimate(
              reason ??
                (!fit
                  ? 'no_fitted_event_head'
                  : opportunities.length
                    ? 'multiple_event_opportunities'
                    : 'no_event_opportunity'),
              head?.training.rows ?? 0,
            );
      if (opportunities.length > 1 && opportunities.some((item) => item.status === 'issued'))
        summary.status = 'per-opportunity';
      return [
        type,
        {
          definitionVersion: directionalLabelVersion,
          timingBasis: 'conditional-on-event-within-window',
          ...summary,
          opportunities,
        },
      ];
    }),
  );
};
