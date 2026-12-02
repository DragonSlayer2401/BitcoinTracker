// @ts-check
import {
  directionalFeatureGroups,
  directionalFeatureVersion,
  directionalHorizons,
  directionalLabelVersion,
} from './directionalFeatures.utils.js';

export const directionalModelVersion = 'directional-linear-stack-v1';
export const directionalCalibrationVersion = 'directional-temperature-shrinkage-v1';
export const directionClasses = Object.freeze(['down', 'neutral', 'up']);
export const quantileLevels = Object.freeze([0.1, 0.5, 0.9]);
const featureNames = Object.values(directionalFeatureGroups).flat();
export const directionalCoverageMask = (values, names = featureNames) =>
  names.map((name) => (Number.isFinite(values?.[name]) ? '1' : '0')).join('');

// Impute the training mean and include a separate missingness flag for each column.
// The standardized range is frozen to bound extrapolation beyond the fitted scale.
export const encodeDirectionalFeatures = (columns, values) => [
  1,
  ...columns.flatMap(({ name, mean, scale }) =>
    Number.isFinite(values?.[name])
      ? [Math.max(-5, Math.min(5, (values[name] - mean) / scale)), 0]
      : [0, 1],
  ),
];

export const linearScore = (weights, features) =>
  weights.reduce((sum, weight, index) => sum + weight * features[index], 0);

export const classProbabilities = (logits, temperature = 1) => {
  const largest = Math.max(...logits);
  const weights = logits.map((score) => Math.exp((score - largest) / temperature));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
};

const predictHead = (head, values) => {
  if (!head.columns.some(({ name }) => Number.isFinite(values?.[name]))) return null;
  const encoded = encodeDirectionalFeatures(head.columns, values);
  return {
    location: head.scaleUsd * linearScore(head.location, encoded),
    magnitude: head.scaleUsd * linearScore(head.magnitude, encoded),
    quantiles: head.quantiles.map((weights) => head.scaleUsd * linearScore(weights, encoded)),
    logits: head.classWeights.map((weights) => linearScore(weights, encoded)),
  };
};

/** Exposes the same uncalibrated chart scores to the forward-only trainer and runtime. */
export const predictDirectionalHeads = (model, featureValues) => {
  if (
    model.coverage &&
    !model.coverage.byMask[directionalCoverageMask(featureValues, model.coverage.names)]
  )
    return null;
  const base = predictHead(model.base, featureValues);
  if (!base || !model.adjustment) return base;
  const adjustment = predictHead(model.adjustment, featureValues);
  if (!adjustment) return null;
  return {
    location: base.location + adjustment.location,
    magnitude: base.magnitude + adjustment.magnitude,
    // Confirmation moves the location of the chart's conditional distribution.
    quantiles: base.quantiles.map((quantile) => quantile + adjustment.location),
    logits: base.logits.map((score, index) => score + adjustment.logits[index]),
  };
};

const finiteWeights = (weights, length) =>
  Array.isArray(weights) && weights.length === length && weights.every(Number.isFinite);

const isHead = (head, allowed, quantiles) => {
  if (
    !Array.isArray(head?.columns) ||
    !head.columns.length ||
    !(head.scaleUsd > 0) ||
    !Number.isFinite(head.scaleUsd)
  )
    return false;
  const { columns } = head;
  const width = 1 + columns.length * 2;
  return (
    new Set(columns.map((column) => column?.name)).size === columns.length &&
    columns.every(
      (column) =>
        column &&
        allowed.includes(column.name) &&
        Number.isFinite(column.mean) &&
        Number.isFinite(column.scale) &&
        column.scale > 0,
    ) &&
    [head.location, head.magnitude].every((weights) => finiteWeights(weights, width)) &&
    Array.isArray(head.quantiles) &&
    head.quantiles.length === quantiles &&
    head.quantiles.every((weights) => finiteWeights(weights, width)) &&
    Array.isArray(head.classWeights) &&
    head.classWeights.length === 3 &&
    head.classWeights.every((weights) => finiteWeights(weights, width))
  );
};

const atLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;
const supportsCalibrator = (artifact, mask) => {
  const sample = artifact.support.calibrationByMask?.[mask];
  return (
    sample &&
    atLeast(sample.rows, 12) &&
    atLeast(sample.dates, 2) &&
    sample.dates <= sample.rows &&
    sample.rows <= artifact.support.calibrationRows &&
    sample.dates <= artifact.support.calibrationDates &&
    sample.reason === null &&
    atLeast(sample.cutoff, artifact.trainingCutoff + 1) &&
    sample.cutoff <= artifact.calibrationCutoff &&
    Array.isArray(sample.counts) &&
    sample.counts.length === 3 &&
    sample.counts.every((count) => atLeast(count, 3)) &&
    sample.counts.reduce((sum, count) => sum + count, 0) === sample.rows
  );
};

export const isDirectionalArtifact = (artifact) => {
  const coverage = artifact?.model?.coverage;
  if (
    artifact?.modelVersion !== directionalModelVersion ||
    artifact.status !== 'research' ||
    artifact.featureVersion !== directionalFeatureVersion ||
    artifact.labelVersion !== directionalLabelVersion ||
    artifact.sourceId !== 'cf-brti' ||
    artifact.instrument !== 'BRTI' ||
    artifact.currency !== 'USD' ||
    !directionalHorizons.includes(artifact.horizonSeconds) ||
    !['original-recording', 'synthetic-fixture'].includes(artifact.provenance) ||
    typeof artifact.id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(artifact.id) ||
    ![artifact.labelVersion, artifact.datasetId].every(
      (id) => typeof id === 'string' && id.length,
    ) ||
    !Number.isSafeInteger(artifact.trainingCutoff) ||
    artifact.trainingCutoff <= 0 ||
    !Number.isSafeInteger(artifact.availableAt) ||
    artifact.availableAt < artifact.trainingCutoff ||
    artifact.calibrationVersion !== directionalCalibrationVersion ||
    !atLeast(artifact.support?.trainingRows, 12) ||
    !atLeast(artifact.support.trainingDates, 3) ||
    !atLeast(artifact.support.confirmationRows, 8) ||
    !atLeast(artifact.support.confirmationDates, 2) ||
    !atLeast(artifact.support.calibrationRows, 0) ||
    !atLeast(artifact.support.calibrationDates, 0) ||
    artifact.support.trainingDates > artifact.support.trainingRows ||
    artifact.support.confirmationDates > artifact.support.confirmationRows ||
    artifact.support.calibrationDates > artifact.support.calibrationRows ||
    !Array.isArray(coverage?.names) ||
    coverage.names.length !== featureNames.length ||
    !featureNames.every((name, index) => name === coverage.names[index]) ||
    !Object.keys(coverage.byMask ?? {}).length ||
    !Object.entries(coverage.byMask).every(
      ([mask, support]) =>
        mask.length === featureNames.length &&
        /^[01]+$/.test(mask) &&
        Number.isSafeInteger(support?.training) &&
        support.training >= 4 &&
        support.training <= artifact.support.trainingRows &&
        Number.isSafeInteger(support.confirmation) &&
        support.confirmation >= 4 &&
        support.confirmation <= artifact.support.confirmationRows,
    ) ||
    !isHead(
      artifact.model?.base,
      [...directionalFeatureGroups.structure, ...directionalFeatureGroups.pattern],
      3,
    ) ||
    !isHead(
      artifact.model?.adjustment,
      [...directionalFeatureGroups.indicators, ...directionalFeatureGroups.pressure],
      0,
    )
  )
    return false;
  if (artifact.calibrationStatus === 'unsupported')
    return artifact.calibration === null && artifact.calibrationCutoff === null;
  const masks = Object.entries(artifact.calibration?.byMask ?? {});
  return (
    artifact.calibrationStatus === 'calibrated' &&
    Number.isSafeInteger(artifact.calibrationCutoff) &&
    artifact.calibrationCutoff > artifact.trainingCutoff &&
    artifact.availableAt >= artifact.calibrationCutoff &&
    masks.length > 0 &&
    masks.every(
      ([mask, calibration]) =>
        coverage.byMask[mask] &&
        supportsCalibrator(artifact, mask) &&
        calibration &&
        Number.isFinite(calibration.temperature) &&
        calibration.temperature > 0 &&
        finiteWeights(calibration.prior, 3) &&
        calibration.prior.every((p) => p > 0 && p < 1) &&
        Math.abs(calibration.prior.reduce((sum, p) => sum + p, 0) - 1) < 1e-9 &&
        Number.isFinite(calibration.weight) &&
        calibration.weight > 0 &&
        calibration.weight < 1,
    )
  );
};

export const scoreDirectionalModel = (model, calibrators, featureValues) => {
  const calibration =
    calibrators?.byMask[directionalCoverageMask(featureValues, model.coverage.names)];
  const raw = predictDirectionalHeads(model, featureValues);
  if (
    !raw ||
    ![raw.location, raw.magnitude, ...raw.quantiles, ...raw.logits].every(Number.isFinite)
  )
    return null;
  const [p10, p50, p90] = raw.quantiles.toSorted((left, right) => left - right);
  const fitted = calibration && classProbabilities(raw.logits, calibration.temperature);
  return {
    probabilities: calibration
      ? Object.fromEntries(
          directionClasses.map((name, index) => [
            name,
            calibration.weight * fitted[index] +
              (1 - calibration.weight) * calibration.prior[index],
          ]),
        )
      : null,
    meanDisplacement: raw.location,
    medianDisplacement: p50,
    expectedMagnitude: Math.max(Math.abs(raw.location), raw.magnitude),
    quantiles: { p10, p50, p90 },
  };
};

/** Score a frozen combined artifact. The request adapter verifies the cohort, clocks and conflict veto. */
export const scoreDirectionalArtifact = (artifact, featureValues) =>
  isDirectionalArtifact(artifact)
    ? scoreDirectionalModel(artifact.model, artifact.calibration, featureValues)
    : null;
