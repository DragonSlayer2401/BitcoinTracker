// @ts-check
import { freezeEvidence } from './chartPatterns.utils.js';
import { describeDirectionalEvidence } from './directionalEvidence.utils.js';
import {
  scoreDirectionalEventHeads,
  validateDirectionalEventHeads,
} from './directionalEventScoring.utils.js';
import {
  directionalEventTypes,
  directionalFeatureGroups,
  directionalFeatureVersion,
  directionalHorizons,
  directionalLabelVersion,
  getDirectionalInterval,
} from './directionalFeatures.utils.js';
import {
  directionalCoverageMask,
  isDirectionalArtifact,
  scoreDirectionalModel,
} from './directionalScoring.utils.js';

// Preserve the documented output for calls made with a legacy movement-only artifact.
const unsupportedEvents = freezeEvidence(
  Object.fromEntries(
    directionalEventTypes.map((type) => [
      type,
      {
        definitionVersion: directionalLabelVersion,
        status: 'unsupported',
        reason: 'no_fitted_event_head',
        fittedSamples: 0,
        probability: null,
        expectedTimeSeconds: null,
      },
    ]),
  ),
);
const noPaths = freezeEvidence({
  status: 'unavailable',
  reason: 'no_joint_path_model',
  paths: null,
});
const featureNames = Object.values(directionalFeatureGroups).flat();
const conflictNames = [
  'conflicting_regime',
  'opposing_parent_timeframe',
  'opposing_active_patterns',
  'contradicting_confirmation',
];

export const checkDirectionalInputs = (row, { includeConflict = true } = {}) => {
  if (row?.inputReason === 'unsupported_source' || row?.inputReason === 'unsupported_horizon')
    return { status: 'unsupported', reasons: [row.inputReason] };
  if (row?.inputReason) return { status: 'unavailable', reasons: ['invalid_market_snapshot'] };
  if (!row || row.featureVersion !== directionalFeatureVersion)
    return { status: 'unsupported', reasons: ['incompatible_feature_version'] };
  if (!directionalHorizons.includes(row.horizonSeconds))
    return { status: 'unsupported', reasons: ['unsupported_horizon'] };
  if (
    row.sourceId !== 'cf-brti' ||
    row.instrument !== 'BRTI' ||
    row.currency !== 'USD' ||
    row.construction !== 'index-seconds'
  )
    return { status: 'unsupported', reasons: ['unsupported_source'] };
  if (
    !['original-recording', 'synthetic-fixture'].includes(row.provenance) ||
    !Number.isSafeInteger(row.lookbackMs) ||
    row.lookbackMs <= 0 ||
    row.intervalSeconds !== getDirectionalInterval(row.horizonSeconds) ||
    (row.snapshotId != null &&
      (typeof row.snapshotId !== 'string' || !/^(sha256:)?[a-f0-9]{64}$/.test(row.snapshotId))) ||
    !Array.isArray(row.conflictReasons) ||
    !row.conflictReasons.every((reason) => conflictNames.includes(reason)) ||
    !featureNames.every(
      (name) => row.featureValues?.[name] === null || Number.isFinite(row.featureValues?.[name]),
    )
  )
    return { status: 'unavailable', reasons: ['invalid_feature_row'] };
  if (
    !row.anchor ||
    row.anchorReason != null ||
    row.anchor.sourceId !== row.sourceId ||
    row.anchor.instrument !== row.instrument ||
    row.anchor.currency !== row.currency ||
    row.anchor.provenance !== row.provenance ||
    ![row.anchor.id, row.anchor.recordingId].every(
      (id) => typeof id === 'string' && id.length > 0 && id.length <= 512,
    ) ||
    ![row.decisionAt, row.anchor.eventAt, row.anchor.receivedAt, row.anchor.availableAt].every(
      (at) => Number.isSafeInteger(at) && at > 0,
    ) ||
    row.anchor.eventAt % 1000 ||
    row.anchor.eventAt > row.anchor.receivedAt ||
    row.anchor.receivedAt > row.anchor.availableAt ||
    row.anchor.availableAt > row.decisionAt ||
    row.decisionAt - row.anchor.eventAt > 5000 ||
    !Number.isFinite(row.anchor.price) ||
    row.anchor.price <= 0
  )
    return {
      status: 'unavailable',
      reasons: [
        ['missing_price', 'stale_price', 'feed_gap'].includes(row.anchorReason)
          ? row.anchorReason
          : 'invalid_index_reference',
      ],
    };
  if (row.evidence) {
    const { timeframe, pressure, parent } = row.evidence;
    const clocks = [
      timeframe?.endAt,
      timeframe?.availableAt,
      parent?.availableAt,
      pressure?.spotHealth?.maxInputAvailableAt,
      pressure?.futuresHealth?.maxInputAvailableAt,
    ];
    if (
      timeframe?.intervalSeconds !== row.intervalSeconds ||
      clocks.some(
        (at) => at != null && (!Number.isSafeInteger(at) || at <= 0 || at > row.decisionAt),
      )
    )
      return { status: 'unavailable', reasons: ['invalid_evidence_vintage'] };
  }
  if (includeConflict && row.conflictReasons.length)
    return { status: 'abstained', reasons: [...row.conflictReasons] };
  if (!featureNames.some((key) => Number.isFinite(row.featureValues?.[key])))
    return { status: 'unavailable', reasons: ['missing_technical_evidence'] };
  return null;
};

// The event labels and calibrators are sampled on the fixed UTC minute decision grid.
export const checkDirectionalEventInputs = (row) =>
  checkDirectionalInputs(row) ??
  (row.decisionAt % 60000 ? { status: 'unsupported', reasons: ['off_event_decision_grid'] } : null);

const checkRequest = (row, artifact, hasArtifact, checkInputs = checkDirectionalInputs) => {
  const unavailable = checkInputs(row);
  if (unavailable) return unavailable;
  if (!artifact) return { status: 'unavailable', reasons: ['no_model_artifact'] };
  if (!hasArtifact) return { status: 'unsupported', reasons: ['incompatible_artifact'] };
  if (artifact.horizonSeconds !== row.horizonSeconds || artifact.provenance !== row.provenance)
    return { status: 'unsupported', reasons: ['artifact_cohort_mismatch'] };
  if (artifact.availableAt > row.decisionAt)
    return { status: 'unavailable', reasons: ['artifact_not_available_at_decision'] };
  return null;
};

/** Research imports verify the digest before handing this portable artifact to inference. */
export const isDirectionalEventArtifact = (artifact) => {
  const model = artifact?.eventModel;
  return Boolean(
    artifact?.status === 'research' &&
    artifact.featureVersion === directionalFeatureVersion &&
    artifact.labelVersion === directionalLabelVersion &&
    artifact.sourceId === 'cf-brti' &&
    artifact.instrument === 'BRTI' &&
    artifact.currency === 'USD' &&
    directionalHorizons.includes(artifact.horizonSeconds) &&
    ['original-recording', 'synthetic-fixture'].includes(artifact.provenance) &&
    typeof artifact.id === 'string' &&
    /^[a-f0-9]{64}$/.test(artifact.id) &&
    typeof artifact.datasetId === 'string' &&
    /^[a-f0-9]{64}$/.test(artifact.datasetId) &&
    artifact.datasetId === model?.fitDataId &&
    model.hasIssuableHead === true &&
    Number.isSafeInteger(model.trainingCutoff) &&
    model.trainingCutoff > 0 &&
    Number.isSafeInteger(model.calibrationCutoff) &&
    model.calibrationCutoff > model.trainingCutoff &&
    Number.isSafeInteger(artifact.availableAt) &&
    artifact.availableAt >= model.calibrationCutoff &&
    validateDirectionalEventHeads(model),
  );
};

/** Apply a frozen research artifact to a market-only row from createDirectionalFeatureTracker.
 * Replay the original ordered market snapshots to reproduce the Phase 3 pattern session.
 * The point call is the sign of expected terminal displacement. Only the separate class
 * probability head can report the probabilities of up, exactly flat, and down. */
export const forecastBitcoinDirection = (row, artifact = null, eventArtifact = null) => {
  const hasArtifact = isDirectionalArtifact(artifact);
  let disposition = checkRequest(row, artifact, hasArtifact);
  let scores = null;
  if (!disposition) {
    scores = scoreDirectionalModel(artifact.model, artifact.calibration, row.featureValues);
    if (!scores) disposition = { status: 'unavailable', reasons: ['unsupported_feature_coverage'] };
    else if (
      [...Object.values(scores.quantiles), scores.meanDisplacement].some(
        (d) => d <= -row.anchor.price || !Number.isFinite(row.anchor.price + d),
      )
    ) {
      scores = null;
      disposition = { status: 'abstained', reasons: ['unrepresentable_implied_price'] };
    }
  }
  const { status, reasons } = disposition ?? { status: 'issued', reasons: [] };
  const meanDisplacement = scores?.meanDisplacement ?? null;
  const mask = hasArtifact ? directionalCoverageMask(row?.featureValues) : null;
  const maskFit = hasArtifact ? artifact.model.coverage.byMask[mask] : null;
  const maskCalibration = hasArtifact ? artifact.support?.calibrationByMask?.[mask] : null;
  const calibrationStatus = scores?.probabilities ? 'calibrated' : 'unsupported';
  const quantiles = scores?.quantiles ?? null;
  const logReturnQuantiles = quantiles
    ? Object.fromEntries(
        Object.entries(quantiles).map(([level, displacement]) => {
          const logReturn = Math.log1p(displacement / row.anchor.price);
          return [
            level,
            Number.isFinite(logReturn)
              ? logReturn
              : Math.log(row.anchor.price + displacement) - Math.log(row.anchor.price),
          ];
        }),
      )
    : null;
  const direction =
    meanDisplacement === null
      ? null
      : meanDisplacement === 0
        ? 'neutral'
        : meanDisplacement > 0
          ? 'up'
          : 'down';
  const validEventArtifact = isDirectionalEventArtifact(eventArtifact);
  const eventDisposition =
    eventArtifact &&
    checkRequest(row, eventArtifact, validEventArtifact, checkDirectionalEventInputs);
  return freezeEvidence({
    schemaVersion: 'directional-forecast-v1',
    status,
    reasons,
    direction,
    directionBasis: 'sign-of-mean-terminal-displacement',
    decisionAt: row?.decisionAt ?? null,
    horizonSeconds: row?.horizonSeconds ?? null,
    sourceId: row?.sourceId ?? null,
    instrument: row?.instrument ?? null,
    currency: row?.currency ?? null,
    provenance: row?.provenance ?? null,
    snapshotId: row?.snapshotId ?? null,
    featureVersion: row?.featureVersion ?? null,
    labelVersion: directionalLabelVersion,
    modelId: hasArtifact ? artifact.id : null,
    modelVersion: hasArtifact ? artifact.modelVersion : null,
    modelUsed: Boolean(scores),
    modelStatus: hasArtifact ? artifact.status : null,
    estimateStatus: scores ? 'research-unvalidated' : 'unavailable',
    sampleSupport:
      hasArtifact && artifact.support
        ? {
            trainingRows: artifact.support.trainingRows,
            trainingDates: artifact.support.trainingDates,
            confirmationRows: artifact.support.confirmationRows,
            confirmationDates: artifact.support.confirmationDates,
            calibrationRows: artifact.support.calibrationRows,
            calibrationDates: artifact.support.calibrationDates,
            requestedMask: mask,
            maskTrainingRows: maskFit?.training ?? 0,
            maskConfirmationRows: maskFit?.confirmation ?? 0,
            maskCalibrationRows: maskCalibration?.rows ?? 0,
            maskCalibrationDates: maskCalibration?.dates ?? 0,
          }
        : null,
    datasetId: hasArtifact ? artifact.datasetId : null,
    trainingCutoff: hasArtifact ? artifact.trainingCutoff : null,
    modelAvailableAt: hasArtifact ? artifact.availableAt : null,
    calibrationVersion: hasArtifact ? artifact.calibrationVersion : null,
    calibrationCutoff: hasArtifact ? artifact.calibrationCutoff : null,
    calibrationStatus,
    probabilityReason: scores?.probabilities
      ? null
      : scores
        ? 'insufficient_calibration_support'
        : reasons[0],
    probabilities: scores?.probabilities ?? null,
    neutralBandUsd: 0,
    meanDisplacement,
    medianDisplacement: scores?.medianDisplacement ?? null,
    expectedMagnitude: scores?.expectedMagnitude ?? null,
    quantiles,
    logReturnQuantiles,
    uncertainty: quantiles
      ? {
          status: 'estimated',
          unit: 'USD/BTC',
          nominalCoverage: 0.8,
          lower: quantiles.p10,
          upper: quantiles.p90,
          empiricalCoverage: null,
        }
      : { status: 'unavailable', reason: reasons[0] },
    ...(validEventArtifact
      ? {
          eventArtifact: {
            id: eventArtifact.id,
            datasetId: eventArtifact.datasetId,
            modelVersion: eventArtifact.eventModel.version,
            calibrationVersion: eventArtifact.eventModel.calibrationVersion,
            trainingCutoff: eventArtifact.eventModel.trainingCutoff,
            calibrationCutoff: eventArtifact.eventModel.calibrationCutoff,
            availableAt: eventArtifact.availableAt,
          },
        }
      : {}),
    eventHeads: eventArtifact
      ? scoreDirectionalEventHeads(
          row,
          validEventArtifact ? eventArtifact.eventModel : null,
          eventDisposition?.reasons[0] ?? null,
        )
      : unsupportedEvents,
    jointPath: noPaths,
    intervalSeconds: row?.intervalSeconds ?? null,
    featureValues: Object.fromEntries(
      featureNames.map((key) => [
        key,
        Number.isFinite(row?.featureValues?.[key]) ? row.featureValues[key] : null,
      ]),
    ),
    ...describeDirectionalEvidence(row),
  });
};
