// @ts-check
import { createHash } from 'node:crypto';
import { directionalEventTypes } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { checkDirectionalEventInputs } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import {
  encodeDirectionalFeatures,
  linearScore,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js';
import {
  calibratedEventProbability,
  directionalEventCalibrationVersion,
  directionalEventModelVersion,
  eventFeatureNames,
  eventLogistic,
  eventMask,
  eventTimeBounds,
  getDirectionalEventOpportunities,
  projectEventFeatures,
  supportsEventCalibration,
  supportsEventOccurrence,
  supportsEventTiming,
  supportsTimingCalibration,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalEventScoring.utils.js';
import {
  countDates,
  directionalSplitPolicy,
  separateDirectionalRows,
} from './directionalFolds.utils.js';

export const matchDirectionalEvent = (row, opportunity) => {
  if (
    !Array.isArray(row.events) ||
    !Number.isSafeInteger(row.labelAvailableAt) ||
    row.labelAvailableAt <
      row.decisionAt + row.horizonSeconds * 1000 + directionalSplitPolicy.revisionWaitMs
  )
    return null;
  const matches = row.events.filter(
    (event) =>
      event?.type === opportunity.type &&
      event.id === opportunity.id &&
      event.side === opportunity.side &&
      event.intervalSeconds === opportunity.intervalSeconds,
  );
  if (matches.length !== 1) return null;
  const [label] = matches;
  if (
    label.status !== 'observed' ||
    typeof label.occurred !== 'boolean' ||
    (label.deadline !== undefined && label.deadline !== opportunity.deadline) ||
    (label.level !== undefined && label.level !== opportunity.level) ||
    (label.inputAvailableAt != null &&
      (!Number.isSafeInteger(label.inputAvailableAt) ||
        label.inputAvailableAt > row.labelAvailableAt))
  )
    return null;
  if (!label.occurred) return label.eventAt === null && label.timeToEventMs === null ? label : null;
  const { min, max, grid } = eventTimeBounds(row, opportunity);
  const seconds = label.timeToEventMs / 1000;
  return Number.isSafeInteger(label.timeToEventMs) &&
    seconds >= min &&
    seconds <= max &&
    seconds % grid === 0 &&
    label.eventAt === row.decisionAt + label.timeToEventMs
    ? label
    : null;
};

// Select by schedule and issued identity before inspecting outcomes. Simultaneous
// formations cannot increase the independent sample count for one market window.
const sampleEvents = (rows) => {
  const samples = Object.fromEntries(directionalEventTypes.map((type) => [type, []]));
  for (const row of rows) {
    if (checkDirectionalEventInputs(row)) continue;
    const groups = new Map();
    for (const opportunity of getDirectionalEventOpportunities(row)) {
      const { min, max } = eventTimeBounds(row, opportunity);
      if (max < min) continue;
      if (!groups.has(opportunity.type)) groups.set(opportunity.type, []);
      groups.get(opportunity.type).push(opportunity);
    }
    for (const [type, opportunities] of groups) {
      const key = (item) => JSON.stringify([item.id, item.side]);
      opportunities.sort((left, right) => (key(left) < key(right) ? -1 : 1));
      const index =
        opportunities.length === 1
          ? 0
          : createHash('sha256').update(String(row.decisionAt)).digest().readUInt32BE(0) %
            opportunities.length;
      const opportunity = opportunities[index];
      samples[type].push({
        decisionAt: row.decisionAt,
        labelAvailableAt: row.labelAvailableAt,
        row,
        opportunity,
      });
    }
  }
  for (const type of directionalEventTypes) {
    samples[type] = separateDirectionalRows(samples[type]).map(({ row, opportunity }) => {
      const label = matchDirectionalEvent(row, opportunity);
      const seconds = label?.occurred ? label.timeToEventMs / 1000 : null;
      return {
        decisionAt: row.decisionAt,
        labelAvailableAt: row.labelAvailableAt,
        opportunity,
        featureValues: projectEventFeatures(row, opportunity),
        occurred: label?.occurred ?? null,
        seconds,
        fraction: seconds === null ? null : seconds / eventTimeBounds(row, opportunity).max,
      };
    });
  }
  return samples;
};

const average = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const summarize = (samples) => {
  const observed = samples.filter((sample) => sample.occurred !== null);
  const hits = observed.filter((sample) => sample.occurred);
  return {
    rows: observed.length,
    dates: countDates(observed),
    yes: hits.length,
    no: observed.length - hits.length,
    timedDates: countDates(hits),
    unresolved: samples.length - observed.length,
    cutoff: observed.reduce(
      (cutoff, sample) => Math.max(cutoff ?? 0, sample.labelAvailableAt),
      null,
    ),
  };
};

// Binary cross entropy also estimates the conditional mean of a fractional
// response. Fit first-hit time as a fraction of each opportunity's reachable window.
const fitLogistic = (examples, target) => {
  const width = examples[0].x.length;
  const weights = Array(width).fill(0);
  const prior =
    (examples.reduce((total, item) => total + Number(item[target]), 0) + 1) / (examples.length + 2);
  weights[0] = Math.log(prior / (1 - prior));
  const rate =
    1 / (1 + average(examples.map(({ x }) => x.reduce((norm, value) => norm + value ** 2, 0))));
  for (let iteration = 0; iteration < 100; iteration++) {
    const gradient = Array(width).fill(0);
    for (const example of examples) {
      const residual = eventLogistic(linearScore(weights, example.x)) - Number(example[target]);
      for (let j = 0; j < width; j++) gradient[j] += residual * example.x[j];
    }
    for (let j = 0; j < width; j++)
      weights[j] -= rate * (gradient[j] / examples.length + (j ? 0.05 * weights[j] : 0));
  }
  return weights;
};

const calibrateProbability = (calibration, examples, occurrence) => {
  const prior = (calibration.yes + 1) / (calibration.rows + 2);
  const weight = calibration.rows / (calibration.rows + 12);
  let lowest = Infinity,
    best = null;
  for (const temperature of [1, 0.5, 0.75, 1.5, 2, 4]) {
    const candidate = { temperature, prior, weight };
    const loss = examples.reduce((total, example) => {
      const probability = calibratedEventProbability(linearScore(occurrence, example.x), candidate);
      return total - Math.log(example.occurred ? probability : 1 - probability);
    }, 0);
    if (loss < lowest) {
      lowest = loss;
      best = candidate;
    }
  }
  return best;
};

const fitHead = (development, later) => {
  const training = summarize(development);
  const head = { training, columns: [], occurrence: null, timing: null, byMask: {} };
  if (!supportsEventOccurrence(training) && !supportsEventTiming(training)) return head;
  const observed = development.filter((sample) => sample.occurred !== null);
  head.columns = eventFeatureNames.flatMap((name) => {
    const values = observed.map((sample) => sample.featureValues[name]).filter(Number.isFinite);
    if (values.length < 4) return [];
    const mean = average(values);
    const scale = Math.sqrt(average(values.map((value) => (value - mean) ** 2))) || 1;
    return Number.isFinite(mean) && Number.isFinite(scale) ? [{ name, mean, scale }] : [];
  });
  const encode = (sample) => ({
    ...sample,
    x: encodeDirectionalFeatures(head.columns, sample.featureValues),
    mask: eventMask(head.columns, sample.featureValues),
  });
  const train = observed.map(encode);
  if (supportsEventOccurrence(training)) head.occurrence = fitLogistic(train, 'occurred');
  if (supportsEventTiming(training))
    head.timing = fitLogistic(
      train.filter((sample) => sample.occurred),
      'fraction',
    );
  const calibrationRows = later.map(encode);
  for (const mask of new Set(train.map((sample) => sample.mask))) {
    const developmentMask = development.filter(
      (sample) => eventMask(head.columns, sample.featureValues) === mask,
    );
    const laterMask = calibrationRows.filter((sample) => sample.mask === mask);
    const trainingMask = summarize(developmentMask);
    const calibration = summarize(laterMask);
    const hitTimes = developmentMask
      .filter((sample) => sample.occurred)
      .map((sample) => sample.seconds);
    const cell = {
      training: trainingMask,
      calibration,
      meanHitSeconds: hitTimes.length ? average(hitTimes) : null,
      probability: null,
      timeAdjustment: null,
    };
    if (head.occurrence && supportsEventCalibration(trainingMask, calibration)) {
      cell.probability = calibrateProbability(calibration, laterMask, head.occurrence);
    }
    if (head.timing && supportsTimingCalibration(trainingMask, calibration)) {
      const hits = laterMask.filter((sample) => sample.occurred);
      cell.timeAdjustment = average(
        hits.map((sample) => sample.fraction - eventLogistic(linearScore(head.timing, sample.x))),
      );
    }
    head.byMask[mask] = cell;
  }
  return head;
};

// The caller partitions and embargoes whole scheduled blocks before fitting.
// Only separated development/calibration inputs enter this identity.
export const fitDirectionalEventHeads = ({ development, calibration }) => {
  const trainingSamples = sampleEvents(development);
  const calibrationSamples = sampleEvents(calibration);
  const fitDataId = createHash('sha256')
    .update(JSON.stringify([trainingSamples, calibrationSamples]))
    .digest('hex');
  const heads = Object.fromEntries(
    directionalEventTypes.map((type) => [
      type,
      fitHead(trainingSamples[type], calibrationSamples[type]),
    ]),
  );
  const fitted = Object.values(heads).filter((head) => head.occurrence || head.timing);
  const calibrated = fitted
    .flatMap((head) => Object.values(head.byMask))
    .filter((cell) => cell.probability || cell.timeAdjustment !== null);
  return {
    version: directionalEventModelVersion,
    calibrationVersion: directionalEventCalibrationVersion,
    fitDataId,
    hasIssuableHead: calibrated.length > 0,
    trainingCutoff: fitted.length ? Math.max(...fitted.map((head) => head.training.cutoff)) : null,
    calibrationCutoff: calibrated.length
      ? Math.max(...calibrated.map((cell) => cell.calibration.cutoff))
      : null,
    heads,
  };
};
