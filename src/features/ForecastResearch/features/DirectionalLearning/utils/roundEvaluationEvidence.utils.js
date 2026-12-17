import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import {
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { isOpeningDecisionKnown } from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningTiming.utils';
import { isNextRoundCutoff } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { openingTradeSeries } from '@/features/Forecasting/features/RoundForecast/utils/roundTradeTrend.utils';
import { getOpeningRoundContract } from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningContract.utils';
import { chartPriceSeries } from '@/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils';
import { sameMonitoringSeries } from '@/features/Forecasting/features/RoundForecast/utils/roundStructureAssessment.utils';

export const isEvaluationRound = (round) => {
  const scheduled = getOpeningRound(round?.startsAt);
  return Boolean(
    scheduled &&
    scheduled.key === round.key &&
    scheduled.startsAt === round.startsAt &&
    scheduled.expiresAt === round.expiresAt,
  );
};

const positive = (price) => Number.isFinite(price) && price > 0;
export const assertEvaluationSchedule = (rounds, asOf) => {
  if (!isMarketTime(asOf) || !Array.isArray(rounds))
    throw new Error('Supply a round schedule and evidence cutoff.');
  rounds.forEach((row, index) => {
    const round = row?.opening?.round;
    if (
      !isEvaluationRound(round) ||
      round.expiresAt > asOf ||
      (index > 0 && rounds[index - 1].opening.round.expiresAt !== round.startsAt)
    )
      throw new Error(
        'The cohort must contain exactly one row per consecutive completed UTC round.',
      );
  });
};
const by = (time, cutoff) => isMarketTime(time) && time <= cutoff;

export const classifyRoundOpening = ({ opening, decisionRecordedAt }, asOf) => {
  const { round, technical, technicalIssuedAt, technicalObservedAt, decision, missedAt } = opening;
  const status = (value, side = null) => ({ status: value, side });
  if (!isEvaluationRound(round) || !isMarketTime(asOf)) return status('invalid');
  if (!technical && decision) return status('invalid');
  if (!technical || technicalIssuedAt > asOf)
    return status(by(missedAt, asOf) ? 'missed' : 'missing');
  const anchor = technical.anchor;
  if (
    technical.roundKey !== round.key ||
    technical.provenance !== 'original-recording' ||
    !(
      sameMonitoringSeries(technical.series, chartPriceSeries[technical.series?.sourceId]) ||
      sameMonitoringSeries(technical.series, openingTradeSeries)
    ) ||
    !positive(anchor?.price) ||
    !by(anchor.eventAt, anchor.availableAt) ||
    !by(anchor.availableAt, technical.decisionAt) ||
    !by(technical.decisionAt, technicalObservedAt) ||
    !by(technicalObservedAt, technicalIssuedAt) ||
    !by(technicalIssuedAt, asOf)
  )
    return status('invalid');
  if (!decision || decisionRecordedAt > asOf) return status('incomplete');
  if (
    decision.issuedAt !== decisionRecordedAt ||
    !by(technicalIssuedAt, decisionRecordedAt) ||
    decision.roundKey !== round.key ||
    decision.technicalDecisionAt !== technical.decisionAt
  )
    return status('invalid');
  if (
    ['round-opening-decision-v2', 'round-opening-decision-v3'].includes(decision.schemaVersion) &&
    technical.schemaVersion === decision.schemaVersion.replace('decision', 'technical') &&
    isNextRoundCutoff(round, technical.decisionAt) &&
    ['UP', 'DOWN'].includes(decision.side) &&
    decision.side === technical.trend?.side &&
    technical.trend.targetStartsAt === round.startsAt &&
    technical.trend.targetExpiresAt === round.expiresAt
  ) {
    if (decision.issuedAt >= round.startsAt) return status('late', decision.side);
    return isOpeningDecisionKnown(opening, asOf)
      ? status('issued', decision.side)
      : status('invalid');
  }
  if (
    decision.schemaVersion === 'round-opening-decision-v1' &&
    isOpeningDecisionKnown(opening, asOf)
  ) {
    if (decision.side === 'PASS') return status('pass');
    if (['UP', 'DOWN'].includes(decision.side)) return status('legacy', decision.side);
  }
  return status('invalid');
};

// A prior-round baseline may query a much earlier cutoff than the final report.
// Ignore references, corrections, and outcome receipts unavailable at that cutoff.
export const resolveRoundOutcome = ({ opening, outcomes = [], conflicts = [] }, asOf) => {
  const empty = (status) => ({
    status,
    outcome: null,
    contract: null,
    availableAt: null,
    linkage: null,
  });
  const { round, decision } = opening;
  if (!isEvaluationRound(round) || !isMarketTime(asOf)) return empty('unmatched');
  if (conflicts.some((item) => item.kind === 'reference' && by(item.observedAt, asOf)))
    return empty('conflicting');
  const reference = decision?.reference;
  const referenceAt = ['round-opening-decision-v2', 'round-opening-decision-v3'].includes(
    decision?.schemaVersion,
  )
    ? reference?.recordedAt
    : decision?.issuedAt;
  const hasReference = Boolean(reference && !(isMarketTime(referenceAt) && referenceAt > asOf));
  const expected = hasReference ? getOpeningRoundContract(opening, asOf) : null;
  if (
    hasReference &&
    (!expected ||
      !by(reference.receivedAt, reference.marketReceivedAt) ||
      !by(reference.marketReceivedAt, reference.availableAt))
  )
    return empty('unmatched');
  let first = null;
  for (const row of outcomes) {
    if (!['round_monitoring_assessments', 'chart_evidence_events'].includes(row.source)) continue;
    const { contract, outcome, recordedAt, availableAt } = row;
    if (
      !by(recordedAt, availableAt) ||
      !by(availableAt, asOf) ||
      contract?.startsAt !== round.startsAt ||
      contract.expiresAt !== round.expiresAt ||
      !isVerifiedKalshiOutcome(outcome, contract, recordedAt)
    )
      continue;
    if (
      first &&
      (!isSameKalshiContract(first.contract, contract) ||
        first.outcome.result !== outcome.result ||
        first.outcome.observedPrice !== outcome.observedPrice)
    )
      return empty('conflicting');
    if (!first || availableAt < first.availableAt) first = row;
  }
  if (!first) return empty('unresolved');
  if (expected && !isSameKalshiContract(expected, first.contract)) return empty('unmatched');
  return {
    status: 'verified',
    outcome: first.outcome,
    contract: first.contract,
    availableAt: first.availableAt,
    linkage: expected ? 'opening_reference' : 'scheduled_contract',
  };
};

// Both terms of the comparison must come from the original recording. Most
// model/path issues omit a prior price, so no momentum call can be recovered.
export const getRecordedMomentum = (technical) => {
  const { anchor, trend, decisionAt } = technical;
  const point = trend?.comparison;
  if (
    !point ||
    !by(point.eventAt, point.availableAt) ||
    !by(point.availableAt, decisionAt) ||
    point.eventAt > anchor.eventAt ||
    point.eventAt < anchor.eventAt - openingRoundDurationMs
  )
    return null;
  let change = null;
  if (positive(point.price) && point.eventAt < anchor.eventAt) change = anchor.price - point.price;
  else if (
    technical.series.sourceId === 'coinbase-btc-usd' &&
    positive(point.open) &&
    positive(point.close) &&
    point.eventAt - point.barStartsAt === 60000
  )
    change = point.close - point.open;
  return change > 0 ? 'UP' : change < 0 ? 'DOWN' : null;
};
