// @ts-check
import { forecastSettlement } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/forecastSettlement.utils';

const binarySide = (probability) =>
  Number.isFinite(probability) && probability !== 0.5 ? (probability > 0.5 ? 'YES' : 'NO') : null;

/** Compare a frozen independent forecast with the incumbent actually issued for this checkpoint. */
export const compareSettlementCheckpoint = ({
  checkpoint,
  directionalForecast,
  forecastId,
  provenance,
  contract,
  observations = [],
  evidenceReason = null,
  contractRecordId = null,
}) => {
  const cutoff = checkpoint.cutoffAt ?? checkpoint.requestedAt;
  const horizonSeconds = (checkpoint.expiresAt - cutoff) / 1000;
  const incumbent = checkpoint.predictions.production;
  const exactCutoff = directionalForecast?.decisionAt === cutoff;
  const matched = exactCutoff && directionalForecast.horizonSeconds === horizonSeconds;
  let reason = null;
  if (!exactCutoff) reason = 'directional_cutoff_unmatched';
  else if (!matched) reason = 'directional_horizon_unmatched';
  else if (evidenceReason) reason = evidenceReason;
  else if (
    !contract ||
    contract.ticker !== checkpoint.ticker ||
    contract.target !== checkpoint.target ||
    contract.startsAt !== checkpoint.windowStartAt ||
    contract.expiresAt !== checkpoint.expiresAt ||
    contract.outcomeDefinition !== checkpoint.ruleVersion
  )
    reason = contract ? 'contract_checkpoint_mismatch' : 'contract_evidence_unavailable';
  const estimate = forecastSettlement({
    cutoff,
    provenance,
    contract: reason ? null : contract,
    observations: reason ? [] : observations,
    directionalForecast: matched ? directionalForecast : null,
    forecastId: matched ? forecastId : null,
  });
  const shadow = reason ? { ...estimate, reason } : estimate;
  const yes = shadow.probabilityYes;
  const prospective = shadow.status === 'available' && shadow.quality !== 'complete-local-window';
  const paired = incumbent.available && prospective && Number.isFinite(yes);
  const incumbentSide = binarySide(incumbent.probability);
  const shadowSide = binarySide(yes);
  return {
    schemaVersion: 'settlement-shadow-comparison-v1',
    source: 'offline-replay',
    ticker: checkpoint.ticker,
    target: checkpoint.target,
    expiresAt: checkpoint.expiresAt,
    checkpointMinutes: checkpoint.checkpointMinutes,
    requestedAt: checkpoint.requestedAt,
    cutoff,
    cutoffBasis: checkpoint.cutoffAt == null ? 'scheduled-only' : 'archived-decision',
    issueAt: checkpoint.issueAt,
    incumbentEventId: checkpoint.eventId,
    incumbentForecastId: checkpoint.forecastId,
    incumbentEventHash: checkpoint.eventContentHash,
    incumbentSnapshotHash: checkpoint.snapshotHash,
    incumbentReplayStatus: checkpoint.replayStatus,
    incumbent,
    horizonSeconds,
    contractRecordId,
    directional: matched
      ? {
          forecastId,
          snapshotId: directionalForecast.snapshotId,
          status: directionalForecast.status,
          reasons: directionalForecast.reasons,
          provenance: directionalForecast.provenance,
          modelId: directionalForecast.modelId,
          modelUsed: directionalForecast.modelUsed,
          calibrationStatus: directionalForecast.calibrationStatus,
          jointPathStatus: directionalForecast.jointPath?.status ?? null,
          jointPathReason: directionalForecast.jointPath?.reason ?? null,
        }
      : null,
    shadow,
    prospective,
    fallback: shadow.status === 'unavailable' && incumbent.available ? 'issued-incumbent' : null,
    paired,
    probabilityDifference: paired ? yes - incumbent.probability : null,
    sidesDisagree: paired && incumbentSide && shadowSide ? incumbentSide !== shadowSide : null,
  };
};
