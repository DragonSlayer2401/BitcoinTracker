import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { BASELINE_FEATURES } from '../../ProbabilisticLearning/utils/training.config';
import { hasSide } from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import {
  CONTEXT_FAMILIES,
  contextCheckpoints,
  contextFeatureSchemaVersion,
} from './contextModels.config';

const featureKeys = [...BASELINE_FEATURES, ...Object.values(CONTEXT_FAMILIES).flat()];

export const validContextFeatures = (row) =>
  row.featureSchemaVersion === contextFeatureSchemaVersion &&
  row.valid !== false &&
  row.features &&
  featureKeys.some((key) => Number.isFinite(row.features[key])) &&
  featureKeys.every((key) => row.features[key] == null || Number.isFinite(row.features[key]));

export const knownOutcome = (row, cutoff) =>
  Number.isSafeInteger(row.settledAt) &&
  row.settledAt >= row.expiresAt &&
  row.settledAt <= cutoff &&
  hasSide(row.direction)
    ? row.direction
    : null;

// Never resolve conflicting observations by input order. A duplicate contributes
// one unissued opportunity to coverage and no labels or predictions.
export const checkpointRows = (rows, prospectiveOnly = false) => {
  const grouped = Object.fromEntries(contextCheckpoints.map((name) => [name, new Map()]));
  for (const row of rows) {
    if (
      !row ||
      !contextCheckpoints.includes(row.checkpoint) ||
      !Number.isSafeInteger(row.startsAt) ||
      getOpeningRound(row.startsAt)?.startsAt !== row.startsAt ||
      (prospectiveOnly && row.provenance !== 'prospective')
    )
      continue;
    const group = grouped[row.checkpoint];
    const { startsAt, checkpoint } = row;
    group.set(startsAt, group.has(startsAt) ? { startsAt, checkpoint, duplicate: true } : row);
  }
  return Object.fromEntries(
    contextCheckpoints.map((name) => [
      name,
      [...grouped[name].values()].sort((a, b) => a.startsAt - b.startsAt),
    ]),
  );
};

const reasonToExclude = (row, cutoff) => {
  if (row.duplicate) return 'duplicate';
  if (
    row.provenance !== 'prospective' &&
    !(row.provenance === 'reconstructed' && row.checkpoint === 'T-60')
  )
    return 'provenance';
  if (!validContextTiming(row)) return 'missing_or_invalid_clocks';
  if (!knownOutcome(row, cutoff)) return 'unresolved_or_late';
  if (!validContextFeatures(row)) return 'unavailable_features';
  return null;
};

// The repository verifies immutable sources and official settlement. Set
// explicit availability and exposure clocks for the existing V3 fold purger.
export const trainingExamples = (rows, cutoff) => {
  const examples = [];
  const exclusions = {};
  for (const row of rows) {
    const reason = reasonToExclude(row, cutoff);
    if (reason) exclusions[reason] = (exclusions[reason] ?? 0) + 1;
    else
      examples.push({
        source: row,
        startsAt: row.startsAt,
        decisionAt: row.decisionAt,
        features: row.features,
        provenance: row.provenance,
        outcome: row.direction,
        settledAt: row.settledAt,
        labelAvailableAt: row.settledAt,
        exposureEndAt: row.expiresAt,
      });
  }
  return { examples, exclusions };
};
