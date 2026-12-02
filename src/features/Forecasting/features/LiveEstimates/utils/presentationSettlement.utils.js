// @ts-check
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { isKalshiContract, KALSHI_SERIES } from '@/features/MarketData/utils/kalshi/contract.utils';
import { isKalshiTicker } from '@/services/kalshi/kalshi.validation';
import { parseDecimalUnits, roundDecimalUnits } from '@/utils/fixedPoint.utils';
import { forecastSettlement } from './kalshi/forecastSettlement.utils';

const hasObservedSchedule = (contract, availableAt, asOf) =>
  contract?.seriesTicker === KALSHI_SERIES &&
  isKalshiTicker(contract.ticker) &&
  isKalshiTicker(contract.eventTicker, { event: true }) &&
  contract.ticker.startsWith(contract.eventTicker + '-') &&
  isMarketTime(contract.startsAt) &&
  contract.startsAt % 900_000 === 0 &&
  isMarketTime(contract.expiresAt) &&
  contract.expiresAt - contract.startsAt === 900_000 &&
  isMarketTime(contract.receivedAt) &&
  isMarketTime(availableAt) &&
  contract.receivedAt <= availableAt &&
  availableAt <= asOf;

const getPosition = (market, schedule, contract, reason) => {
  const { decisionAt } = market;
  const row = market.anchor;
  const reference = row
    ? {
        sourceId: row.sourceId,
        price: Number(row.price),
        eventAt: row.eventAt,
        receivedAt: row.receivedAt,
        availableAt: row.availableAt,
      }
    : null;
  const cushion = reference && contract ? reference.price - contract.target : null;
  const position = {
    reference,
    target: contract?.target ?? null,
    cushion,
    remainingMs: schedule ? Math.max(0, schedule.expiresAt - decisionAt) : null,
    side: null,
    reason,
  };
  if (reason) return position;
  if (decisionAt < contract.startsAt || decisionAt >= contract.expiresAt)
    return { ...position, reason: 'outside_contract_window' };
  if (!reference) return { ...position, reason: market.sources['cf-brti'].reason };
  if (row.sourceId !== 'cf-brti') return { ...position, reason: 'spot_proxy_only' };
  const units = parseDecimalUnits(String(reference.price), 18);
  // The source supplied a binary number. At an apparent exact half cent the
  // original decimal (and hence which side it rounds to) cannot be recovered.
  if (units === null || units % 10n ** 16n === 5n * 10n ** 15n)
    return { ...position, reason: 'reference_precision_unverified' };
  const cents = roundDecimalUnits(String(reference.price), 2, 'half-up');
  const targetCents = parseDecimalUnits(String(contract.target), 2);
  if (targetCents === null || cents === null)
    return { ...position, reason: 'reference_precision_unverified' };
  return { ...position, side: cents >= targetCents ? 'UP' : 'DOWN' };
};

const asSide = (p) => (Number.isFinite(p) && p !== 0.5 ? (p > 0.5 ? 'UP' : 'DOWN') : null);
const disagree = (first, second) => (first && second ? first !== second : null);
const probability = (p) => Number.isFinite(p) && p >= 0 && p <= 1;
const positive = (n) => Number.isFinite(n) && n > 0;
const observedSlots = (count) =>
  Number.isInteger(count) && count >= 0 && count <= 60 ? count : null;

const readIncumbent = (forecast, incumbentAt, contract, asOf) => {
  const capture = forecast?.researchExperiment;
  const at = capture?.capturedAt ?? incumbentAt;
  const base = {
    available: false,
    asOf: null,
    modelVersion: null,
    modelId: null,
    modelUsed: null,
    side: null,
    probabilityYes: null,
    probabilityNo: null,
    expectedSettlement: null,
    settlementInterval: null,
    referenceSource: null,
    observedSampleCount: null,
    pressureAdjustments: [],
    reason: null,
  };
  if (!isMarketTime(at) || at > asOf || (incumbentAt != null && incumbentAt !== at))
    return { ...base, reason: 'incumbent_cutoff_unverified' };
  if (
    !contract ||
    (forecast?.kalshi?.marketTicker ?? capture?.marketTicker) !== contract.ticker ||
    forecast.target !== contract.target ||
    forecast.expiresAt !== contract.expiresAt ||
    forecast.outcomeDefinition !== contract.outcomeDefinition
  )
    return { ...base, reason: 'incumbent_contract_unmatched' };
  const known = { ...base, asOf: at, modelVersion: forecast.modelVersion ?? null };
  if (forecast.available !== true)
    return { ...known, reason: forecast.reason ?? 'incumbent_unavailable' };
  const p = forecast.aboveProbability;
  const no = forecast.belowProbability;
  if (!forecast.modelVersion || !probability(p) || !probability(no) || Math.abs(p + no - 1) > 1e-6)
    return { ...known, reason: 'invalid_incumbent_estimate' };
  const kalshi = forecast.kalshi;
  const applied = forecast.learning?.applied === true && Boolean(forecast.learning.modelId);
  const { settlementLowerBound: lower, settlementUpperBound: upper } = kalshi ?? {};
  // The incumbent calculated these paired sensitivities while holding its other
  // assumptions fixed. They apply to the baseline distribution, not a learned overlay.
  const pressureAdjustments = applied
    ? []
    : [
        ['coinbase-btc-usd', forecast.pressure],
        ['bybit-btcusdt', forecast.derivatives],
      ].flatMap(([sourceId, component]) =>
        component?.applied === true &&
        Number.isFinite(component.adjustmentPercentagePoints) &&
        Math.abs(component.adjustmentPercentagePoints) <= 100
          ? [{ sourceId, percentagePoints: component.adjustmentPercentagePoints }]
          : [],
      );
  return {
    ...known,
    available: true,
    modelId: applied ? forecast.learning.modelId : null,
    modelUsed: applied
      ? true
      : capture?.production?.modelId === null || forecast.learning?.applied === false
        ? false
        : null,
    side: asSide(p),
    probabilityYes: p,
    probabilityNo: no,
    referenceSource: kalshi?.referenceSource ?? null,
    observedSampleCount: observedSlots(kalshi?.observedSampleCount),
    pressureAdjustments,
    expectedSettlement:
      !applied && positive(kalshi?.expectedSettlementAverage)
        ? kalshi.expectedSettlementAverage
        : null,
    settlementInterval:
      !applied && positive(lower) && positive(upper) && lower <= upper
        ? { lower, upper, nominalCoverage: 0.8 }
        : null,
  };
};

export const describePresentationSettlement = (market, horizons, request) => {
  const { asOf, hasContractError, incumbentAt, marketAvailableAt } = request;
  const schedule = hasObservedSchedule(request.contract, marketAvailableAt, asOf)
    ? request.contract
    : null;
  const contract = isKalshiContract(schedule) ? schedule : null;
  const reason = hasContractError
    ? 'contract_refresh_failed'
    : !schedule
      ? 'contract_evidence_unavailable'
      : schedule.target == null
        ? 'awaiting_official_target'
        : !contract
          ? 'unverified_contract_rules'
          : null;
  const position = getPosition(market, schedule, contract, reason);
  const incumbent = readIncumbent(request.incumbent, incumbentAt, contract, asOf);
  // The live endpoint carries neither original source decimals and amendments
  // nor an archived directional issue bound to a joint-path artifact. Only the
  // Phase 6 engine may classify official resolution or calculate local settlement.
  const shadow = forecastSettlement({ cutoff: asOf, contract: hasContractError ? null : contract });
  const shadowSide = asSide(shadow.probabilityYes);
  const matchedIncumbent = incumbent.asOf === asOf ? incumbent.side : null;
  return {
    ticker: schedule?.ticker ?? null,
    position,
    settlement: {
      incumbent,
      shadow,
      fallbackReason: shadow.status === 'unavailable' ? shadow.reason : null,
      referenceEvidenceReason: 'source_decimals_and_amendments_unavailable',
      jointPathReason: 'no_joint_path_model',
      servedSource: incumbent.available ? 'incumbent' : null,
      disagreesWithPosition: disagree(matchedIncumbent, position.side),
      shadowDisagreesWithPosition: disagree(shadowSide, position.side),
      sidesDisagree: disagree(matchedIncumbent, shadowSide),
      directionDisagreements: Object.fromEntries(
        horizons.map((horizon) => {
          const side =
            horizon.direction === 'up' ? 'UP' : horizon.direction === 'down' ? 'DOWN' : null;
          return [
            horizon.horizonSeconds,
            { incumbent: disagree(side, matchedIncumbent), shadow: disagree(side, shadowSide) },
          ];
        }),
      ),
    },
  };
};
