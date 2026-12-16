import { assessCoinbaseCloseRisk } from './coinbaseCloseRisk.utils';
import { isVerifiedKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import {
  getRoundCallStatus,
  getEarlySaleDeadline,
  getRoundTriggerEvidence,
} from './roundCallStatus.utils';
import { getOpeningRound } from './roundSchedule.utils';
import { readRoundTradePrices } from './roundTradeTrend.utils';
import { isOpeningDecisionKnown, isOpeningTechnicalKnown } from './roundOpeningTiming.utils';
import {
  assessOriginalStructure,
  monitoringSeriesFields,
  readCloses,
} from './roundStructureAssessment.utils';
import { matchesOpeningReference } from './roundRecovery.utils';
import { getOpeningRoundContract } from './roundOpeningContract.utils';

export { getRoundCallStatus, getRoundTriggerEvidence } from './roundCallStatus.utils';

const firstMismatch = (path, expected, observed, fields) => {
  const key = fields.find((key) => (expected?.[key] ?? null) !== (observed?.[key] ?? null));
  return key
    ? {
        field: path + '.' + key,
        expected: expected?.[key] ?? null,
        observed: observed?.[key] ?? null,
      }
    : null;
};

// Bind each observation to the exact price prefix and the original, already-issued thesis.
const assessCurrentThesis = ({
  opening,
  issue,
  structure,
  pricePaths,
  observedPrices,
  marketRegime,
  spotTrades,
  market,
  marketAvailableAt,
  observedAt,
  outcome = null,
}) => {
  const round = getOpeningRound(opening?.round?.startsAt);
  const exact =
    round &&
    round.key === opening.round.key &&
    round.startsAt === opening.round.startsAt &&
    round.expiresAt === opening.round.expiresAt &&
    Number.isSafeInteger(observedAt);
  const active = exact && observedAt >= round.startsAt && observedAt < round.expiresAt;
  const original = opening?.technical;
  const decision = opening?.decision;
  const technicalKnown =
    exact &&
    isOpeningTechnicalKnown(opening, observedAt) &&
    original.provenance === 'original-recording';
  const decisionKnown = technicalKnown && isOpeningDecisionKnown(opening, observedAt);
  const base = {
    schemaVersion: 'round-thesis-v1',
    roundKey: round?.key ?? null,
    observedAt: observedAt ?? null,
    technicalDecisionAt: technicalKnown ? original.decisionAt : null,
    openingDecisionAt: decisionKnown ? decision.issuedAt : null,
    side: decisionKnown ? decision.side : null,
    sourceId: technicalKnown ? (original.series?.sourceId ?? null) : null,
    observedSeries: issue?.series ?? null,
    technicalDirection: technicalKnown ? (original.thesis?.outlook ?? null) : null,
    status: 'unavailable',
    reason: null,
    regime: null,
    strongFailure: false,
    evidence: null,
    previousStatus: null,
    probability: null,
  };
  const unavailable = (reason, mismatch = null) => ({
    ...base,
    reason,
    ...(mismatch && { mismatch }),
  });
  if (!active)
    return unavailable(
      decisionKnown &&
        isVerifiedKalshiOutcome(outcome, market, observedAt) &&
        matchesOpeningReference(opening, market, marketAvailableAt, observedAt)
        ? 'round_settled'
        : 'outside_original_round',
    );
  if (!technicalKnown) return unavailable('opening_technical_unavailable_at_cutoff');
  const expectedSeries = chartPriceSeries[original.series?.sourceId];
  if (!expectedSeries) return unavailable('unsupported_opening_price_source');
  if (
    original.series.sourceId === 'coinbase-btc-usd' &&
    original.series.instrument === 'BTC-USD' &&
    original.series.currency === 'USD' &&
    original.series.construction === 'trade-history'
  ) {
    const prices = readRoundTradePrices(spotTrades, observedAt, round.startsAt);
    const first = prices[0];
    const latest = prices.at(-1);
    const result = {
      ...base,
      monitoringMethod: 'coinbase-trade-trend',
      sourceId: 'coinbase-btc-usd',
      originalSourceId: original.series.sourceId,
      observedSeries: latest
        ? { ...chartPriceSeries['coinbase-btc-usd'], construction: 'trade-history' }
        : null,
    };
    if (!latest) return { ...result, reason: 'no_verified_coinbase_trades_since_open' };
    if (observedAt - latest.eventAt > 20_000) return { ...result, reason: 'stale_coinbase_trade' };
    if (prices.length < 2)
      return { ...result, reason: 'waiting_for_second_in_round_coinbase_trade' };
    const originalSide = original.trend?.side;
    if (!['UP', 'DOWN'].includes(originalSide))
      return { ...result, reason: 'missing_original_trade_direction' };
    const direction = originalSide === 'UP' ? 1 : -1;
    const change = (latest.price - first.price) * direction;
    return {
      ...result,
      status: change === 0 ? 'viable' : change < 0 ? 'deteriorating' : 'strengthening',
      reason:
        change === 0
          ? 'coinbase_trade_trend_flat_since_open'
          : change < 0
            ? 'coinbase_trade_trend_against_original_call'
            : 'coinbase_trade_trend_supports_original_call',
      evidence: {
        kind: 'coinbase-trade-trend',
        count: prices.length,
        first,
        latest,
        structuralLimitation: 'no_opening_chart_levels',
      },
    };
  }
  const invalidOpening = firstMismatch(
    'opening.series',
    expectedSeries,
    original.series,
    monitoringSeriesFields,
  );
  if (invalidOpening) return unavailable('invalid_opening_price_series', invalidOpening);
  if (!issue) return unavailable('missing_monitoring_issue');
  const cutoffMismatch = firstMismatch('issue', { decisionAt: observedAt }, issue, ['decisionAt']);
  if (cutoffMismatch) return unavailable('monitoring_cutoff_mismatch', cutoffMismatch);
  const provenanceMismatch = firstMismatch('issue', original, issue, ['provenance']);
  if (provenanceMismatch) return unavailable('monitoring_provenance_mismatch', provenanceMismatch);
  const seriesMismatch = firstMismatch(
    'issue.series',
    original.series,
    issue.series,
    monitoringSeriesFields,
  );
  if (seriesMismatch) return unavailable('monitoring_series_mismatch', seriesMismatch);
  if (!issue.anchor && observedPrices?.reason) return unavailable(observedPrices.reason);
  const current = getPricePathEvidence(issue, structure);
  if (current.reason === 'missing_price_anchor' && issue.anchor) {
    const { price, eventAt, availableAt } = issue.anchor;
    if (!Number.isFinite(price) || price <= 0) return unavailable('invalid_anchor_price');
    if (!Number.isSafeInteger(eventAt) || eventAt <= 0)
      return unavailable('invalid_anchor_event_time');
    if (!Number.isSafeInteger(availableAt) || availableAt <= 0)
      return unavailable('invalid_anchor_availability_time');
    if (eventAt > availableAt) return unavailable('anchor_event_after_availability');
    if (availableAt > observedAt) return unavailable('anchor_received_after_cutoff');
  }
  if (current.reason === 'missing_compatible_structure') {
    if (!structure) return unavailable('missing_monitoring_structure');
    const mismatch =
      firstMismatch(
        'structure.series',
        original.series,
        structure.series,
        monitoringSeriesFields,
      ) ?? firstMismatch('structure', issue, structure, ['provenance']);
    if (mismatch) return unavailable('monitoring_structure_mismatch', mismatch);
    if (
      !Number.isSafeInteger(structure.decisionAt) ||
      structure.decisionAt <= 0 ||
      structure.decisionAt > observedAt
    )
      return unavailable('invalid_structure_cutoff');
    return unavailable('invalid_structure_record');
  }
  if (current.reason && current.reason !== 'unavailable_movement_scale')
    return unavailable(current.reason);
  const seed = original.pricePaths?.evidence ?? original.observedStructure;
  if (!seed?.observedRange || !Array.isArray(seed.boundaries) || !original.thesis)
    return unavailable('opening_structure_unavailable');
  if (!observedPrices?.snapshot) return unavailable('missing_observed_price_bars');
  const barsMismatch =
    firstMismatch(
      'observedPrices.series',
      issue.series,
      observedPrices.series,
      monitoringSeriesFields,
    ) ??
    firstMismatch('observedPrices', issue, observedPrices, ['decisionAt']) ??
    firstMismatch('observedPrices.snapshot', issue, observedPrices.snapshot, [
      'decisionAt',
      'provenance',
    ]);
  if (barsMismatch) return unavailable('observed_price_bars_mismatch', barsMismatch);
  const frameWidth = seed.frameIntervalSeconds * 1000;
  if (
    observedAt >= round.startsAt + frameWidth + Math.min(frameWidth, 5000) &&
    !readCloses(observedPrices, issue, round.startsAt, seed.frameIntervalSeconds).length
  )
    return unavailable('missing_completed_opening_timeframe_bars');
  if (!pricePaths) return unavailable('missing_current_price_paths');
  const pathMismatch =
    firstMismatch(
      'pricePaths',
      {
        schemaVersion: 'technical-price-paths-v1',
        decisionAt: observedAt,
        provenance: issue.provenance,
      },
      pricePaths,
      ['schemaVersion', 'decisionAt', 'provenance'],
    ) ??
    firstMismatch('pricePaths.series', issue.series, pricePaths.series, monitoringSeriesFields) ??
    firstMismatch('pricePaths.anchor', issue.anchor, pricePaths.anchor, [
      'price',
      'eventAt',
      'availableAt',
    ]) ??
    (pricePaths.status === 'available' &&
      firstMismatch('pricePaths', { structureAt: structure.decisionAt }, pricePaths, [
        'structureAt',
      ]));
  if (pathMismatch) return unavailable('current_price_paths_mismatch', pathMismatch);
  const { status, reason, regime, technicalDirection, evidence } = assessOriginalStructure({
    opening,
    issue,
    structure,
    pricePaths,
    observedPrices,
    current,
    marketRegime,
  });
  return {
    ...base,
    status,
    reason,
    regime,
    technicalDirection,
    evidence,
  };
};

/** Link the preceding committed assessment without recalculating the price paths or structure. */
export const withPreviousRoundThesis = (thesis, previous, issuedAt = thesis.observedAt) => {
  const round = getOpeningRound(thesis.observedAt);
  const eligible =
    round &&
    round.key === thesis.roundKey &&
    thesis.observedAt >= round.startsAt &&
    thesis.observedAt < round.expiresAt &&
    previous?.schemaVersion === thesis.schemaVersion &&
    previous.roundKey === thesis.roundKey &&
    previous.technicalDecisionAt === thesis.technicalDecisionAt &&
    previous.openingDecisionAt === thesis.openingDecisionAt &&
    previous.observedAt >= round.startsAt &&
    previous.observedAt < thesis.observedAt;
  const previousStatus = eligible ? previous.status : null;
  const callStatus = getRoundCallStatus(thesis);
  const samePolicy =
    eligible &&
    Object.hasOwn(thesis, 'settlementRisk') === Object.hasOwn(previous, 'settlementRisk') &&
    thesis.settlementRisk?.version === previous.settlementRisk?.version;
  const previousCallStatus = samePolicy ? getRoundCallStatus(previous) : null;
  const continues = previousCallStatus === callStatus;
  const warning = ['confirmed-reversal', 'weakening'].includes(callStatus);
  // The store restores this timestamp on older warning records when their
  // preceding assessments are available.
  const statusSince = (continues && previous.statusSince) || issuedAt;
  const triggerEvidence = warning
    ? (continues && previous.triggerEvidence) || getRoundTriggerEvidence(thesis)
    : null;
  return {
    ...thesis,
    ...(Object.hasOwn(thesis, 'settlementRisk') && {
      guidance:
        callStatus === 'confirmed-reversal' &&
        issuedAt >= thesis.observedAt &&
        issuedAt < thesis.guidanceValidUntil
          ? 'CONSIDER_EARLY_SALE'
          : 'HOLD',
    }),
    previousStatus,
    previousCallStatus,
    statusSince,
    triggerEvidence,
  };
};

export const assessRoundThesis = (input) => {
  const context = input.marketRegime;
  const marketRegime =
    context &&
    context.availableAt <= input.observedAt &&
    context.endAt === input.issue?.anchor?.eventAt &&
    context.price === input.issue?.anchor?.price
      ? context
      : null;
  const thesis = assessCurrentThesis({ ...input, marketRegime });
  const settlementRisk = assessCoinbaseCloseRisk(input);
  const closingWindow = input.opening?.decision?.reference?.closingWindow;
  const inAverage =
    closingWindow?.sampleCount === 60 &&
    closingWindow.sampleIntervalMs === 1000 &&
    closingWindow.startAt === closingWindow.endAt - 60_000 &&
    closingWindow.startAt <= input.observedAt &&
    input.observedAt < closingWindow.endAt &&
    getOpeningRoundContract(input.opening, input.observedAt);
  const recovery = {
    sourceId: 'coinbase-btc-usd',
    status: settlementRisk.status === 'available' ? 'estimated' : 'unavailable',
    requirement: {
      version: settlementRisk.version,
      remainingMs: settlementRisk.remainingMs,
      sourceId: settlementRisk.sourceId,
      side: thesis.side,
      target: settlementRisk.target ?? null,
      currentPrice: settlementRisk.currentPrice ?? null,
      status: settlementRisk.status,
      reason: settlementRisk.reason,
      sampleCount: settlementRisk.sampleCount,
      possibleWins: settlementRisk.possibleWins ?? null,
    },
  };
  const assessment = {
    ...thesis,
    // Scheduled slots are not received BRTI observations. A Coinbase ticker
    // or candle cannot reconstruct the elapsed part of the official average.
    ...(inAverage && {
      closingAverage: {
        source: 'cf-brti',
        sampleCount: closingWindow.sampleCount,
        remainingSlots: Math.ceil(
          (closingWindow.endAt - input.observedAt) / closingWindow.sampleIntervalMs,
        ),
        observedAverage: null,
      },
    }),
    ...(marketRegime && {
      marketRegime: describeReassessment(
        marketRegime,
        input.opening.technical.marketRegime,
        settlementRisk,
      ),
    }),
    settlementRisk,
    guidanceValidUntil: getEarlySaleDeadline(
      thesis.side,
      settlementRisk,
      input.market,
      input.observedAt,
    ),
    recovery,
  };
  return withPreviousRoundThesis(
    { ...assessment, strongFailure: getRoundCallStatus(assessment) === 'confirmed-reversal' },
    input.previous,
  );
};

// Context for reviewing the original thesis. Keep the empirical recovery
// distribution, contract settlement projection and early-sale gates independent.
const describeReassessment = (current, opening, risk) => {
  const {
    schemaVersion,
    regime,
    volatility,
    crisis,
    crisisSources,
    confidence,
    readings,
    endAt,
    availableAt,
    patternReliability,
    invalidationBuffer,
  } = current;
  const movement = readings.atr * Math.sqrt(risk.remainingMs / 60_000);
  return {
    schemaVersion,
    regime,
    volatility,
    crisis,
    crisisSources,
    confidence,
    endAt,
    availableAt,
    patternReliability,
    invalidationBuffer,
    persistence: readings.persistence,
    changedSinceOpening: opening
      ? opening.regime !== regime || opening.volatility !== volatility || opening.crisis !== crisis
      : null,
    remainingAtrScale: movement > 0 ? movement : null,
    targetDistanceInRanges:
      movement > 0 && Number.isFinite(risk.distanceFromTarget)
        ? Math.abs(risk.distanceFromTarget) / movement
        : null,
  };
};
