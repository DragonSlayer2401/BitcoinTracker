import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import {
  getKalshiOutcome,
  KALSHI_OUTCOME_DEFINITION,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  compareKalshiSettlementTotal,
  isKalshiYesLockedByKnownTotal,
} from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { chartForecastVersion } from '../../../TechnicalForecast/utils/chartModelFeatures.utils';
import { freezeEvidence } from '../../../TechnicalForecast/utils/chartPatterns.utils';
import { measurePriceExcursion } from '../../../TechnicalForecast/utils/pricePathEvents.utils';
import { selectChartAnchorReceipt } from './chartSettlement.utils';
import { selectSettlementSlots } from './settlementEvidence.utils';
import { projectPricePathAverage } from './pricePathAverage.utils';

const isIndex = (series) =>
  series?.sourceId === 'cf-brti' &&
  series.instrument === 'BRTI' &&
  series.currency === 'USD' &&
  series.construction === 'index-seconds';
const positive = (value) => Number.isFinite(value) && value > 0;
const pathIssueReason = (issue, forecast, remainingMs) => {
  if (forecast?.schemaVersion !== 'technical-price-paths-v1' || forecast.status !== 'available')
    return forecast?.reason ?? 'price_paths_unavailable';
  if (issue.schemaVersion !== chartForecastVersion || forecast.decisionAt !== issue.decisionAt)
    return 'chart_cutoff_mismatch';
  if (
    !['original-recording', 'synthetic-fixture'].includes(issue.provenance) ||
    forecast.provenance !== issue.provenance
  )
    return 'settlement_provenance_mismatch';
  if (
    issue.series?.sourceId === 'coinbase-btc-usd' ||
    forecast.series?.sourceId === 'coinbase-btc-usd'
  )
    return 'spot_index_basis_unverified';
  if (!isIndex(issue.series) || !isIndex(forecast.series)) return 'unsupported_chart_series';
  const { anchor, decisionAt } = issue;
  if (
    !positive(anchor?.price) ||
    !isMarketTime(anchor.eventAt) ||
    !isMarketTime(anchor.availableAt) ||
    anchor.eventAt % 1000 ||
    anchor.eventAt > anchor.availableAt ||
    anchor.availableAt > decisionAt ||
    decisionAt - anchor.eventAt > 5000
  )
    return 'stale_or_invalid_chart_anchor';
  if (!['price', 'eventAt', 'availableAt'].every((key) => anchor[key] === forecast.anchor?.[key]))
    return 'path_anchor_mismatch';
  if (
    typeof forecast.id !== 'string' ||
    !forecast.id ||
    !Number.isSafeInteger(forecast.resolutionMs) ||
    forecast.resolutionMs <= 0 ||
    !Array.isArray(forecast.paths) ||
    !forecast.paths.length ||
    (forecast.primaryPathId !== null &&
      !forecast.paths.some((path) => path?.id === forecast.primaryPathId))
  )
    return 'missing_price_paths';
  const ids = new Set();
  for (const path of forecast.paths) {
    if (
      typeof path?.id !== 'string' ||
      !path.id ||
      ids.has(path.id) ||
      !Array.isArray(path.points) ||
      path.points.length < 2 ||
      path.points[0]?.elapsedMs !== 0 ||
      path.points[0].price !== anchor.price ||
      path.points.some(
        (point, i) =>
          !Number.isSafeInteger(point?.elapsedMs) ||
          !positive(point.price) ||
          (i > 0 && point.elapsedMs <= path.points[i - 1].elapsedMs),
      )
    )
      return 'invalid_price_path';
    if (path.points.at(-1).elapsedMs < remainingMs) return 'path_ends_before_settlement';
    ids.add(path.id);
  }
  return null;
};

const summarizeRecovery = (scenarios, side) => {
  const adverse = scenarios.filter(
    (scenario) => scenario.targetExcursions?.[side]?.episodes.length,
  );
  const recovered = adverse.filter(
    (scenario) => scenario.targetExcursions[side].firstReturnMs !== null,
  );
  const times = recovered.map((scenario) => scenario.targetExcursions[side].firstReturnMs);
  const durations = recovered.map((scenario) => {
    const episode = scenario.targetExcursions[side].episodes.find((entry) => entry.recovered);
    return episode.endMs - episode.startMs;
  });
  return {
    conditioningEvent: side === 'up' ? 'path_strictly_below_target' : 'path_strictly_above_target',
    adversePathIds: adverse.map((scenario) => scenario.pathId),
    firstReturnRangeMs: times.length
      ? { earliest: Math.min(...times), latest: Math.max(...times) }
      : null,
    recoveryDurationRangeMs: durations.length
      ? { shortest: Math.min(...durations), longest: Math.max(...durations) }
      : null,
    noReturnBeforeClosePathIds: adverse
      .filter((scenario) => scenario.targetExcursions[side].firstReturnMs === null)
      .map((scenario) => scenario.pathId),
    adverseAtClosePathIds: adverse
      .filter((scenario) => scenario.targetExcursions[side].endsBeyond)
      .map((scenario) => scenario.pathId),
    unresolvedPathIds: scenarios
      .filter((scenario) => !scenario.targetExcursions?.[side])
      .map((scenario) => scenario.pathId),
    probability: null,
  };
};

/** Project each independent trajectory onto the received contract. Scenario counts
 * describe modeled alternatives and carry no probability mass. This diagnostic
 * has its own schema and is separate from the probability-based trading adapter. */
export const projectPricePathSettlement = (
  sample,
  market,
  marketAvailableAt,
  hasContractError,
  forecast,
) => {
  if (!sample) return null;
  const { issue, observations } = sample;
  const decisionAt = issue?.decisionAt;
  const base = {
    schemaVersion: 'price-path-settlement-v1',
    outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
    decisionAt: decisionAt ?? null,
    status: 'unavailable',
    reason: null,
    contractTicker: null,
    target: null,
    remainingMs: null,
    pathIssueId: null,
    primaryPathId: null,
    observedSlots: [],
    futureTimes: [],
    missingElapsedTimes: [],
    scenarios: [],
    conditionalRecovery: null,
    probabilityYes: null,
    probabilityNo: null,
    localResult: null,
    localComparison: null,
    officialResult: null,
  };
  const unavailable = (reason) => freezeEvidence({ ...base, reason });
  if (!isMarketTime(decisionAt)) return unavailable('invalid_settlement_cutoff');
  if (
    !market ||
    hasContractError ||
    !isMarketTime(marketAvailableAt) ||
    marketAvailableAt > decisionAt ||
    !isMarketTime(market.receivedAt) ||
    market.receivedAt > marketAvailableAt ||
    (market.specification?.receivedAt != null &&
      (!isMarketTime(market.specification.receivedAt) ||
        market.specification.receivedAt > market.receivedAt))
  )
    return unavailable('market_specification_not_available_at_cutoff');
  const final = getKalshiOutcome(market, decisionAt);
  if (final)
    return freezeEvidence({
      ...base,
      status: 'resolved',
      contractTicker: market.ticker,
      target: market.target,
      remainingMs: 0,
      officialResult: {
        result: final.result.toUpperCase(),
        settlementPrice: final.observedPrice,
        confirmedThrough: final.confirmedThrough,
      },
    });
  const slots = selectSettlementSlots({
    contract: market,
    asOf: decisionAt,
    observations,
    provenance: issue.provenance ?? 'original-recording',
    requireProvenance: true,
  });
  if (slots.status !== 'available' && !slots.conflictingTimes.length)
    return unavailable(slots.reason);
  const remainingMs = Math.max(0, market.expiresAt - decisionAt);
  Object.assign(base, {
    contractTicker: market.ticker,
    target: market.target,
    remainingMs,
    observedSlots: slots.knownSlots,
    futureTimes: slots.futureTimes,
    missingElapsedTimes: slots.missingTimes,
  });
  if (slots.status !== 'available') return unavailable(slots.reason);
  if (slots.missingTimes.length) return unavailable('incomplete_elapsed_window');
  const knownTotal = slots.knownSlots.reduce(
    (sum, slot) => sum + parseDecimalUnits(slot.value, 18),
    0n,
  );
  const { target, rounding } = market.specification;
  if (!slots.futureTimes.length) {
    const comparison = compareKalshiSettlementTotal(knownTotal, target.value, rounding.halfway);
    if (comparison.reason) return unavailable(comparison.reason);
    return freezeEvidence({
      ...base,
      status: 'observed',
      roundedAverage: comparison.roundedAverage,
      localComparison: 'complete-window',
      localResult: comparison.localResult,
    });
  }
  if (isKalshiYesLockedByKnownTotal(knownTotal, target.value)) {
    base.localResult = 'YES';
    base.localComparison = 'positive-remaining-price-bound';
  }
  const reason = pathIssueReason(issue, forecast, remainingMs);
  if (reason) return unavailable(reason);
  const receipt = selectChartAnchorReceipt(issue, decisionAt, observations, slots.knownSlots);
  if (receipt.reason) return unavailable(receipt.reason);
  const times = slots.futureTimes.map((time) => time - decisionAt);
  const scenarios = forecast.paths.map((path) => {
    const average = projectPricePathAverage(
      path,
      receipt.value,
      knownTotal,
      times,
      target.value,
      rounding.halfway,
    );
    const { targetPrecisionLimited, ...result } = average;
    const targetExcursions =
      !('projectedAverage' in average) || targetPrecisionLimited
        ? null
        : {
            up: measurePriceExcursion(path, market.target, 'below', remainingMs),
            down: measurePriceExcursion(path, market.target, 'above', remainingMs),
          };
    return {
      pathId: path.id,
      kind: path.kind,
      ...result,
      projectedAverageDisplacement:
        'projectedAverage' in average ? average.projectedAverage - issue.anchor.price : null,
      targetExcursions,
      targetExcursionReason: targetPrecisionLimited
        ? 'strike_within_numeric_anchor_precision'
        : null,
    };
  });
  const unresolved = scenarios.filter((scenario) => scenario.reason);
  return freezeEvidence({
    ...base,
    status:
      unresolved.length === scenarios.length
        ? 'unavailable'
        : unresolved.length
          ? 'partial'
          : 'available',
    reason: unresolved.length
      ? unresolved.every((row) => row.reason === unresolved[0].reason)
        ? unresolved[0].reason
        : 'unresolved_scenario_comparison'
      : null,
    pathIssueId: forecast.id,
    primaryPathId: forecast.primaryPathId,
    resolutionMs: forecast.resolutionMs,
    method: 'closing_seconds_on_piecewise_linear_scenarios',
    calibrationStatus: 'unvalidated',
    remainingBelowResolution: remainingMs < forecast.resolutionMs,
    scenarios,
    conditionalRecovery: {
      up: summarizeRecovery(scenarios, 'up'),
      down: summarizeRecovery(scenarios, 'down'),
    },
  });
};
