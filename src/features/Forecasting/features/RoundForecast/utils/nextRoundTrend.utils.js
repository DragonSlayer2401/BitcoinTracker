import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { readLatestRoundTrade, readOpeningTradeTrend } from './roundTradeTrend.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { getPricePathEvidence } from '../../TechnicalForecast/utils/pricePathEvidence.utils';
import {
  createPricePathForecast,
  samplePricePath,
} from '../../TechnicalForecast/utils/pricePaths.utils';
import { getOpeningRound, nextRoundLeadMs, openingRoundDurationMs } from './roundSchedule.utils';
import { readCloses, sameMonitoringSeries } from './roundStructureAssessment.utils';
import { getOpeningPattern, readOpeningStructure } from './openingPattern.utils';
import { selectRegimeProjection } from './regimeOpening.utils';
import { analyzeMarketRegime } from '../../MarketRegime/utils/marketRegime.utils';
import {
  evaluateDownContinuation,
  evaluateMidpointApproach,
  evaluateOpeningChartMove,
  hasDownContinuationGap,
  isDownContinuationCall,
} from './openingSignalEvidence.utils';
import {
  DOWN_CONTINUATION_VERSION,
  INCUMBENT_OPENING_VERSION,
  LEGACY_INCUMBENT_OPENING_VERSION,
  LEGACY_SUPPORT_OPENING_VERSION,
  NO_OPENING_PATTERN,
  SUPPORT_OPENING_VERSION,
  isPatternOpeningVersion,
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
  // A chart can display its previous close briefly at a minute boundary.
  // A new prediction must use the minute that just finished.
  if (!last || last.eventAt !== Math.floor(cutoff / 60_000) * 60_000) return [];
  const { price, eventAt, availableAt, receivedAt } = last;
  return [
    {
      series: supported,
      anchor: { price, eventAt, availableAt, ...(receivedAt && { receivedAt }) },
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

const readProjection = (issue, round, pricePaths, chartHorizon, observations, guards) => {
  const leadMs = round.startsAt - issue.decisionAt;
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  const audit = {};
  const observed = () => ({ ...readObservedTrend(observations), ...audit });
  const supported = (projection) => {
    if (!projection || !guards.patternOnly) return projection;
    const pattern = getOpeningPattern(projection, pricePaths, guards.chart, issue.decisionAt);
    return pattern && { ...projection, pattern };
  };
  const trained = chartHorizon?.mode === 'trained';
  for (const source of trained ? ['chart', 'primary'] : ['primary', 'chart']) {
    if (guards.only && source !== guards.only) continue;
    if (source === 'primary') {
      if (!primary) continue;
      const path = supported(projectedTrend('primary_path_trend', primary.points, leadMs));
      if (!path && guards.patternOnly) continue;
      if (guards?.midpoint && ['range_reversion', 'return_to_range'].includes(primary.kind)) {
        const closes = readCloses(guards.prices, issue, issue.decisionAt - issue.lookbackMs, 60);
        audit.midpoint = {
          ...evaluateMidpointApproach(issue.anchor.price, primary.objective, closes),
          scenario: primary.kind,
        };
        if (!audit.midpoint.accepted) continue;
      }
      if (guards?.skipDownContinuation && primary.kind === 'trend_down' && path?.side === 'DOWN')
        continue;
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
    const chart = supported(
      projectedTrend(trained ? 'trained_chart_trend' : 'chart_trend', points, leadMs),
    );
    if (chart) return { ...chart, ...audit };
  }
  // Historical controls and shadow experiments retain their registered fallbacks.
  if (!guards.patternOnly || guards.research) return observed();
  return { ...audit, method: null, side: null };
};

const readTrend = (issue, round, paths, horizon, observations, guards) => {
  const read = (options) => readProjection(issue, round, paths, horizon, observations, options);
  const baseline = read(guards);
  if (!guards.patternOnly || !guards.marketRegime || !baseline.pattern) return baseline;
  const candidates = [baseline];
  const primary = baseline.method === 'primary_path_trend';
  const alternate = read({ ...guards, only: primary ? 'chart' : 'primary' });
  if (alternate.pattern) candidates.push(alternate);
  return selectRegimeProjection(candidates, paths, guards.chart, guards.marketRegime);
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
  const formation =
    evidence.formation &&
    validStructure?.timeframes
      ?.find((frame) => frame.intervalSeconds === evidence.frameIntervalSeconds)
      ?.formations?.find((item) => item.id === evidence.formation.id);
  const chart = {
    schemaVersion: issue.schemaVersion,
    lookbackMs: issue.lookbackMs,
    timeframes: chartIssue.timeframes,
    roundHorizon: chartHorizon,
    ...(formation?.category && { pathFormationCategory: formation.category }),
    structureSignals: readOpeningStructure(chartIssue, validStructure, pricePaths),
  };
  return { chartIssue, prices, evidence, pricePaths, chartHorizon, chart };
};

const prepareOpeningDecision = (
  round,
  sample,
  structure,
  observedPrices,
  allowTradeControl = false,
) => {
  const issue = sample?.issue;
  if (
    !isNextRoundCutoff(round, issue?.decisionAt) ||
    issue.provenance !== 'original-recording' ||
    issue.schemaVersion !== 'chart-price-forecast-v2' ||
    !Array.isArray(issue.forecasts)
  )
    return null;
  const candidates = readPrices(sample, observedPrices) ?? [];
  const trades = allowTradeControl && readOpeningTradeTrend(sample.spotTrades, issue.decisionAt);
  if (trades) candidates.push(trades);
  const [preferred, ...alternates] = candidates;
  if (!preferred) return null;
  const original = prepareTrendForecast(issue, structure, preferred);
  const context = Object.hasOwn(sample, 'marketRegime')
    ? sample.marketRegime
    : analyzeMarketRegime({ bars: observedPrices?.snapshot?.bars?.[60], cutoff: issue.decisionAt })
        .current;
  const marketRegime =
    context &&
    context.price === preferred.anchor.price &&
    context.endAt === preferred.anchor.eventAt &&
    context.availableAt <= issue.decisionAt
      ? context
      : null;
  original.marketRegime = marketRegime;
  const others = new Map();
  const assess = (input, selectTrend, guards) => {
    const { chartIssue, pricePaths, chartHorizon, prices, evidence } = input;
    return selectTrend(chartIssue, round, pricePaths, chartHorizon, prices.observations, {
      ...guards,
      chart: input.chart,
      prices: observedPrices,
      pathEvidence: evidence,
      marketRegime: input.marketRegime,
    });
  };
  return (selectTrend, guards) => {
    const trend = assess(original, selectTrend, guards);
    if (trend.method?.endsWith('_tie_up'))
      for (const alternate of alternates) {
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

const assessOpening = (
  round,
  sample,
  structure,
  observedPrices,
  selectTrend = readTrend,
  modelVersion = INCUMBENT_OPENING_VERSION,
) => {
  const select = prepareOpeningDecision(
    round,
    sample,
    structure,
    observedPrices,
    !isPatternOpeningVersion(modelVersion),
  );
  if (!select) return { technical: null, reason: 'missing_chart_history' };
  const { input, trend, preferredTie } = select(selectTrend, {
    patternOnly: isPatternOpeningVersion(modelVersion),
    observedSupport: isRecordedSupportVersion(modelVersion),
  });
  const { prices, pricePaths, chartHorizon, evidence, chart } = input;
  if (isPatternOpeningVersion(modelVersion)) {
    if (trend.observedSupport && trend.observedSupport.closes.length < 2)
      return { technical: null, reason: 'missing_support_close' };
    if (!trend.pattern) {
      const incomplete = !evidence.observedRange && chartHorizon?.status !== 'issued';
      return { technical: null, reason: incomplete ? 'missing_chart_history' : NO_OPENING_PATTERN };
    }
  }
  const { series, anchor, observations } = prices;
  const { issue } = sample;
  const primary = pricePaths.paths.find((path) => path.id === pricePaths.primaryPathId);
  const chartLead = ['chart_trend', 'trained_chart_trend'].includes(trend.method);
  const technical = freezeEvidence({
    schemaVersion: 'round-opening-technical-v2',
    modelVersion,
    roundKey: round.key,
    decisionAt: issue.decisionAt,
    provenance: issue.provenance,
    series,
    anchor,
    chart,
    pricePaths,
    ...(trend.weighting && { marketRegime: input.marketRegime }),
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
      supporting: chartLead
        ? (chartHorizon.supportingEvidence ?? [])
        : (evidence.chartEvidence?.supporting ?? []),
      contradicting: chartLead
        ? (chartHorizon.contradictoryEvidence ?? [])
        : (evidence.chartEvidence?.contradicting ?? []),
    },
    dataQuality: {
      anchorAgeMs: issue.decisionAt - anchor.eventAt,
      structureAt: pricePaths.structureAt,
      resolutionMs: evidence.resolutionMs ?? null,
      pathReason: pricePaths.reason,
      chartLimitations: chartHorizon?.limitations ?? [],
    },
  });
  return { technical, reason: null };
};

export const assessNextRoundOpening = (
  round,
  sample,
  structure,
  prices,
  version = INCUMBENT_OPENING_VERSION,
) =>
  assessOpening(
    round,
    sample,
    structure,
    prices,
    readTrend,
    isRecordedSupportVersion(version) ? SUPPORT_OPENING_VERSION : INCUMBENT_OPENING_VERSION,
  );

export const createNextRoundTechnical = (round, sample, structure, prices, version) =>
  assessNextRoundOpening(round, sample, structure, prices, version).technical;

// Only research can replay the pre-pattern rule and its raw-price fallbacks.
export const createResearchRoundTechnical = (
  round,
  sample,
  structure,
  prices,
  selectTrend,
  version = LEGACY_INCUMBENT_OPENING_VERSION,
) => assessOpening(round, sample, structure, prices, selectTrend, version).technical;

const confirmDownContinuation = (live, issue, observedPrices, marketData) => {
  const closes = readCloses(observedPrices, issue, issue.decisionAt - issue.lookbackMs, 60, {
    includeStale: true,
  })
    .slice(-2)
    .map(({ close, endAt, availableAt }) => ({ close, endAt, availableAt }));
  const candle = closes.at(-1);
  let latestPrice = { ...live.anchor, construction: live.construction };
  if (candle && candle.endAt > latestPrice.eventAt) {
    latestPrice = {
      price: candle.close,
      eventAt: candle.endAt,
      availableAt: candle.availableAt,
      construction: 'native-minutes',
    };
  }
  // Native candles cover [start,end). An execution at the latest candle's
  // end or later is the newer price, even if it arrived in a single-trade packet.
  const { spotTicker, spotTickerAvailableAt } = marketData;
  const tickerAvailable =
    spotTicker?.availableAt === undefined ||
    (isMarketTime(spotTicker.availableAt) &&
      spotTicker.receivedAt <= spotTicker.availableAt &&
      spotTicker.availableAt <= spotTickerAvailableAt);
  const trade = readLatestRoundTrade(
    tickerAvailable ? marketData : { spotTrades: marketData.spotTrades },
    issue.decisionAt,
    latestPrice.eventAt,
  );
  if (trade) latestPrice = { ...trade, construction: 'trade-history' };
  return evaluateDownContinuation(
    isDownContinuationCall(live),
    closes,
    latestPrice,
    issue.decisionAt,
  );
};

// All variants use the original pre-open sample. A guard may change which
// fallback supplies the call, but never the inputs or the live model version.
export const createOpeningGuardComparison = (
  round,
  sample,
  structure,
  observedPrices,
  liveModelVersion = INCUMBENT_OPENING_VERSION,
  marketData = sample,
) => {
  const select = prepareOpeningDecision(round, sample, structure, observedPrices, true);
  if (!select) return null;
  const patternOnly = isPatternOpeningVersion(liveModelVersion);
  const compare = (guards) => {
    const { input, trend, preferredTie } = select(readTrend, {
      patternOnly,
      research: true,
      ...guards,
    });
    const { method, ...details } = trend;
    const { anchor, series, observations } = input.prices;
    return {
      ...details,
      rule: method,
      sourceId: series.sourceId,
      construction: series.construction,
      anchor,
      primaryPathId: input.pricePaths.primaryPathId,
      scenario:
        input.pricePaths.paths.find((path) => path.id === input.pricePaths.primaryPathId)?.kind ??
        null,
      observationCount: observations.length,
      ...(preferredTie && { preferredTie }),
    };
  };
  const incumbent = compare({ research: false });
  const support = compare({ observedSupport: true, research: false });
  const observedSupport = {
    ...support,
    ...(patternOnly && support.observedSupport?.closes.length < 2 && { side: null, rule: null }),
    modelVersion: patternOnly ? SUPPORT_OPENING_VERSION : LEGACY_SUPPORT_OPENING_VERSION,
  };
  const usesSupport = isRecordedSupportVersion(liveModelVersion);
  const live = { ...(usesSupport ? observedSupport : incumbent), modelVersion: liveModelVersion };
  if (!live.side) return null;
  const midpointOnly = compare({ midpoint: true });
  const confirmation = confirmDownContinuation(
    live,
    sample.issue,
    observedPrices,
    marketData ?? sample,
  );
  let downContinuation = live;
  if (hasDownContinuationGap(confirmation))
    downContinuation = { side: null, rule: null, sourceId: live.sourceId };
  else if (confirmation.accepted === false)
    downContinuation = compare({ observedSupport: usesSupport, skipDownContinuation: true });
  return freezeEvidence({
    schemaVersion: 'opening-guards-v1',
    roundKey: round.key,
    decisionAt: sample.issue.decisionAt,
    incumbent,
    midpointOnly,
    flatOnly: compare({ flat: true }),
    combined: compare({ midpoint: true, flat: true }),
    observedSupport,
    live,
    liveMidpointOnly: {
      ...(usesSupport ? compare({ observedSupport: true, midpoint: true }) : midpointOnly),
      liveModelVersion,
    },
    downContinuation: {
      ...downContinuation,
      modelVersion: DOWN_CONTINUATION_VERSION,
      liveModelVersion,
      confirmation,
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
    sameRecordedValue(incumbent.pattern, trend.pattern) &&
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
  const trend = technical?.trend;
  if (
    !isPatternOpeningVersion(technical?.modelVersion) ||
    technical?.series?.construction !== 'native-minutes' ||
    technical.anchor?.eventAt !== Math.floor(technical.decisionAt / 60_000) * 60_000 ||
    !(
      technical.anchor.availableAt >= technical.anchor.eventAt &&
      technical.anchor.availableAt <= technical.decisionAt
    ) ||
    !['primary_path_trend', 'chart_trend', 'trained_chart_trend'].includes(trend?.method) ||
    !positive(trend.projectedOpen) ||
    !positive(trend.projectedEndpoint) ||
    trend.projectedOpen === trend.projectedEndpoint ||
    trend.side !== (trend.projectedEndpoint > trend.projectedOpen ? 'UP' : 'DOWN') ||
    !trend.pattern ||
    !technical.chart ||
    !sameRecordedValue(
      trend.pattern,
      getOpeningPattern(trend, technical.pricePaths, technical.chart, technical.decisionAt),
    )
  )
    return null;
  return serializeRoundDecision(round, technical, issuedAt);
};

export const serializeRoundDecision = (round, technical, issuedAt) => {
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
    ...(technical.marketRegime && { regimeVersion: technical.marketRegime.schemaVersion }),
    pathIssueId: technical.pricePaths.id,
    primaryPathId: technical.pricePaths.primaryPathId,
    reference: null,
    expectedSettlement: null,
    probability: null,
    calibrationStatus: 'unvalidated',
  });
};
