import { encodeTraining } from '../../ProbabilisticLearning/utils/logistic.utils';
import { fitBoosted } from '../../ProbabilisticLearning/utils/boosting.utils';
import { TRAINING_POLICY as policy } from '../../ProbabilisticLearning/utils/training.config';
import { selectCalibration } from '../../ProbabilisticLearning/utils/experiments.utils';
import {
  evaluateContextFit,
  scoreContextTest,
} from '../../ContextualLearning/utils/contextFit.utils';
import { contextResearchKeys } from './featureRegistry.utils';
import { researchFeatureVersion } from './contextMeasurements.utils';

// One additional shadow head. Trees select splits, including nonlinear
// interactions. No outcome from the final test block selects a feature.
export const fitExpandedModel = ({ training, calibration, selection, test }) => {
  const encoded = encodeTraining(training, contextResearchKeys);
  const varying = new Set(
    encoded.filter(({ column }) => !column.missingFlag).map(({ column }) => column.key),
  );
  const inputs = encoded.filter(({ column }) => varying.has(column.key));
  if (!inputs.length) return { reason: 'no_varying_inputs' };
  const required =
    policy.minimumLeaf *
    2 ** policy.treeDepth *
    Math.ceil(Math.log2(1 + inputs.length * (policy.treeBins - 1)));
  if (training.length < required) return { reason: 'insufficient_split_support', required };
  const fit = fitBoosted(training, inputs);
  if (!fit.trees.some((tree) => tree.index !== undefined)) return { reason: 'no_selected_splits' };
  const { model, rawBrier, plattBrier } = selectCalibration(fit, calibration, selection);
  const selected = new Set();
  const visit = (node) => {
    if (node.index === undefined) return;
    selected.add(node.index);
    visit(node.left);
    visit(node.right);
  };
  fit.trees.forEach(visit);
  // Eliminate unused encoded columns and remap split indices atomically.
  const indices = [...selected].sort((a, b) => a - b);
  if (!indices.some((index) => !fit.columns[index].missingFlag))
    return { reason: 'no_selected_measurements' };
  const remap = (node) =>
    node.index === undefined
      ? node
      : {
          ...node,
          index: indices.indexOf(node.index),
          left: remap(node.left),
          right: remap(node.right),
        };
  const reduced = {
    ...model,
    columns: indices.map((i) => fit.columns[i]),
    trees: fit.trees.map(remap),
    projection: researchFeatureVersion,
  };
  const scores = scoreContextTest(training, test, (features) =>
    predictExpandedModel(reduced, features),
  );
  return {
    model: reduced,
    metrics: {
      required,
      rawBrier,
      plattBrier,
      eligible: inputs.length,
      selected: indices.length,
      test: scores,
    },
  };
};

export const predictExpandedModel = (model, features) => {
  if (
    model?.projection !== researchFeatureVersion ||
    !features ||
    model.algorithm !== 'boosted' ||
    !model.columns.every((column) => contextResearchKeys.includes(column.key))
  )
    return null;
  return evaluateContextFit('expanded', model, features);
};
