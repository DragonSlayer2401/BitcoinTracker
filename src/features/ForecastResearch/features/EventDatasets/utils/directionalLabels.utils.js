// @ts-check
import { isMarketTime } from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';
import { directionalLabelVersion } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { directionalBenchmarkPolicy } from './directionalBenchmarks.utils.js';
import { directionalHoldSamples, labelDirectionalEvents } from './directionalEvents.utils.js';

export { freezeDirectionalDecision } from './directionalLabelContext.utils.js';

export const directionalLabelPolicy = Object.freeze({
  version: directionalLabelVersion,
  sourceId: directionalBenchmarkPolicy.sourceId,
  instrument: directionalBenchmarkPolicy.instrument,
  currency: directionalBenchmarkPolicy.currency,
  horizons: directionalBenchmarkPolicy.horizons,
  labelWaitMs: directionalBenchmarkPolicy.labelWaitMs,
  pathSampleMs: 1000,
  neutralBandUsd: 0,
  holdSamples: directionalHoldSamples,
  trendRangeMultiple: 1,
  zoneToleranceUsd: 0,
  lifecycleGridMs: directionalBenchmarkPolicy.gridMs,
});

const describePrice = ({
  eventAt,
  receivedAt,
  availableAt,
  price,
  recordingId,
  id,
  provenance,
}) => ({
  eventAt,
  receivedAt,
  availableAt,
  price: Number(price),
  recordingId,
  id,
  provenance,
});

const assertPrice = (sample, provenance, at, cutoff) => {
  if (
    sample?.provenance !== provenance ||
    (sample.sourceId !== undefined && sample.sourceId !== 'cf-brti') ||
    (sample.instrument !== undefined && sample.instrument !== 'BRTI') ||
    (sample.currency !== undefined && sample.currency !== 'USD') ||
    (sample.kind !== undefined && sample.kind !== 'reference') ||
    sample.repeatOfPreviousValue === true ||
    sample.eventAt !== at ||
    ![sample.receivedAt, sample.availableAt].every(isMarketTime) ||
    sample.receivedAt < at ||
    sample.availableAt < sample.receivedAt ||
    sample.availableAt > cutoff ||
    !['number', 'string'].includes(typeof sample.price) ||
    !Number.isFinite(Number(sample.price)) ||
    Number(sample.price) <= 0 ||
    typeof sample.recordingId !== 'string' ||
    !sample.recordingId ||
    typeof sample.id !== 'string' ||
    !sample.id
  )
    throw new Error('Invalid BRTI label receipt, provenance or clock.');
};

const readPrices = ({ replay, replayThroughAt, decision, dueAt, revisionCutoff, mature }) => {
  if (!mature || !replay || replayThroughAt < revisionCutoff) return null;
  const rows = replay.observationsAsOf(revisionCutoff, {
    sourceId: 'cf-brti',
    startAt: decision.decisionAt + 1000,
    endAt: dueAt,
  });
  const prices = new Map();
  for (const row of rows) {
    if (row.kind !== 'reference') continue;
    if (
      row.sourceId !== 'cf-brti' ||
      row.instrument !== 'BRTI' ||
      row.currency !== 'USD' ||
      !isMarketTime(row.eventAt) ||
      row.eventAt % 1000 !== 0 ||
      row.eventAt <= decision.decisionAt ||
      row.eventAt > dueAt ||
      prices.has(row.eventAt)
    )
      throw new Error(
        'Expected one resolved canonical BRTI row per second in the requested window.',
      );
    assertPrice(row, decision.provenance, row.eventAt, revisionCutoff);
    prices.set(row.eventAt, describePrice(row));
  }
  return prices;
};

// Phase 1 prices carry the instrument identity in the hashed manifest configuration. The caller
// verifies that manifest and file digest; this adapter then verifies every join and derived value.
const readArchivedEndpoint = (label, decision, horizonSeconds, dueAt, revisionCutoff, mature) => {
  const { anchor } = decision;
  if (
    label.snapshotId !== decision.snapshotId ||
    label.decisionAt !== decision.decisionAt ||
    label.horizonSeconds !== horizonSeconds ||
    label.dueAt !== dueAt ||
    label.revisionCutoff !== revisionCutoff ||
    label.effectiveHorizonMs !== (anchor ? dueAt - anchor.eventAt : null) ||
    (label.endpoint === null
      ? !['exact-endpoint-unavailable', 'label-vintage-open'].includes(label.reason)
      : label.reason !== null) ||
    (!mature && label.reason !== 'label-vintage-open')
  )
    throw new Error('Archived movement label differs from its frozen decision and horizon.');
  if (label.endpoint !== null)
    assertPrice(label.endpoint, decision.provenance, dueAt, revisionCutoff);
  const endpoint = label.endpoint && describePrice(label.endpoint);
  const displacement = endpoint && anchor ? endpoint.price - anchor.price : null;
  const logReturn = endpoint && anchor ? Math.log(endpoint.price / anchor.price) : null;
  if (label.displacement !== displacement || label.logReturn !== logReturn)
    throw new Error('Archived displacement or log return differs from its frozen anchor.');
  return endpoint;
};

const summarizePath = (decision, prices, horizonSeconds, reason) => {
  const { anchor, decisionAt } = decision;
  let firstMissingAt = null;
  let maximumUpUsd = 0;
  let maximumDownUsd = 0;
  if (prices) {
    for (let i = 1; i <= horizonSeconds; i++) {
      const at = decisionAt + i * 1000;
      const price = prices.get(at)?.price;
      if (price === undefined) {
        firstMissingAt ??= at;
      } else if (anchor) {
        maximumUpUsd = Math.max(maximumUpUsd, price - anchor.price);
        maximumDownUsd = Math.max(maximumDownUsd, anchor.price - price);
      }
    }
  }
  const complete = Boolean(prices && prices.size === horizonSeconds);
  return {
    status: complete ? 'complete' : 'censored',
    reason: complete ? null : (reason ?? 'missing_path_second'),
    expectedSeconds: horizonSeconds,
    observedSeconds: prices?.size ?? null,
    firstMissingAt,
    maximumUpUsd: anchor && complete ? maximumUpUsd : null,
    maximumDownUsd: anchor && complete ? maximumDownUsd : null,
  };
};

/** A replay must contain authoritative receipt history through replayThroughAt. Passing only
 * archived decisions/selected winners cannot establish a path revision vintage. An independently
 * verified Phase 1 endpoint can still qualify when no full receipt stream is available.
 */
export const labelDirectionalDecision = ({
  decision,
  horizonSeconds,
  replay = null,
  asOf,
  replayThroughAt = null,
  archivedEndpoint = null,
  futureDecisions = [],
}) => {
  if (
    decision?.labelVersion !== directionalLabelVersion ||
    decision.sourceId !== 'cf-brti' ||
    !isMarketTime(asOf) ||
    asOf < decision.decisionAt ||
    !directionalLabelPolicy.horizons.includes(horizonSeconds) ||
    (replayThroughAt !== null && !isMarketTime(replayThroughAt))
  )
    throw new TypeError(
      'Expected a frozen directional decision, requested horizon and valid evaluation cutoff.',
    );
  const dueAt = decision.decisionAt + horizonSeconds * 1000;
  const revisionCutoff = dueAt + directionalLabelPolicy.labelWaitMs;
  const mature = revisionCutoff <= asOf;
  const prices = readPrices({ replay, replayThroughAt, decision, dueAt, revisionCutoff, mature });
  const pathReason = !mature ? 'label_vintage_open' : !prices ? 'unverified_path_vintage' : null;
  const path = summarizePath(decision, prices, horizonSeconds, pathReason);
  const pathEndpoint = prices?.get(dueAt) ?? null;
  const archivedPrice = archivedEndpoint
    ? readArchivedEndpoint(
        archivedEndpoint,
        decision,
        horizonSeconds,
        dueAt,
        revisionCutoff,
        mature,
      )
    : null;
  if (
    archivedEndpoint &&
    prices &&
    archivedEndpoint.reason !== 'label-vintage-open' &&
    JSON.stringify(pathEndpoint) !== JSON.stringify(archivedPrice)
  )
    throw new Error(
      'Authoritative replay and frozen endpoint disagree at the same revision cutoff.',
    );
  const endpoint = archivedPrice ?? pathEndpoint;
  const { anchor } = decision;
  const displacement = anchor && endpoint ? endpoint.price - anchor.price : null;
  const logReturn = anchor && endpoint ? Math.log(endpoint.price / anchor.price) : null;
  const reason = !mature
    ? 'label_vintage_open'
    : !anchor
      ? decision.anchorReason
      : !endpoint
        ? (archivedEndpoint?.reason ?? pathReason ?? 'exact-endpoint-unavailable')
        : !Number.isFinite(logReturn)
          ? 'unrepresentable_log_return'
          : null;
  const future = new Map();
  for (const next of futureDecisions) {
    if (next.decisionAt <= decision.decisionAt || next.decisionAt > dueAt) continue;
    if (
      next.provenance !== decision.provenance ||
      next.sourceId !== decision.sourceId ||
      next.labelVersion !== decision.labelVersion ||
      next.lookbackMs !== decision.lookbackMs ||
      next.chartVersion !== decision.chartVersion ||
      next.confirmationVersion !== decision.confirmationVersion ||
      next.structureVersion !== decision.structureVersion ||
      future.has(next.decisionAt)
    )
      throw new Error('Lifecycle decisions must belong to one chronological market cohort.');
    future.set(next.decisionAt, next);
  }
  return {
    labelVersion: directionalLabelVersion,
    sourceId: decision.sourceId,
    snapshotId: decision.snapshotId,
    decisionAt: decision.decisionAt,
    horizonSeconds,
    dueAt,
    revisionCutoff,
    effectiveHorizonMs: anchor ? dueAt - anchor.eventAt : null,
    reason,
    endpoint,
    displacement: reason === null ? displacement : null,
    logReturn: reason === null ? logReturn : null,
    magnitude: reason === null ? Math.abs(displacement) : null,
    direction:
      reason !== null ? null : displacement > 0 ? 'up' : displacement < 0 ? 'down' : 'neutral',
    path,
    ...labelDirectionalEvents({ decision, dueAt, path, prices, mature, future }),
  };
};
