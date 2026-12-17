import { mean, pairedInterval } from './probabilityScores.utils.js';

const positive = (value) => Number.isFinite(value) && value > 0;
const targets = ['close', 'proxyClose'];

// An unchanged Coinbase observation is the zero-drift price benchmark.
// Compare it with the training mean relative move to each window separately.
// Neither objective contributes a label to the settlement classifier.
export const priceBenchmarks = ({ training, calibration, test }) =>
  targets.flatMap((target) => {
    const available = training.filter(
      (row) =>
        positive(row.anchor?.price) &&
        positive(row[target]) &&
        (target === 'close' ||
          (Number.isSafeInteger(row.proxyAvailableAt) &&
            row.proxyAvailableAt >= row.expiresAt &&
            row.proxyAvailableAt < calibration[0].decisionAt)),
    );
    if (!available.length) return [];
    const ratio = mean(available.map((row) => row[target] / row.anchor.price));
    return test.flatMap((row) => {
      const price = row.anchor?.price;
      if (!positive(price) || !positive(row[target])) return [];
      if (
        target === 'proxyClose' &&
        (!Number.isSafeInteger(row.proxyAvailableAt) || row.proxyAvailableAt < row.expiresAt)
      )
        return [];
      return [
        {
          startsAt: row.startsAt,
          target,
          randomWalk: price - row[target],
          empirical: ratio * price - row[target],
        },
      ];
    });
  });

export const scorePrices = (rows) =>
  Object.fromEntries(
    targets.map((target) => {
      const pairs = rows.filter((row) => row.target === target);
      const errors = (name) => ({
        mae: mean(pairs.map((row) => Math.abs(row[name]))),
        rmse: pairs.length ? Math.sqrt(mean(pairs.map((row) => row[name] ** 2))) : null,
      });
      return [
        target === 'close' ? 'officialClosingAverage' : 'coinbaseClosingAverage',
        {
          scored: pairs.length,
          randomWalk: errors('randomWalk'),
          empirical: errors('empirical'),
          maeReduction: pairedInterval(
            pairs,
            (row) => Math.abs(row.randomWalk) - Math.abs(row.empirical),
          ),
        },
      ];
    }),
  );
