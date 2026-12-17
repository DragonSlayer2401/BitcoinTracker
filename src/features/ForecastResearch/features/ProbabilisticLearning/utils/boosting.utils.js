import {
  sigmoid,
  treeValue,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { baseLogit, labels } from './logistic.utils.js';
import { TRAINING_POLICY as policy } from './training.config.js';

// Quantile cut points come from this training window only. Reuse the integer
// bin assignments for every tree and serialize real thresholds for inference.
const quantileBins = ({ values }) => {
  const sorted = values.slice().sort();
  const edges = new Set();
  for (let i = 1; i < policy.treeBins; i++) {
    const edge = sorted[Math.ceil((i * sorted.length) / policy.treeBins) - 1];
    if (edge < sorted.at(-1)) edges.add(edge);
  }
  const thresholds = [...edges];
  const ids = Uint8Array.from(values, (value) => {
    let index = 0;
    while (index < thresholds.length && value > thresholds[index]) index++;
    return index;
  });
  return { thresholds, ids };
};

const reduction = (residual, curvature) => residual ** 2 / (curvature + policy.leafPenalty);

const growTree = (indices, bins, residuals, curvatures, depth) => {
  let gradient = 0,
    hessian = 0;
  for (const i of indices) {
    gradient += residuals[i];
    hessian += curvatures[i];
  }
  const value = (policy.shrinkage * gradient) / (hessian + policy.leafPenalty);
  if (depth >= policy.treeDepth || indices.length < 2 * policy.minimumLeaf) return { value };
  let split = null;
  let best = reduction(gradient, hessian);
  for (let index = 0; index < bins.length; index++) {
    const { thresholds, ids } = bins[index];
    const g = new Float64Array(policy.treeBins),
      h = new Float64Array(policy.treeBins),
      n = new Uint32Array(policy.treeBins);
    for (const i of indices) {
      const bin = ids[i];
      g[bin] += residuals[i];
      h[bin] += curvatures[i];
      n[bin]++;
    }
    let leftCount = 0,
      leftG = 0,
      leftH = 0;
    for (let bin = 0; bin < thresholds.length; bin++) {
      leftCount += n[bin];
      leftG += g[bin];
      leftH += h[bin];
      if (Math.min(leftCount, indices.length - leftCount) < policy.minimumLeaf) continue;
      const gain = reduction(leftG, leftH) + reduction(gradient - leftG, hessian - leftH);
      if (gain > best) {
        split = { index, bin, threshold: thresholds[bin] };
        best = gain;
      }
    }
  }
  if (!split) return { value };
  const { index, bin, threshold } = split;
  const left = [],
    right = [];
  for (const i of indices) (bins[index].ids[i] <= bin ? left : right).push(i);
  return {
    value,
    index,
    threshold,
    left: growTree(left, bins, residuals, curvatures, depth + 1),
    right: growTree(right, bins, residuals, curvatures, depth + 1),
  };
};

// Logistic gradient boosting, with regularized Newton leaf updates.
export const fitBoosted = (rows, encoded) => {
  const target = labels(rows);
  const intercept = baseLogit(target);
  const bins = encoded.map(quantileBins);
  const indices = rows.map((_, i) => i);
  const scores = new Float64Array(rows.length).fill(intercept);
  const residuals = new Float64Array(rows.length),
    curvatures = new Float64Array(rows.length);
  const trees = [];
  for (let step = 0; step < policy.trees; step++) {
    for (const i of indices) {
      const probability = sigmoid(scores[i]);
      residuals[i] = target[i] - probability;
      curvatures[i] = probability * (1 - probability);
    }
    const tree = growTree(indices, bins, residuals, curvatures, 0);
    trees.push(tree);
    // During fitting use the same branch traversal as inference. Only split
    // features need to be materialized in the row.
    const keys = new Set();
    const collect = (node) => {
      if (node.index === undefined) return;
      keys.add(node.index);
      collect(node.left);
      collect(node.right);
    };
    collect(tree);
    const input = [];
    for (const i of indices) {
      for (const key of keys) input[key] = encoded[key].values[i];
      scores[i] += treeValue(tree, input);
    }
  }
  return { algorithm: 'boosted', columns: encoded.map((entry) => entry.column), intercept, trees };
};
