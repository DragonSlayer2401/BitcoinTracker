// @ts-check
import {
  classProbabilities,
  directionalCoverageMask,
  encodeDirectionalFeatures,
  linearScore,
  predictDirectionalHeads,
  quantileLevels,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js';

export const directionIndex = (displacement) => Math.sign(displacement) + 1;
const sum = (values) => values.reduce((total, value) => total + value, 0);
const average = (values) => sum(values) / values.length;

const fitColumns = (rows, names) =>
  names.flatMap((name) => {
    const observations = rows.map((row) => row.featureValues?.[name]).filter(Number.isFinite);
    // A column observed on fewer than four separated training examples is unsupported.
    if (observations.length < 4) return [];
    const mean = average(observations);
    const scale = Math.sqrt(average(observations.map((value) => (value - mean) ** 2))) || 1;
    return [{ name, mean, scale }];
  });

// Full-batch deterministic optimization with L2 shrinkage on slopes. All loss
// functions share feature encoding, fixed budgets and a training-only USD scale.
const fitHead = (rows, names, adjusted) => {
  const columns = fitColumns(rows, names);
  if (!columns.length) return null;
  const observed = rows.filter((row) =>
    columns.some(({ name }) => Number.isFinite(row.featureValues?.[name])),
  );
  const scaleUsd = average(observed.map((row) => Math.abs(row.displacement))) || 1;
  const examples = observed.map((row) => ({
    x: encodeDirectionalFeatures(columns, row.featureValues),
    observedClass: directionIndex(row.displacement),
    location: (row.displacement - (row.chart?.location ?? 0)) / scaleUsd,
    magnitude: (Math.abs(row.displacement) - (row.chart?.magnitude ?? 0)) / scaleUsd,
    offset: row.chart?.logits ?? [0, 0, 0],
  }));
  const width = examples[0].x.length;
  const zeros = () => Array(width).fill(0);
  const meanStart = (key) => [average(examples.map((row) => row[key])), ...zeros().slice(1)];
  const location = meanStart('location');
  const magnitude = meanStart('magnitude');
  const classWeights = Array.from({ length: 3 }, zeros);
  const ordered = examples.map((row) => row.location).sort((a, b) => a - b);
  const quantiles = adjusted
    ? []
    : quantileLevels.map((level) => [
        ordered[Math.floor((ordered.length - 1) * level)],
        ...zeros().slice(1),
      ]);
  const weights = [location, magnitude, ...classWeights, ...quantiles];
  const step = 1 / (1 + average(examples.map(({ x }) => sum(x.map((value) => value ** 2)))));
  for (let iteration = 0; iteration < 100; iteration++) {
    const gradients = weights.map(zeros);
    for (const { x, observedClass, location: target, magnitude: amount, offset } of examples) {
      const probabilities = classProbabilities(
        classWeights.map((coefficients, index) => offset[index] + linearScore(coefficients, x)),
      );
      const residuals = [
        linearScore(location, x) - target,
        linearScore(magnitude, x) - amount,
        ...probabilities.map((value, index) => value - Number(index === observedClass)),
        ...quantiles.map((coefficients, index) => {
          const prediction = linearScore(coefficients, x);
          return prediction === target ? 0 : Number(prediction > target) - quantileLevels[index];
        }),
      ];
      residuals.forEach((residual, head) => {
        for (let column = 0; column < width; column++)
          gradients[head][column] += residual * x[column];
      });
    }
    weights.forEach((coefficients, head) => {
      // The diminishing pinball step handles the nonsmooth quantile objective.
      const rate = head >= 5 ? step / Math.sqrt(1 + iteration / 8) : step;
      for (let i = 0; i < width; i++)
        coefficients[i] -=
          rate * (gradients[head][i] / examples.length + (i ? 0.05 * coefficients[i] : 0));
    });
  }
  return { columns, scaleUsd, location, magnitude, classWeights, quantiles };
};

export const fitDirectionalHead = (rows, names) => fitHead(rows, names, false);
export const fitConfirmationResiduals = (rows, names) => fitHead(rows, names, true);

/** Fit temperature on a later, embargoed block only. Smooth toward a Laplace
 * class prior from those same separated decisions. No test observations enter. */
const calibrateMask = (examples) => {
  const counts = [0, 1, 2].map(
    (index) => examples.filter(({ outcome }) => outcome === index).length,
  );
  const dates = new Set(examples.map(({ row }) => Math.floor(row.decisionAt / 86400000))).size;
  if (examples.length < 12 || dates < 2 || Math.min(...counts) < 3)
    return {
      calibration: null,
      rows: examples.length,
      dates,
      counts,
      cutoff: null,
      reason: 'insufficient-separated-calibration-or-class-support',
    };
  const prior = counts.map((count) => (count + 1) / (examples.length + 3));
  const weight = examples.length / (examples.length + 12);
  let bestLoss = Infinity;
  let temperature = 1;
  for (const candidate of [1, 0.5, 0.75, 1.5, 2, 4]) {
    const loss = -sum(
      examples.map(({ logits, outcome }) => {
        const p = classProbabilities(logits, candidate)[outcome];
        return Math.log(Math.max(1e-6, weight * p + (1 - weight) * prior[outcome]));
      }),
    );
    if (loss < bestLoss) {
      bestLoss = loss;
      temperature = candidate;
    }
  }
  const cutoff = examples.reduce((latest, { row }) => Math.max(latest, row.labelAvailableAt), 0);
  return {
    calibration: { temperature, prior, weight },
    rows: examples.length,
    dates,
    counts,
    cutoff,
    reason: null,
  };
};

export const fitDirectionalCalibration = (model, rows) => {
  const groups = new Map();
  const scored = [];
  for (const row of rows) {
    const raw = predictDirectionalHeads(model, row.featureValues);
    if (!raw) continue;
    const mask = directionalCoverageMask(row.featureValues, model.coverage.names);
    if (!groups.has(mask)) groups.set(mask, []);
    groups.get(mask).push({ logits: raw.logits, outcome: directionIndex(row.displacement), row });
    scored.push(row);
  }
  const byMask = {},
    support = {};
  let cutoff = null;
  for (const [mask, examples] of groups) {
    const { calibration, ...summary } = calibrateMask(examples);
    support[mask] = summary;
    if (calibration) {
      byMask[mask] = calibration;
      cutoff = Math.max(cutoff ?? 0, summary.cutoff);
    }
  }
  return {
    calibration: cutoff ? { byMask } : null,
    cutoff,
    support,
    rows: scored.length,
    dates: new Set(scored.map(({ decisionAt }) => Math.floor(decisionAt / 86400000))).size,
    counts: [0, 1, 2].map(
      (index) => scored.filter((row) => directionIndex(row.displacement) === index).length,
    ),
  };
};
