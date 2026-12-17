import {
  nextRoundLeadMs,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { purgeDirectionalBlocks } from '../../DirectionalLearning/utils/directionalFolds.utils.js';
import { TRAINING_POLICY as policy } from './training.config.js';

const validClocks = ({ startsAt, decisionAt, expiresAt, settledAt }) =>
  [startsAt, decisionAt, expiresAt, settledAt].every(
    (value) => Number.isSafeInteger(value) && value > 0,
  ) &&
  startsAt % openingRoundDurationMs === 0 &&
  expiresAt === startsAt + openingRoundDurationMs &&
  startsAt - nextRoundLeadMs <= decisionAt &&
  decisionAt < startsAt &&
  expiresAt <= settledAt;

// The repository is responsible for verifying the official contract and
// frozen packet. Never infer an outcome from a touched price or proxy move.
export const collectExamples = (rows, asOf) => {
  const byRound = new Map();
  const exclusions = {};
  const omit = (reason) => {
    exclusions[reason] = (exclusions[reason] ?? 0) + 1;
  };
  for (const row of rows) {
    if (!row || !validClocks(row)) omit('invalid_clocks');
    else if (row.settledAt > asOf) omit('unavailable_at_fit');
    else if (!['UP', 'DOWN'].includes(row.outcome)) omit('unresolved');
    else if (
      row.valid === false ||
      !row.features ||
      !Object.values(row.features).some(Number.isFinite) ||
      Object.values(row.features).some((value) => value !== null && !Number.isFinite(value))
    )
      omit('invalid_features');
    else if (byRound.has(row.startsAt)) {
      // An ambiguous revision cannot be settled by choosing a row ordering.
      if (byRound.get(row.startsAt)) omit('duplicate_round');
      omit('duplicate_round');
      byRound.set(row.startsAt, null);
    } else
      byRound.set(row.startsAt, {
        ...row,
        labelAvailableAt: row.settledAt,
        proxyAvailableAt: row.proxyAvailableAt <= asOf ? row.proxyAvailableAt : null,
        exposureEndAt: row.expiresAt,
      });
  }
  const examples = [...byRound.values()].filter(Boolean).sort((a, b) => a.startsAt - b.startsAt);
  return { examples, exclusions };
};

const sufficientClasses = (rows) => {
  const up = rows.filter((row) => row.outcome === 'UP').length;
  return Math.min(up, rows.length - up) >= policy.minimumClassCount;
};

// Calibration is fit on predictions from a frozen training fit. Its separate
// selection block compares model/calibration variants before the test opens.
// Existing fold purging also checks delayed settlement receipt clocks.
export const walkForward = (examples) => {
  const { blockRows: width, initialRows, maximumFolds } = policy;
  const folds = [];
  const fullBlocks = Math.floor((examples.length - initialRows) / width);
  for (let block = Math.max(2, fullBlocks - maximumFolds); block < fullBlocks; block++) {
    const testAt = initialRows + block * width;
    const before = (from, to) =>
      purgeDirectionalBlocks(examples.slice(from, to), examples[to].decisionAt);
    const training = before(0, testAt - 2 * width);
    const calibration = before(testAt - 2 * width, testAt - width);
    const selection = before(testAt - width, testAt);
    const test = examples.slice(testAt, testAt + width);
    const stages = { training, calibration, selection, test };
    const periods = Object.fromEntries(
      Object.entries(stages).map(([name, rows]) => [
        name,
        {
          count: rows.length,
          first: rows[0]?.decisionAt ?? null,
          last: rows.at(-1)?.decisionAt ?? null,
          availableAt: rows.reduce((latest, row) => Math.max(latest, row.settledAt), 0) || null,
        },
      ]),
    );
    const purged = testAt - training.length - calibration.length - selection.length;
    const usable =
      training.length >= initialRows * 0.75 &&
      calibration.length >= width * 0.75 &&
      selection.length >= width * 0.75 &&
      sufficientClasses(training) &&
      sufficientClasses(calibration);
    folds.push({ ...stages, periods, purged, usable });
  }
  return folds;
};
