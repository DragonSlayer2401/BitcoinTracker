// @ts-check
// Fixed-budget depth-one squared-error boosting, considered only after a
// development-only chart limitation. No tree library is needed at inference.
export const fitDirectionalStumps = (rows, names) => {
  const eligible = rows.filter((row) =>
    names.some((name) => Number.isFinite(row.featureValues[name])),
  );
  if (!eligible.length) return null;
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const intercept = mean(eligible.map((row) => row.displacement));
  const residuals = eligible.map((row) => row.displacement - intercept);
  const splits = [];
  for (const name of names) {
    const values = eligible
      .map((row) => row.featureValues[name])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    for (const threshold of new Set(
      [0.25, 0.5, 0.75].map((p) => values[Math.floor((values.length - 1) * p)]),
    )) {
      if (!Number.isFinite(threshold)) continue;
      const branches = eligible.map((row) =>
        !Number.isFinite(row.featureValues[name]) ? 2 : Number(row.featureValues[name] > threshold),
      );
      if (![0, 1].every((side) => branches.filter((branch) => branch === side).length >= 4))
        continue;
      splits.push({ name, threshold, branches });
    }
  }
  const stumps = [];
  for (let iteration = 0; iteration < 8; iteration++) {
    let best = null,
      gain = 0;
    for (const split of splits) {
      const sums = [0, 0, 0],
        counts = [0, 0, 0];
      split.branches.forEach((side, index) => {
        sums[side] += residuals[index];
        counts[side]++;
      });
      const score = sums.reduce((sum, total, side) => sum + total ** 2 / (counts[side] || 1), 0);
      if (score > gain) {
        best = { split, steps: sums.map((total, side) => (0.15 * total) / (counts[side] || 1)) };
        gain = score;
      }
    }
    if (!best) break;
    const {
      split: { name, threshold, branches },
      steps,
    } = best;
    branches.forEach((side, index) => {
      residuals[index] -= steps[side];
    });
    stumps.push({ name, threshold, steps });
  }
  return stumps.length ? { intercept, stumps } : null;
};

export const predictDirectionalStumps = (model, values) => {
  if (!model?.stumps.some(({ name }) => Number.isFinite(values[name]))) return null;
  const meanDisplacement = model.stumps.reduce(
    (sum, { name, threshold, steps }) =>
      sum + steps[!Number.isFinite(values[name]) ? 2 : Number(values[name] > threshold)],
    model.intercept,
  );
  return { meanDisplacement, expectedMagnitude: Math.abs(meanDisplacement) };
};
