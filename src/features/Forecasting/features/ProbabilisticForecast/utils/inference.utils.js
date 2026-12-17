// Bump this when a recorded feature changes meaning. The local scheduler
// also uses it to retire stale closures left behind during a hot reload.
export const openingFeatureVersion = 'opening-features-v3.2';

export const sigmoid = (score) => 1 / (1 + Math.exp(-score));

// An unavailable observation is assigned its training mean after centering.
// An explicit missing flag can learn its effect, and the original null remains
// in the frozen feature vector. No raw indicator is filled with a zero price.
export const standardizedValue = ({ center, scale, missingFlag }, value) => {
  const available = Number.isFinite(value);
  if (missingFlag) return (Number(!available) - center) / scale;
  return available ? (value - center) / scale : 0;
};

export const treeValue = (tree, input, addEffect) => {
  let node = tree;
  while (node.index !== undefined) {
    const child = input[node.index] <= node.threshold ? node.left : node.right;
    addEffect?.(node.index, child.value - node.value);
    node = child;
  }
  return node.value;
};

export const modelScore = (model, features, addEffect) => {
  const input = model.columns.map((column) => standardizedValue(column, features[column.key]));
  let score = model.intercept;
  if (model.algorithm === 'boosted') {
    for (const tree of model.trees) score += treeValue(tree, input, addEffect);
  } else if (model.algorithm === 'logistic') {
    for (let i = 0; i < input.length; i++) {
      const effect = input[i] * model.weights[i];
      score += effect;
      addEffect?.(i, effect);
    }
  } else throw new TypeError('Unsupported prediction algorithm.');
  if (!Number.isFinite(score)) throw new RangeError('Invalid prediction score.');
  return score;
};

export const applyPlatt = (score, platt) =>
  platt ? sigmoid(platt.intercept + platt.slope * score) : null;

const validTree = (node, columns, depth = 0) => {
  if (!Number.isFinite(node?.value)) return false;
  if (node.index === undefined) return !node.left && !node.right;
  return (
    depth < 2 &&
    Number.isSafeInteger(node.index) &&
    node.index >= 0 &&
    node.index < columns.length &&
    Number.isFinite(node.threshold) &&
    validTree(node.left, columns, depth + 1) &&
    validTree(node.right, columns, depth + 1)
  );
};

const validFit = ({ algorithm, intercept, columns, weights, trees, platt, calibrationMethod }) => {
  if (
    !Number.isFinite(intercept) ||
    !Array.isArray(columns) ||
    !columns.length ||
    columns.some(
      (column) =>
        typeof column?.key !== 'string' ||
        !Number.isFinite(column.center) ||
        !Number.isFinite(column.scale) ||
        column.scale <= 0 ||
        typeof column.missingFlag !== 'boolean',
    )
  )
    return false;
  if (
    !['none', 'platt'].includes(calibrationMethod) ||
    (calibrationMethod === 'platt' && !platt) ||
    (platt &&
      (!Number.isFinite(platt.intercept) || !Number.isFinite(platt.slope) || platt.slope < 0))
  )
    return false;
  if (algorithm === 'logistic')
    return (
      Array.isArray(weights) && weights.length === columns.length && weights.every(Number.isFinite)
    );
  return (
    algorithm === 'boosted' &&
    Array.isArray(trees) &&
    trees.length > 0 &&
    trees.every((tree) => validTree(tree, columns))
  );
};

// The caller verifies the artifact digest against immutable storage. A fit on
// earlier outcomes cannot be used before the actual publication receipt.
export const predictProbability = (artifact, features, decisionAt = artifact?.publishedAt) => {
  if (
    artifact?.modelVersion !== 'bitcoin-probabilistic-v3' ||
    artifact.featureSchemaVersion !== openingFeatureVersion ||
    artifact.target !== 'official_settlement_up' ||
    ![
      decisionAt,
      artifact.publishedAt,
      artifact.trainingStart,
      artifact.trainingEnd,
      artifact.validationEnd,
    ].every((time) => Number.isSafeInteger(time) && time > 0) ||
    artifact.trainingStart > artifact.trainingEnd ||
    artifact.trainingEnd >= artifact.validationEnd ||
    artifact.publishedAt > decisionAt ||
    artifact.validationEnd > artifact.publishedAt ||
    !validFit(artifact)
  )
    throw new TypeError('Unavailable or incompatible opening model.');

  const effects = new Map();
  const score = modelScore(artifact, features, (index, effect) => {
    const { key, missingFlag } = artifact.columns[index];
    const feature = missingFlag ? key + ' (missing)' : key;
    effects.set(feature, (effects.get(feature) ?? 0) + effect);
  });
  const rawProbabilityUp = sigmoid(score);
  const plattProbabilityUp = applyPlatt(score, artifact.platt);
  const calibrated = artifact.calibrationMethod === 'platt';
  const probabilityUp = calibrated ? plattProbabilityUp : rawProbabilityUp;
  if (!Number.isFinite(probabilityUp)) throw new RangeError('Invalid calibration.');
  const bucket =
    artifact.validationMetrics?.calibration?.[Math.min(9, Math.floor(10 * probabilityUp))];
  return {
    probabilityUp,
    probabilityDown: 1 - probabilityUp,
    rawProbabilityUp,
    plattProbabilityUp,
    direction: probabilityUp >= 0.5 ? 'UP' : 'DOWN',
    calibrationStatus: calibrated ? 'platt_fitted' : 'uncalibrated',
    validationBin: bucket?.scored ? bucket : null,
    missingFeatures: [
      ...new Set(
        artifact.columns
          .filter((column) => !Number.isFinite(features[column.key]))
          .map((column) => column.key),
      ),
    ],
    // Signed terms of the raw logit. Tree terms follow the observed branch
    // relative to its parent node. These are associations, not causal effects.
    contributions: [...effects]
      .filter(([, effect]) => effect !== 0)
      .map(([feature, effect]) => ({ feature, effect }))
      .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)),
  };
};
