import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { createPricePathForecast } from '../../TechnicalForecast/utils/pricePaths.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import {
  selectRecordedBrtiObservations,
  verifySettlementRules,
} from '../../LiveEstimates/utils/kalshi/settlementEvidence.utils';
import { projectPricePathAverage } from '../../LiveEstimates/utils/kalshi/pricePathAverage.utils';
import { getOpeningRound } from './roundSchedule.utils';

export { getOpeningRound, openingGraceMs, openingRoundDurationMs } from './roundSchedule.utils';

const isOpeningRound = (round) => {
  const scheduled = getOpeningRound(round?.startsAt);
  return (
    scheduled &&
    scheduled.key === round.key &&
    scheduled.startsAt === round.startsAt &&
    scheduled.expiresAt === round.expiresAt
  );
};

// Save the exact decimal and the revision identity while the opening observations are available.
const getOpeningAnchor = ({ issue, observations }) => {
  if (issue.series.sourceId !== 'cf-brti')
    return { reason: 'spot_index_basis_unverified', receipt: null };
  const { knownSlots, reason } = selectRecordedBrtiObservations({
    observations,
    asOf: issue.decisionAt,
    startAt: issue.anchor.eventAt,
    endAt: issue.decisionAt,
  });
  if (reason) return { reason, receipt: null };
  const receipt = knownSlots.at(-1);
  if (!receipt) return { reason: 'chart_anchor_receipt_unavailable', receipt: null };
  if (receipt.observedAt !== issue.anchor.eventAt || Number(receipt.value) !== issue.anchor.price)
    return { reason: 'chart_anchor_revision_mismatch', receipt: null };
  return { reason: null, receipt };
};

/** Capture the scheduled-open price prefix before a contract target is required. */
export const createOpeningTechnical = (round, sample, structure) => {
  const issue = sample?.issue;
  if (
    !isOpeningRound(round) ||
    issue?.decisionAt !== round.startsAt ||
    issue.provenance !== 'original-recording'
  )
    return null;
  const pricePaths = createPricePathForecast(issue, structure);
  // A genuinely flat, sufficiently observed range can be an uncertain opening thesis.
  // A cold tracker, stale price or absent series supplies no opening evidence.
  if (
    pricePaths.status !== 'available' &&
    !['unavailable_movement_scale', 'unrepresentable_movement_scale'].includes(pricePaths.reason)
  )
    return null;
  const chartHorizon = issue.forecasts.find((row) => row.horizonSeconds === 900);
  const horizon = pricePaths.horizons.find((row) => row.horizonSeconds === 900);
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  // An observed flat range can have zones and formations even when its movement
  // scale supplies no price trajectory. Keep that evidence in the opening record.
  const evidence = pricePaths.evidence ?? getPricePathEvidence(issue, structure);
  const { reason, receipt } = getOpeningAnchor(sample);
  return freezeEvidence({
    schemaVersion: 'round-opening-technical-v1',
    roundKey: round.key,
    decisionAt: issue.decisionAt,
    provenance: issue.provenance,
    series: issue.series,
    anchor: issue.anchor,
    anchorReceipt: receipt,
    chart: {
      schemaVersion: issue.schemaVersion,
      lookbackMs: issue.lookbackMs,
      timeframes: issue.timeframes,
      roundHorizon: chartHorizon,
    },
    pricePaths,
    ...(!pricePaths.evidence && { observedStructure: evidence }),
    thesis: {
      outlook: horizon.outlook,
      primaryPathId: pricePaths.primaryPathId,
      scenario: primary?.kind ?? null,
      reason: horizon.reason,
      supporting: evidence.chartEvidence?.supporting ?? [],
      contradicting: evidence.chartEvidence?.contradicting ?? [],
    },
    dataQuality: {
      anchorAgeMs: round.startsAt - issue.anchor.eventAt,
      structureAt: structure.decisionAt,
      resolutionMs: evidence.resolutionMs,
      pathReason: pricePaths.reason,
      anchorReceiptReason: reason,
      chartLimitations: chartHorizon?.limitations ?? [],
    },
  });
};

/** Bind only official terms for the scheduled contract at their actual receipt time. */
export const createOpeningReference = (round, market, marketAvailableAt, knownAt) => {
  if (
    !isOpeningRound(round) ||
    market?.startsAt !== round.startsAt ||
    market.expiresAt !== round.expiresAt ||
    !isMarketTime(knownAt) ||
    !isMarketTime(marketAvailableAt) ||
    !isMarketTime(market.receivedAt) ||
    market.receivedAt > marketAvailableAt ||
    marketAvailableAt > knownAt ||
    verifySettlementRules({ contract: market, asOf: knownAt }).status !== 'verified'
  )
    return null;
  const { specification } = market;
  const { target, closingWindow, rounding } = specification;
  return {
    ticker: market.ticker,
    eventTicker: market.eventTicker,
    seriesTicker: market.seriesTicker,
    target: market.target,
    targetValue: target.value,
    comparison: market.comparison,
    roundDigits: market.roundDigits,
    roundingHalfway: rounding.halfway,
    version: specification.version,
    receivedAt: specification.receivedAt,
    marketReceivedAt: market.receivedAt,
    availableAt: marketAvailableAt,
    referenceSource: { ...specification.referenceSource },
    closingWindow: { ...closingWindow },
    sources: specification.sources.map(({ id, documentVersion }) => ({ id, documentVersion })),
  };
};

/** The late reference binds the frozen opening forecast. Even after the closing
 * window begins all sixty prices here remain opening projections. */
export const createOpeningDecision = (round, technical, market, marketAvailableAt, issuedAt) => {
  if (
    !isOpeningRound(round) ||
    technical?.schemaVersion !== 'round-opening-technical-v1' ||
    technical.roundKey !== round.key ||
    technical.decisionAt !== round.startsAt ||
    !isMarketTime(issuedAt) ||
    issuedAt < round.startsAt ||
    issuedAt >= round.expiresAt
  )
    return null;
  const reference = createOpeningReference(round, market, marketAvailableAt, issuedAt);
  if (!reference) return null;
  const { specification } = market;
  const { pricePaths, anchorReceipt } = technical;
  const { closingWindow, target, rounding } = specification;
  const times = Array.from(
    { length: closingWindow.sampleCount },
    (_, i) =>
      closingWindow.startAt + (i + 1) * closingWindow.sampleIntervalMs - technical.decisionAt,
  );
  const scenarios = anchorReceipt
    ? pricePaths.paths.map((path) => {
        const average = projectPricePathAverage(
          path,
          anchorReceipt.value,
          0n,
          times,
          target.value,
          rounding.halfway,
        );
        return {
          pathId: path.id,
          expectedSettlement: average.projectedAverage ?? null,
          roundedAverage: average.roundedAverage ?? null,
          result: average.conditionalResult ?? null,
          reason: average.reason,
        };
      })
    : [];
  const primary = scenarios.find((scenario) => scenario.pathId === pricePaths.primaryPathId);
  const reason =
    technical.dataQuality.anchorReceiptReason ??
    pricePaths.reason ??
    (!primary ? 'conflicting_or_unresolved_direction' : primary.reason);
  const results = new Set(scenarios.map((scenario) => scenario.result).filter(Boolean));
  const side = primary?.result === 'YES' ? 'UP' : primary?.result === 'NO' ? 'DOWN' : 'PASS';
  const averages = scenarios.map((scenario) => scenario.expectedSettlement).filter(Number.isFinite);
  return freezeEvidence({
    schemaVersion: 'round-opening-decision-v1',
    roundKey: round.key,
    technicalDecisionAt: technical.decisionAt,
    issuedAt,
    remainingMs: round.expiresAt - issuedAt,
    referenceDelayMs: Math.max(0, marketAvailableAt - round.startsAt),
    referenceTiming:
      marketAvailableAt > round.startsAt ? 'received_after_open' : 'available_at_open',
    reference,
    side,
    reason: reason ?? 'primary_path_closing_average',
    expectedSettlement: primary?.expectedSettlement ?? null,
    expectedSettlementDisplacement: Number.isFinite(primary?.expectedSettlement)
      ? primary.expectedSettlement - technical.anchor.price
      : null,
    roundedAverage: primary?.roundedAverage ?? null,
    pathIssueId: pricePaths.id,
    primaryPathId: pricePaths.primaryPathId,
    method: 'opening_primary_path_closing_average',
    calibrationStatus: 'unvalidated',
    probability: null,
    alternativeOutcomesDisagree: results.size > 1,
    scenarioAverageRange: averages.length
      ? { lower: Math.min(...averages), upper: Math.max(...averages) }
      : null,
    scenarios,
  });
};
