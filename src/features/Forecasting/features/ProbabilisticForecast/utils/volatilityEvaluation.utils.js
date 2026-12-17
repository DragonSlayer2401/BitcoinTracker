import jStat from 'jstat';
import {
  average,
  standardDeviation,
  summarize,
  minimumDistributionRows,
} from './distributionStats.utils';

const alpha = 0.1;
const normal = jStat.normal.inv(1 - alpha, 0, 1);
const heavyTail = jStat.studentt.inv(1 - alpha, 5) * Math.sqrt(3 / 5);
const scaledVolatility = (row, key = 'volatility_realizedVolatility30') => {
  const value = row.features?.[key];
  return Number.isFinite(value) && value > 0 ? value * Math.sqrt(row.horizonMinutes) : null;
};

const fitIntervals = (history) => {
  const population = summarize(history.map((row) => row.terminalReturn));
  const recent = history.slice(-96);
  const rolling = standardDeviation(recent.map((row) => row.terminalReturn));
  const byRegime = new Map();
  const residuals = history.flatMap((row) => {
    const scale = scaledVolatility(row);
    return scale ? [(row.terminalReturn - population.mean) / scale] : [];
  });
  const innovations = residuals.length >= minimumDistributionRows ? summarize(residuals) : null;
  return (row) => {
    const mean = population.mean;
    const sigma = scaledVolatility(row);
    const ewma = scaledVolatility(row, 'volatility_ewma');
    const regime = row.evidence?.regime;
    if (regime && !byRegime.has(regime)) {
      const group = history.filter((other) => other.evidence?.regime === regime);
      byRegime.set(
        regime,
        group.length >= minimumDistributionRows
          ? summarize(group.map((other) => other.terminalReturn))
          : null,
      );
    }
    const interval = (width) =>
      Number.isFinite(width) ? { lower: mean - width, upper: mean + width } : null;
    return {
      squareRootNormal: sigma ? interval(normal * sigma) : null,
      empiricalHorizon: population,
      rolling: interval(rolling * normal),
      ewma: ewma ? interval(ewma * normal) : null,
      regime: byRegime.get(regime),
      historicalScaling:
        innovations && sigma ? interval(normal * sigma * innovations.volatility) : null,
      studentT5: interval(heavyTail * population.volatility),
      // Exact quantiles of the empirical resampling distribution avoid
      // Monte Carlo variability when replaying the stored residual pool.
      residualResampling:
        innovations && sigma
          ? {
              lower: mean + sigma * innovations.lower,
              upper: mean + sigma * innovations.upper,
            }
          : null,
    };
  };
};

// Walk forward one UTC day at a time. Purge any label not available by
// that day's first forecast. Width and coverage are both necessary because
// an arbitrarily wide interval can always appear to perform well.
export const evaluateVolatility = (rows, comparable) => {
  const scores = {};
  const joint = { scored: 0, brier: 0, opening: 0, closing: 0, difference: 0 };
  let reference;
  let day = null,
    predict = null,
    folds = 0;
  const record = (key, interval, value) => {
    const tally = (scores[key] ??= { scored: 0, hits: 0, width: 0, loss: 0 });
    if (!interval) return;
    const { lower, upper } = interval;
    tally.scored++;
    tally.hits += Number(value >= lower && value <= upper);
    tally.width += upper - lower;
    tally.loss += upper - lower + Math.max(0, lower - value, value - upper) / alpha;
  };
  for (const [i, row] of rows.entries()) {
    const bucket = Math.floor(row.startsAt / 86400000);
    if (day !== bucket) {
      const history = rows.slice(0, i).filter((other) => other.settledAt <= row.decisionAt);
      predict = history.length >= minimumDistributionRows ? fitIntervals(history) : null;
      reference = history.slice(-960);
      day = bucket;
      if (predict) folds++;
    }
    if (!predict) continue;
    // Score the same paired-window estimator used in live shadow forecasts.
    // Only the earlier day's reference panel supplies prices and labels.
    const matches = comparable(reference, row);
    const probability = average(matches.map((other) => Number(other.outcome === 'UP')));
    joint.brier += (probability - Number(row.outcome === 'UP')) ** 2;
    joint.scored++;
    const covered = (read) => {
      const interval = summarize(matches.map(read));
      const observed = read(row);
      return Number(observed >= interval.lower && observed <= interval.upper);
    };
    joint.opening += covered((other) => other.openingRatio);
    joint.closing += covered((other) => other.closingRatio);
    joint.difference += covered((other) => other.closingRatio - other.openingRatio);
    const intervals = predict(row);
    intervals.conditionalEmpirical = summarize(matches.map((other) => other.terminalReturn));
    const paired = Object.values(intervals).every(Boolean);
    for (const [name, interval] of Object.entries(intervals)) {
      record(name, interval, row.terminalReturn);
      if (paired) record('paired_' + name, interval, row.terminalReturn);
    }
  }
  return {
    folds,
    nominalCoverage: 1 - 2 * alpha,
    target: 'log(official_close/coinbase_anchor)',
    jointWindows: joint.scored
      ? {
          scored: joint.scored,
          brier: joint.brier / joint.scored,
          openingCoverage: joint.opening / joint.scored,
          closingCoverage: joint.closing / joint.scored,
          differenceCoverage: joint.difference / joint.scored,
        }
      : null,
    methods: Object.fromEntries(
      Object.entries(scores).map(([name, score]) => [
        name,
        {
          scored: score.scored,
          coverage: score.scored ? score.hits / score.scored : null,
          meanWidth: score.scored ? score.width / score.scored : null,
          intervalScore: score.scored ? score.loss / score.scored : null,
        },
      ]),
    ),
  };
};

// Descriptive comparisons, with explicit missing counts. A difference here
// need not survive the held-out ablation of the same feature family.
export const evaluateConflicts = (rows) => {
  const keys = [
    ...new Set(
      rows.flatMap((row) =>
        Object.keys(row.features ?? {}).filter((key) => key.startsWith('conflict_')),
      ),
    ),
  ];
  const metrics = (sample) => {
    const moving = sample.filter(
      (row) =>
        Number.isFinite(row.features.momentum_return15) && row.features.momentum_return15 !== 0,
    );
    const continuation = average(
      moving.map((row) => Number(row.features.momentum_return15 > 0 === (row.outcome === 'UP'))),
    );
    return {
      count: sample.length,
      directionalCount: moving.length,
      continuation,
      reversal: continuation === null ? null : 1 - continuation,
      volatility: standardDeviation(sample.map((row) => row.returnValue)),
      meanReturn: average(sample.map((row) => row.returnValue)),
    };
  };
  return Object.fromEntries(
    keys.map((key) => {
      const available = rows.filter((row) => Number.isFinite(row.features?.[key]));
      return [
        key,
        {
          missing: rows.length - available.length,
          present: metrics(available.filter((row) => row.features[key] !== 0)),
          absent: metrics(available.filter((row) => row.features[key] === 0)),
        },
      ];
    }),
  );
};
