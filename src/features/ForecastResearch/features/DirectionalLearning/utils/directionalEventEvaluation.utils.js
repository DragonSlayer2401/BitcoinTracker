// @ts-check
import { createHash } from 'node:crypto';
import { directionalEventTypes } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { getDirectionalEventOpportunities } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalEventScoring.utils.js';
import {
  forecastBitcoinDirection,
  isDirectionalEventArtifact,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import { matchDirectionalEvent } from './directionalEventModels.utils.js';

export const verifyDirectionalEventArtifactDigest = (artifact) => {
  if (!isDirectionalEventArtifact(artifact)) return false;
  const { id, ...payload } = artifact;
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex') === id;
};

const mean = (sum, count) => (count ? sum / count : null);
const logLoss = (p, yes) => -Math.log(Math.max(1e-15, yes ? p : 1 - p));

export const describeDirectionalEventFit = (model) => ({
  version: model.version,
  calibrationVersion: model.calibrationVersion,
  fitDataId: model.fitDataId,
  trainingCutoff: model.trainingCutoff,
  calibrationCutoff: model.calibrationCutoff,
  heads: Object.fromEntries(
    Object.entries(model.heads).map(([type, head]) => [
      type,
      {
        training: head.training,
        probabilityFitted: Boolean(head.occurrence),
        timingFitted: Boolean(head.timing),
        byMask: Object.fromEntries(
          Object.entries(head.byMask).map(([mask, cell]) => [
            mask,
            {
              training: cell.training,
              calibration: cell.calibration,
              probabilityCalibrated: Boolean(cell.probability),
              timingCalibrated: cell.timeAdjustment !== null,
            },
          ]),
        ),
      },
    ]),
  ),
});

const createCounts = () => ({
  opportunities: 0,
  observed: 0,
  positives: 0,
  issued: 0,
  timingIssued: 0,
  scored: 0,
  brier: 0,
  logLoss: 0,
  baselineBrier: 0,
  baselineLogLoss: 0,
  baselineRows: 0,
  timedHits: 0,
  timeAbsoluteError: 0,
  timeBias: 0,
  baselineTimedHits: 0,
  baselineTimeAbsoluteError: 0,
  confusion: { truePositive: 0, falsePositive: 0, trueNegative: 0, falseNegative: 0 },
  reliability: Array.from({ length: 5 }, () => ({ rows: 0, positives: 0, probabilitySum: 0 })),
});

const recordOpportunity = (counts, prediction, label) => {
  counts.opportunities++;
  const p = prediction?.probability;
  if (Number.isFinite(p)) counts.issued++;
  if (Number.isFinite(prediction?.expectedTimeSeconds)) counts.timingIssued++;
  if (!label) return;
  const yes = Number(label.occurred);
  counts.observed++;
  counts.positives += yes;
  if (
    yes &&
    Number.isFinite(prediction?.expectedTimeSeconds) &&
    Number.isFinite(label.timeToEventMs)
  ) {
    const seconds = label.timeToEventMs / 1000;
    const error = prediction.expectedTimeSeconds - seconds;
    counts.timedHits++;
    counts.timeAbsoluteError += Math.abs(error);
    counts.timeBias += error;
    if (Number.isFinite(prediction.baselineTimeSeconds)) {
      counts.baselineTimedHits++;
      counts.baselineTimeAbsoluteError += Math.abs(prediction.baselineTimeSeconds - seconds);
    }
  }
  if (!Number.isFinite(p)) return;
  counts.scored++;
  counts.brier += (p - yes) ** 2;
  counts.logLoss += logLoss(p, yes);
  if (Number.isFinite(prediction.baselineProbability)) {
    counts.baselineRows++;
    counts.baselineBrier += (prediction.baselineProbability - yes) ** 2;
    counts.baselineLogLoss += logLoss(prediction.baselineProbability, yes);
  }
  if (p >= 0.5) counts.confusion[yes ? 'truePositive' : 'falsePositive']++;
  else counts.confusion[yes ? 'falseNegative' : 'trueNegative']++;
  const bin = counts.reliability[Math.min(4, Math.floor(p * 5))];
  bin.rows++;
  bin.positives += yes;
  bin.probabilitySum += p;
};

const summarize = (counts) => {
  const { opportunities, observed, positives, issued, scored, timedHits, confusion } = counts;
  return {
    opportunities,
    observed,
    unobserved: opportunities - observed,
    positives,
    negatives: observed - positives,
    prevalence: mean(positives, observed),
    issued,
    timingIssued: counts.timingIssued,
    scored,
    brier: mean(counts.brier, scored),
    logLoss: mean(counts.logLoss, scored),
    confusion,
    precision: mean(confusion.truePositive, confusion.truePositive + confusion.falsePositive),
    recall: mean(confusion.truePositive, confusion.truePositive + confusion.falseNegative),
    reliability: counts.reliability.map(({ rows, positives, probabilitySum }, index) => ({
      lower: index / 5,
      upper: (index + 1) / 5,
      rows,
      meanProbability: mean(probabilitySum, rows),
      observedFrequency: mean(positives, rows),
    })),
    timedHits,
    conditionalTimeMaeSeconds: mean(counts.timeAbsoluteError, timedHits),
    conditionalTimeBiasSeconds: mean(counts.timeBias, timedHits),
    trainingBaseline: {
      scored: counts.baselineRows,
      brier: mean(counts.baselineBrier, counts.baselineRows),
      logLoss: mean(counts.baselineLogLoss, counts.baselineRows),
      timedHits: counts.baselineTimedHits,
      conditionalTimeMaeSeconds: mean(counts.baselineTimeAbsoluteError, counts.baselineTimedHits),
    },
  };
};

/** Score only targets identified at issue. Keep unavailable labels, abstentions and
 * simultaneous opportunities in their own denominators. Times are conditional on a hit. */
export const evaluateDirectionalEventHoldout = ({ rows, eventArtifact }) => {
  if (eventArtifact && !verifyDirectionalEventArtifactDigest(eventArtifact))
    throw new Error('Invalid frozen directional event artifact or content digest.');
  const byType = Object.fromEntries(directionalEventTypes.map((type) => [type, createCounts()]));
  for (const row of rows) {
    if (
      eventArtifact &&
      (row.decisionAt < eventArtifact.availableAt ||
        [
          'sourceId',
          'instrument',
          'currency',
          'provenance',
          'horizonSeconds',
          'featureVersion',
          'labelVersion',
        ].some((name) => row[name] !== eventArtifact[name]))
    )
      throw new Error('Event holdout must follow the frozen artifact and match its cohort.');
    const opportunities = getDirectionalEventOpportunities(row);
    if (!opportunities.length) continue;
    const predictions = eventArtifact
      ? forecastBitcoinDirection(row, null, eventArtifact).eventHeads
      : {};
    for (const opportunity of opportunities) {
      const predicted = predictions[opportunity.type]?.opportunities?.find(
        (item) =>
          item.id === opportunity.id &&
          item.side === opportunity.side &&
          item.intervalSeconds === opportunity.intervalSeconds &&
          item.deadline === opportunity.deadline,
      );
      recordOpportunity(
        byType[opportunity.type],
        predicted,
        matchDirectionalEvent(row, opportunity),
      );
    }
  }
  return {
    scheduled: rows.length,
    byType: Object.fromEntries(
      Object.entries(byType).map(([type, counts]) => [type, summarize(counts)]),
    ),
  };
};
