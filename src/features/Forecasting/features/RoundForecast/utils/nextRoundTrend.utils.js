import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { selectRecordedBrtiObservations } from '../../LiveEstimates/utils/kalshi/settlementEvidence.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import {
  createPricePathForecast,
  samplePricePath,
} from '../../TechnicalForecast/utils/pricePaths.utils';
import { getOpeningRound, nextRoundLeadMs, openingRoundDurationMs } from './roundSchedule.utils';
import { sameMonitoringSeries } from './roundStructureAssessment.utils';

const positive = (price) => Number.isFinite(price) && price > 0;

export const isNextRoundCutoff = (round, cutoff) => {
  const schedule = getOpeningRound(round?.startsAt);
  return Boolean(
    schedule &&
    schedule.key === round.key &&
    schedule.startsAt === round.startsAt &&
    schedule.expiresAt === round.expiresAt &&
    isMarketTime(cutoff) &&
    cutoff >= schedule.startsAt - nextRoundLeadMs &&
    cutoff < schedule.startsAt,
  );
};

// Exclude an ambiguous second without discarding independent, verified seconds in the batch.
const readIndexReceipts = (observations, startAt, asOf) => {
  const groups = new Map();
  for (const observation of observations ?? []) {
    const time = observation?.sourceCalculatedAt ?? observation?.eventAt;
    if (!isMarketTime(time) || time < startAt || time > asOf) continue;
    if (!groups.has(time)) groups.set(time, []);
    groups.get(time).push(observation);
  }
  return [...groups].map(([eventAt, rows]) => ({
    eventAt,
    ...selectRecordedBrtiObservations({
      observations: rows,
      asOf,
      startAt: eventAt,
      endAt: eventAt,
    }),
  }));
};

const readPrices = (sample, observedPrices) => {
  const { issue } = sample;
  const cutoff = issue.decisionAt;
  const startAt = Math.max(1, cutoff - issue.lookbackMs);
  const supported = chartPriceSeries[issue.series?.sourceId];
  if (
    !supported ||
    !sameMonitoringSeries(issue.series, supported) ||
    !isMarketTime(issue.lookbackMs)
  )
    return null;
  const prices = { 'cf-brti': new Map(), 'coinbase-btc-usd': new Map() };
  const add = (sourceId, point) => {
    if (
      !positive(point?.price) ||
      !isMarketTime(point.eventAt) ||
      point.eventAt < startAt ||
      !isMarketTime(point.availableAt) ||
      point.eventAt > point.availableAt ||
      point.availableAt > cutoff
    )
      return;
    const history = prices[sourceId];
    const previous = history.get(point.eventAt);
    if (previous === null) return;
    if (previous && previous.price !== point.price) history.set(point.eventAt, null);
    else if (
      !previous ||
      point.receipt ||
      (positive(point.open) && !positive(previous.open)) ||
      (point.receivedAt && !previous.receivedAt) ||
      point.availableAt < previous.availableAt
    )
      history.set(point.eventAt, point);
  };
  const match =
    observedPrices?.decisionAt === cutoff &&
    observedPrices.snapshot?.decisionAt === cutoff &&
    observedPrices.snapshot.provenance === issue.provenance &&
    sameMonitoringSeries(observedPrices.series, issue.series);
  if (match) {
    const seconds = supported.sourceId === 'cf-brti' ? 5 : 60;
    for (const bar of observedPrices.snapshot.bars?.[seconds] ?? []) {
      if (
        bar.state === 'complete' &&
        bar.reason === null &&
        bar.revisionCutoff === cutoff &&
        bar.intervalSeconds === seconds &&
        bar.endAt === bar.startAt + seconds * 1000 &&
        sameMonitoringSeries(bar, issue.series)
      )
        add(supported.sourceId, {
          price: bar.close,
          eventAt: bar.endAt,
          availableAt: bar.availableAt,
          ...(seconds === 60 && { open: bar.open, barStartsAt: bar.startAt }),
        });
    }
    const underlying = observedPrices.readTrendPrices?.() ?? {};
    for (const [sourceId, points] of Object.entries(underlying)) {
      if (Object.hasOwn(prices, sourceId)) for (const point of points) add(sourceId, point);
    }
  }
  add(supported.sourceId, issue.anchor);
  for (const { eventAt, knownSlots, reason } of readIndexReceipts(
    sample.observations,
    startAt,
    cutoff,
  )) {
    if (reason?.startsWith('conflicting_reference')) prices['cf-brti'].set(eventAt, null);
    for (const receipt of knownSlots) {
      add('cf-brti', {
        price: Number(receipt.value),
        eventAt: receipt.observedAt,
        availableAt: receipt.availableAt,
        receivedAt: receipt.receivedAt,
        receipt,
      });
    }
  }
  const candidates = [];
  const other = supported.sourceId === 'cf-brti' ? 'coinbase-btc-usd' : 'cf-brti';
  for (const sourceId of [supported.sourceId, other]) {
    const sorted = [...prices[sourceId].values()]
      .filter(Boolean)
      .sort((a, b) => a.eventAt - b.eventAt);
    const last = sorted.at(-1);
    if (!last) continue;
    const { price, eventAt, availableAt, receivedAt } = last;
    const sourceInterval = sourceId === 'cf-brti' ? 1000 : 60_000;
    candidates.push({
      series: chartPriceSeries[sourceId],
      anchor: { price, eventAt, availableAt, ...(receivedAt && { receivedAt }) },
      anchorReceipt: last.receipt ?? null,
      fresh: cutoff - eventAt <= sourceInterval + 5000,
      observations: sorted.filter((point) => point.eventAt >= eventAt - openingRoundDurationMs),
    });
  }
  if (
    candidates.length === 2 &&
    !candidates[0].fresh &&
    candidates[1].anchor.eventAt > candidates[0].anchor.eventAt
  )
    candidates.reverse();
  return candidates;
};

const projectedTrend = (method, points, leadMs) => {
  const projectedOpen = samplePricePath({ points }, leadMs);
  const endpoint = points.at(-1);
  if (!positive(projectedOpen) || !positive(endpoint?.price) || endpoint.price === projectedOpen)
    return null;
  return {
    method,
    side: endpoint.price > projectedOpen ? 'UP' : 'DOWN',
    projectedOpen,
    projectedEndpoint: endpoint.price,
    endpointElapsedMs: endpoint.elapsedMs,
  };
};

const readTrend = (issue, round, pricePaths, chartHorizon, observations) => {
  const leadMs = round.startsAt - issue.decisionAt;
  const chart = () => {
    if (chartHorizon?.status !== 'issued' || !positive(chartHorizon.expectedPrice)) return null;
    const points = [
      { elapsedMs: 0, price: issue.anchor.price },
      ...issue.forecasts
        .filter(
          (row) =>
            row.status === 'issued' &&
            row.mode === chartHorizon.mode &&
            row.horizonSeconds <= chartHorizon.horizonSeconds &&
            positive(row.expectedPrice),
        )
        .map((row) => ({ elapsedMs: row.horizonSeconds * 1000, price: row.expectedPrice })),
    ].sort((a, b) => a.elapsedMs - b.elapsedMs);
    return projectedTrend(
      chartHorizon.mode === 'trained' ? 'trained_chart_trend' : 'chart_trend',
      points,
      leadMs,
    );
  };
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  const projected =
    (chartHorizon?.mode === 'trained' && chart()) ||
    (primary && projectedTrend('primary_path_trend', primary.points, leadMs)) ||
    chart();
  if (projected) return projected;
  const first = observations[0];
  const last = observations.at(-1);
  const previous =
    first.price !== last.price
      ? first
      : observations.findLast((point) => point.price !== last.price);
  if (previous)
    return {
      method: previous === first ? 'observed_price_trend' : 'recent_price_change',
      side: last.price > previous.price ? 'UP' : 'DOWN',
      comparison: previous,
    };
  const candle = observations.findLast(
    (point) => positive(point.open) && point.open !== point.price,
  );
  if (candle)
    return {
      method: 'observed_candle_body',
      side: candle.price > candle.open ? 'UP' : 'DOWN',
      comparison: {
        open: candle.open,
        close: candle.price,
        barStartsAt: candle.barStartsAt,
        eventAt: candle.eventAt,
        availableAt: candle.availableAt,
      },
    };
  return {
    method: observations.length === 1 ? 'single_observation_tie_up' : 'flat_price_tie_up',
    side: 'UP',
  };
};

/** Predict the direction from the upcoming open to its close using this actual pre-open cutoff.
 * The 15-minute models stop before the target close. Their direction over the covered part of
 * the target round supplies the call; neither a price nor a probability is extrapolated. */
const forecastTrend = (round, issue, structure, prices) => {
  const { series, anchor, anchorReceipt, observations } = prices;
  const compatible =
    sameMonitoringSeries(series, issue.series) &&
    issue.anchor?.price === anchor.price &&
    issue.anchor.eventAt === anchor.eventAt;
  const chartIssue = compatible
    ? issue
    : { ...issue, series, anchor, forecasts: [], timeframes: [] };
  const validStructure = compatible ? structure : null;
  const pricePaths = createPricePathForecast(chartIssue, validStructure);
  const evidence = pricePaths.evidence ?? getPricePathEvidence(chartIssue, validStructure);
  const chartHorizon =
    chartIssue.forecasts.find((row) => row.horizonSeconds * 1000 === openingRoundDurationMs) ??
    null;
  const trend = readTrend(chartIssue, round, pricePaths, chartHorizon, observations);
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  return freezeEvidence({
    schemaVersion: 'round-opening-technical-v2',
    roundKey: round.key,
    decisionAt: issue.decisionAt,
    provenance: issue.provenance,
    series,
    anchor,
    anchorReceipt,
    chart: {
      schemaVersion: issue.schemaVersion,
      lookbackMs: issue.lookbackMs,
      timeframes: chartIssue.timeframes,
      roundHorizon: chartHorizon,
    },
    pricePaths,
    ...(!pricePaths.evidence && { observedStructure: evidence }),
    trend: {
      ...trend,
      targetStartsAt: round.startsAt,
      targetExpiresAt: round.expiresAt,
      projectedThrough: trend.endpointElapsedMs ? issue.decisionAt + trend.endpointElapsedMs : null,
      observationCount: observations.length,
      firstObservationAt: observations[0].eventAt,
    },
    thesis: {
      outlook: trend.side === 'UP' ? 'bullish' : 'bearish',
      reason: trend.method,
      primaryPathId: pricePaths.primaryPathId,
      scenario: primary?.kind ?? null,
      supporting: evidence.chartEvidence?.supporting ?? chartHorizon?.supportingEvidence ?? [],
      contradicting:
        evidence.chartEvidence?.contradicting ?? chartHorizon?.contradictoryEvidence ?? [],
    },
    dataQuality: {
      anchorAgeMs: issue.decisionAt - anchor.eventAt,
      structureAt: pricePaths.structureAt,
      resolutionMs: evidence.resolutionMs ?? null,
      pathReason: pricePaths.reason,
      chartLimitations: chartHorizon?.limitations ?? [],
    },
  });
};

export const createNextRoundTechnical = (round, sample, structure, observedPrices) => {
  const issue = sample?.issue;
  if (
    !isNextRoundCutoff(round, issue?.decisionAt) ||
    issue.provenance !== 'original-recording' ||
    issue.schemaVersion !== 'chart-price-forecast-v2' ||
    !Array.isArray(issue.forecasts)
  )
    return null;
  const [preferred, alternate] = readPrices(sample, observedPrices) ?? [];
  if (!preferred) return null;
  const original = forecastTrend(round, issue, structure, preferred);
  if (
    original.trend.method.endsWith('_tie_up') &&
    alternate &&
    (alternate.fresh || !preferred.fresh)
  ) {
    const other = forecastTrend(round, issue, structure, alternate);
    if (!other.trend.method.endsWith('_tie_up')) return other;
  }
  return original;
};

export const createNextRoundDecision = (round, technical, issuedAt) => {
  if (
    technical?.schemaVersion !== 'round-opening-technical-v2' ||
    technical.roundKey !== round?.key ||
    !isNextRoundCutoff(round, technical.decisionAt) ||
    !isNextRoundCutoff(round, issuedAt) ||
    issuedAt < technical.decisionAt ||
    !['UP', 'DOWN'].includes(technical.trend?.side)
  )
    return null;
  return freezeEvidence({
    schemaVersion: 'round-opening-decision-v2',
    roundKey: round.key,
    technicalDecisionAt: technical.decisionAt,
    issuedAt,
    remainingMs: round.expiresAt - issuedAt,
    side: technical.trend.side,
    reason: technical.trend.method,
    method: 'next_round_price_trend',
    pathIssueId: technical.pricePaths.id,
    primaryPathId: technical.pricePaths.primaryPathId,
    reference: null,
    expectedSettlement: null,
    probability: null,
    calibrationStatus: 'unvalidated',
  });
};
