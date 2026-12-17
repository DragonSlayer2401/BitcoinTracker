import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils';

// Size the neighbourhood for a worst-case binomial standard error of 5pp.
// This is a support requirement. Serial dependence and neighbour selection
// make the resulting Wilson bands descriptive, not calibrated guarantees.
export const minimumExamples = Math.ceil(0.25 / 0.05 ** 2);
const isNumber = Number.isFinite;

export const getRecoveryCheckpoint = (remainingSeconds) => {
  const width = remainingSeconds > 60 ? 60 : 10;
  return Math.ceil(remainingSeconds / width) * width;
};

const getRanks = (values) => {
  const sorted = values.filter(isNumber).sort((a, b) => a - b);
  const ranks = new Map();
  sorted.forEach((value, i) => {
    if (!ranks.has(value)) ranks.set(value, i / sorted.length);
  });
  return ranks;
};

// Fit distances separately for each remaining-time checkpoint, using only
// preceding rounds with known outcomes. Ranks avoid hard-coded dollar scales.
export const comparableRounds = (prior, current) => {
  const rows = prior.filter(
    (row) =>
      row.checkpoint === current.checkpoint &&
      row.expiresAt <= current.startsAt &&
      row.knownAt <= current.observedAt &&
      ['UP', 'DOWN'].includes(row.outcome) &&
      isNumber(row.features?.normalizedDistance) &&
      isNumber(row.features.requiredMove) === isNumber(current.features.requiredMove),
  );
  if (!rows.length) return [];
  const distances = rows.map((row) => ({ row, total: 0 }));
  for (const [key, value] of Object.entries(current.features)) {
    if (value == null) continue;
    const ranks = isNumber(value)
      ? getRanks([...rows.map((row) => row.features[key]), value])
      : null;
    for (const item of distances) {
      const other = item.row.features[key];
      if (other == null) item.total += 1;
      else
        item.total += ranks
          ? Math.abs(ranks.get(value) - ranks.get(other))
          : Number(value !== other);
    }
  }
  distances.sort((a, b) => a.total - b.total || b.row.startsAt - a.row.startsAt);
  const k = Math.max(minimumExamples, Math.ceil(rows.length ** (2 / 3)));
  const boundary = distances[k - 1]?.total ?? Infinity;
  return distances.filter((item) => item.total <= boundary).map((item) => item.row);
};

const classify = (interval, previous) => {
  const [low, high] = interval;
  if (high <= 0.1) return 'High loss probability';
  if (high < 0.5) return 'Likely reversal';
  if (previous?.interval?.[0] > high) return 'Deteriorating';
  return low > 0.5 ? 'Supported' : 'Uncertain';
};

export const estimateRecovery = (current, prior, previous = null) => {
  const { direction, openingProbabilityUp, observedAt, checkpoint, features, settlement } = current;
  const base = {
    version: 'official-checkpoint-neighbours-v1',
    direction,
    observedAt,
    checkpoint,
    settlement,
    distanceFromTarget: current.distanceFromTarget,
    remainingVolatility: current.remainingVolatility,
    invalidated: features.invalidated,
    status: 'Insufficient evidence',
    sampleCount: 0,
    probabilityWin: null,
    probabilityUp: null,
    changeSinceOpening: null,
    interval: null,
    calibrationStatus: 'unvalidated',
  };
  if (!['UP', 'DOWN'].includes(direction)) return { ...base, reason: 'missing_call' };
  if (!isNumber(features.normalizedDistance))
    return { ...base, reason: 'missing_spot_target_or_volatility' };
  const neighbours = comparableRounds(prior, current);
  const n = neighbours.length;
  if (n < minimumExamples)
    return { ...base, sampleCount: n, reason: 'insufficient_completed_rounds' };
  const wins = neighbours.filter((row) => row.outcome === direction).length;
  const { interval } = getAccuracyScore(wins, n);
  // Jeffreys smoothing avoids assigning zero mass after a finite run.
  const probabilityWin = (wins + 0.5) / (n + 1);
  const probabilityUp = direction === 'UP' ? probabilityWin : 1 - probabilityWin;
  const previousEstimate = previous?.direction === direction ? previous : null;
  return {
    ...base,
    status: classify(interval, previousEstimate),
    sampleCount: n,
    wins,
    interval,
    probabilityWin,
    probabilityUp,
    changeSinceOpening: isNumber(openingProbabilityUp)
      ? probabilityWin - (direction === 'UP' ? openingProbabilityUp : 1 - openingProbabilityUp)
      : null,
  };
};
