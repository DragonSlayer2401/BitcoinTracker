import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { readOpeningTradeTrend } from './roundTradeTrend.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import {
  createPricePathForecast,
  samplePricePath,
} from '../../TechnicalForecast/utils/pricePaths.utils';
import { getOpeningRound, nextRoundLeadMs, openingRoundDurationMs } from './roundSchedule.utils';
import { readCloses, sameMonitoringSeries } from './roundStructureAssessment.utils';
import { evaluateMidpointApproach, evaluateOpeningChartMove } from './openingSignalEvidence.utils';
import {
  INCUMBENT_OPENING_VERSION,
  SUPPORT_OPENING_VERSION,
  isRecordedSupportVersion,
} from './openingModel.config';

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

const readPrices = (sample, observedPrices) => {
  const { issue } = sample;
  const cutoff = issue.decisionAt;
  const startAt = Math.max(1, cutoff - issue.lookbackMs);
  const supported = chartPriceSeries[issue.series?.sourceId];
  if (
    supported?.sourceId !== 'coinbase-btc-usd' ||
    !sameMonitoringSeries(issue.series, supported) ||
    !isMarketTime(issue.lookbackMs)
  )
    return null;
  const prices = new Map();
  const add = (point) => {
    if (
      !positive(point?.price) ||
      !isMarketTime(point.eventAt) ||
      point.eventAt < startAt ||
      !isMarketTime(point.availableAt) ||
      point.eventAt > point.availableAt ||
      point.availableAt > cutoff
    )
      return;
    const previous = prices.get(point.eventAt);
    if (previous === null) return;
    if (previous && previous.price !== point.price) prices.set(point.eventAt, null);
    else if (
      !previous ||
      point.receipt ||
      (positive(point.open) && !positive(previous.open)) ||
      (point.receivedAt && !previous.receivedAt) ||
      point.availableAt < previous.availableAt
    )
      prices.set(point.eventAt, point);
  };
  const match =
    observedPrices?.decisionAt === cutoff &&
    observedPrices.snapshot?.decisionAt === cutoff &&
    observedPrices.snapshot.provenance === issue.provenance &&
    sameMonitoringSeries(observedPrices.series, issue.series);
  if (match) {
    const seconds = 60;
    for (const bar of observedPrices.snapshot.bars?.[seconds] ?? []) {
      if (
        bar.state === 'complete' &&
        bar.reason === null &&
        bar.revisionCutoff === cutoff &&
        bar.intervalSeconds === seconds &&
        bar.endAt === bar.startAt + seconds * 1000 &&
        sameMonitoringSeries(bar, issue.series)
      )
        add({
          price: bar.close,
          eventAt: bar.endAt,
          availableAt: bar.availableAt,
          open: bar.open,
          barStartsAt: bar.startAt,
        });
    }
    const underlying = observedPrices.readTrendPrices?.() ?? {};
    for (const point of underlying[supported.sourceId] ?? []) add(point);
  }
  add(issue.anchor);
  const sorted = [...prices.values()].filter(Boolean).sort((a, b) => a.eventAt - b.eventAt);
  const last = sorted.at(-1);
  if (!last) return [];
  const { price, eventAt, availableAt, receivedAt } = last;
  return [
    {
      series: supported,
      anchor: { price, eventAt, availableAt, ...(receivedAt && { receivedAt }) },
      fresh: cutoff - eventAt <= 65_000,
      observations: sorted.filter((point) => point.eventAt >= eventAt - openingRoundDurationMs),
    },
  ];
};

export const projectedTrend = (method, points, leadMs) => {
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

const readChartPoints = (issue, chartHorizon) => {
  if (chartHorizon?.status !== 'issued' || !positive(chartHorizon.expectedPrice)) return [];
  return [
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
};

const readTrend = (issue, round, pricePaths, chartHorizon, observations, guards) => {
  const leadMs = round.startsAt - issue.decisionAt;
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  const audit = {};
  const observed = () => ({ ...readObservedTrend(observations), ...audit });
  const trained = chartHorizon?.mode === 'trained';
  for (const source of trained ? ['chart', 'primary'] : ['primary', 'chart']) {
    if (source === 'primary') {
      if (!primary) continue;
      if (guards?.midpoint && ['range_reversion', 'return_to_range'].includes(primary.kind)) {
        const closes = readCloses(guards.prices, issue, issue.decisionAt - issue.lookbackMs, 60);
        audit.midpoint = {
          ...evaluateMidpointApproach(issue.anchor.price, primary.objective, closes),
          scenario: primary.kind,
        };
        if (!audit.midpoint.accepted) continue;
      }
      const path = projectedTrend('primary_path_trend', primary.points, leadMs);
      if (guards?.observedSupport && path?.side === 'UP') {
        const closes = readCloses(guards.prices, issue, issue.decisionAt - issue.lookbackMs, 60)
          .slice(-2)
          .map(({ close, endAt, availableAt }) => ({ close, endAt, availableAt }));
        const [previous, latest] = closes;
        const accepted =
          !!latest && latest.close > previous.close && issue.anchor.price >= latest.close;
        audit.observedSupport = { accepted, closes, anchorPrice: issue.anchor.price };
        if (!accepted) continue;
      }
      if (path) return { ...path, ...audit };
      continue;
    }
    const points = readChartPoints(issue, chartHorizon);
    if (!points.length) continue;
    if (guards?.flat) {
      audit.chart = {
        ...evaluateOpeningChartMove(issue.anchor.price, chartHorizon, guards.pathEvidence),
        projectedOpen: samplePricePath({ points }, leadMs),
        mode: chartHorizon.mode,
      };
      if (!audit.chart.accepted) return observed();
    }
    const chart = projectedTrend(trained ? 'trained_chart_trend' : 'chart_trend', points, leadMs);
    if (chart) return { ...chart, ...audit };
  }
  return observed();
};

export const readObservedTrend = (observations) => {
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
const prepareTrendForecast = (issue, structure, prices) => {
  const { series, anchor } = prices;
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
  return { chartIssue, prices, evidence, pricePaths, chartHorizon };
};

const prepareOpeningDecision = (round, sample, structure, observedPrices) => {
  const issue = sample?.issue;
  if (
    !isNextRoundCutoff(round, issue?.decisionAt) ||
    issue.provenance !== 'original-recording' ||
    issue.schemaVersion !== 'chart-price-forecast-v2' ||
    !Array.isArray(issue.forecasts)
  )
    return null;
  const candidates = readPrices(sample, observedPrices) ?? [];
  const trades = readOpeningTradeTrend(sample.spotTrades, issue.decisionAt);
  if (trades) {
    if (candidates.some((candidate) => candidate.fresh)) candidates.push(trades);
    else candidates.unshift(trades);
  }
  const [preferred, ...alternates] = candidates;
  if (!preferred) return null;
  const original = prepareTrendForecast(issue, structure, preferred);
  const others = new Map();
  const assess = (input, selectTrend, guards) => {
    const { chartIssue, pricePaths, chartHorizon, prices, evidence } = input;
    return selectTrend(chartIssue, round, pricePaths, chartHorizon, prices.observations, {
      ...guards,
      prices: observedPrices,
      pathEvidence: evidence,
    });
  };
  return (selectTrend, guards) => {
    const trend = assess(original, selectTrend, guards);
    if (trend.method.endsWith('_tie_up'))
      for (const alternate of alternates) {
        if (!alternate.fresh && preferred.fresh) continue;
        if (!others.has(alternate))
          others.set(alternate, prepareTrendForecast(issue, structure, alternate));
        const other = others.get(alternate);
        const fallback = assess(other, selectTrend, guards);
        if (!fallback.method.endsWith('_tie_up'))
          return {
            input: other,
            trend: fallback,
            preferredTie: { sourceId: preferred.series.sourceId, ...trend },
          };
      }
    return { input: original, trend };
  };
};

export const createNextRoundTechnical = (
  round,
  sample,
  structure,
  observedPrices,
  selectTrend = readTrend,
  modelVersion = INCUMBENT_OPENING_VERSION,
) => {
  const select = prepareOpeningDecision(round, sample, structure, observedPrices);
  if (!select) return null;
  const { input, trend, preferredTie } = select(selectTrend, {
    observedSupport: modelVersion === SUPPORT_OPENING_VERSION,
  });
  const { chartIssue, prices, pricePaths, chartHorizon, evidence } = input;
  const { series, anchor, observations } = prices;
  const { issue } = sample;
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  return freezeEvidence({
    schemaVersion: 'round-opening-technical-v2',
    modelVersion,
    roundKey: round.key,
    decisionAt: issue.decisionAt,
    provenance: issue.provenance,
    series,
    anchor,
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
      ...(preferredTie && { preferredTie }),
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

// All four research decisions use the exact chart sample, point receipts, and
// price paths of this one-hour issuance. Only the live incumbent is published.
export const createOpeningGuardComparison = (round, sample, structure, observedPrices) => {
  const select = prepareOpeningDecision(round, sample, structure, observedPrices);
  if (!select) return null;
  const compare = (guards) => {
    const { input, trend, preferredTie } = select(readTrend, guards);
    const { method, ...details } = trend;
    const { anchor, series, observations } = input.prices;
    return {
      ...details,
      rule: method,
      sourceId: series.sourceId,
      anchor,
      primaryPathId: input.pricePaths.primaryPathId,
      observationCount: observations.length,
      ...(preferredTie && { preferredTie }),
    };
  };
  return freezeEvidence({
    schemaVersion: 'opening-guards-v1',
    roundKey: round.key,
    decisionAt: sample.issue.decisionAt,
    incumbent: compare({}),
    midpointOnly: compare({ midpoint: true }),
    flatOnly: compare({ flat: true }),
    combined: compare({ midpoint: true, flat: true }),
    observedSupport: {
      ...compare({ observedSupport: true }),
      modelVersion: SUPPORT_OPENING_VERSION,
    },
  });
};

// The stored fallback may contain an entire nested observation receipt. Compare
// its values independent of object-key ordering during transport or archival.
const sameRecordedValue = (left, right) => {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameRecordedValue(left[key], right[key]))
  );
};

export const matchesOpeningGuardIncumbent = (comparison, technical) => {
  const incumbent = isRecordedSupportVersion(technical?.modelVersion)
    ? comparison?.observedSupport
    : comparison?.incumbent;
  const trend = technical?.trend;
  return Boolean(
    comparison?.schemaVersion === 'opening-guards-v1' &&
    technical?.schemaVersion === 'round-opening-technical-v2' &&
    technical.provenance === 'original-recording' &&
    comparison.roundKey === technical.roundKey &&
    comparison.decisionAt === technical.decisionAt &&
    ['UP', 'DOWN'].includes(incumbent?.side) &&
    incumbent.side === trend?.side &&
    typeof incumbent.rule === 'string' &&
    incumbent.rule === trend.method &&
    Object.hasOwn(chartPriceSeries, incumbent.sourceId) &&
    incumbent.sourceId === technical.series?.sourceId &&
    incumbent.primaryPathId === technical.pricePaths?.primaryPathId &&
    positive(technical.anchor?.price) &&
    sameRecordedValue(incumbent.anchor, technical.anchor) &&
    Number.isSafeInteger(incumbent.observationCount) &&
    incumbent.observationCount > 0 &&
    incumbent.observationCount === trend.observationCount &&
    ['projectedOpen', 'projectedEndpoint', 'endpointElapsedMs'].every(
      (key) => incumbent[key] === trend[key],
    ) &&
    sameRecordedValue(incumbent.comparison, trend.comparison),
  );
};

export const createNextRoundDecision = (round, technical, issuedAt) => {
  if (
    technical?.schemaVersion !== 'round-opening-technical-v2' ||
    technical.series?.sourceId !== 'coinbase-btc-usd' ||
    technical.series.instrument !== 'BTC-USD' ||
    technical.series.currency !== 'USD' ||
    !['trade-history', 'native-minutes'].includes(technical.series.construction) ||
    technical.roundKey !== round?.key ||
    !isNextRoundCutoff(round, technical.decisionAt) ||
    !isNextRoundCutoff(round, issuedAt) ||
    issuedAt < technical.decisionAt ||
    !['UP', 'DOWN'].includes(technical.trend?.side)
  )
    return null;
  return freezeEvidence({
    schemaVersion: 'round-opening-decision-v2',
    modelVersion: technical.modelVersion ?? 'opening-path-v1',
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
