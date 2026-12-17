import { MARKET_REGIME_DEFAULTS } from '../../../MarketRegime/utils/marketRegime.config';
import { getPressureFeatures } from '../../../ProbabilisticForecast/utils/pressureFeatures.utils';
import { pressureIntervalMs } from '@/features/MarketData/utils/marketPressure.utils';
import { ratio } from './movementQuality.utils';

// Keep the response and trade imbalance on the very same execution bucket.
// An unobserved or flat RMS scale cannot establish unusually weak response.
export const readPressureResponse = ({
  marketPressure,
  features,
  cutoff,
  trend,
  regime,
  support,
  resistance,
}) => {
  const source = Object.hasOwn(features, 'pressure_spot')
    ? features
    : getPressureFeatures(marketPressure, cutoff);
  const {
    pressure_spot: spot,
    pressure_futures: futures,
    pressure_age: age,
    pressure_liquidationAlignment: liquidationAlignment,
    pressure_exhaustion: fade,
  } = source;
  const derivativeMove = marketPressure?.derivatives?.windows?.[60]?.logReturn;
  const derivatives = {
    futures: futures ?? null,
    futuresResponse:
      Number.isFinite(futures) && Number.isFinite(derivativeMove)
        ? ratio(derivativeMove, Math.abs(futures) * features.volatility_realizedVolatility30)
        : null,
    liquidationAligned: liquidationAlignment == null ? null : liquidationAlignment > 0,
  };
  const unavailable = {
    ...derivatives,
    state: 'unavailable',
    spotResponse: null,
    absorptionRisk: null,
    futuresDivergence: null,
  };
  if (
    !Number.isFinite(spot) ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > 30 ||
    !Array.isArray(marketPressure?.windows)
  )
    return unavailable;
  const endAt = cutoff - age * 1000;
  const findWindow = (end) =>
    marketPressure.windows.find(
      (row) =>
        row?.endAt === end &&
        row.startAt === end - pressureIntervalMs &&
        row.availableAt >= end &&
        row.availableAt <= marketPressure.capturedAt &&
        marketPressure.capturedAt <= cutoff &&
        cutoff - marketPressure.capturedAt <= 5000 &&
        Number.isFinite(row.moveBps),
    );
  const current = findWindow(endAt);
  const prior = findWindow(endAt - pressureIntervalMs);
  if (
    !current ||
    marketPressure.windows.filter((row) => row?.endAt === endAt && row.availableAt <= cutoff)
      .length !== 1
  )
    return unavailable;
  const displacement = ratio(current.moveBps, current.baselineRmsBps);
  const priorDisplacement = ratio(prior?.moveBps, prior?.baselineRmsBps);
  const side = Math.sign(spot);
  const response = displacement === null ? null : ratio(displacement, Math.abs(spot));
  const effective = displacement !== null && displacement * side >= 0.5;
  const aggressive = Math.abs(spot) >= MARKET_REGIME_DEFAULTS.spotImbalance;
  const disagreement = Number.isFinite(futures) ? spot * futures < 0 : null;
  const intense = aggressive && displacement !== null;
  const absorption = intense && !effective;
  const aligned = priorDisplacement !== null && priorDisplacement * side > 0;
  const fadingResponse =
    aligned && displacement !== null && displacement * side < priorDisplacement * side && fade < 0;
  const continuing = aligned && effective && fade > 0;
  const pressureExhaustion = aligned && fade > 0 && displacement !== null && !effective;
  const edge = side > 0 ? resistance : support;
  const atLevel = Number.isFinite(edge.distanceInRanges)
    ? Math.abs(edge.distanceInRanges) <= 1
    : null;
  const state = absorption
    ? side > 0
      ? 'potential_buy_absorption'
      : 'potential_sell_absorption'
    : pressureExhaustion
      ? 'pressure_exhaustion'
      : fadingResponse
        ? 'rising_pressure_diminishing_response'
        : continuing
          ? 'persistent_move_fading_flow'
          : intense
            ? side > 0
              ? 'effective_buying'
              : 'effective_selling'
            : disagreement
              ? 'spot_futures_disagreement'
              : displacement === null
                ? 'unscaled'
                : 'mixed';
  return {
    state,
    endAt,
    age,
    spot,
    ...derivatives,
    disagreement,
    displacement,
    response,
    fadingResponse,
    continuing,
    pressureExhaustion,
    participationAgainstTrend: trend.direction ? -spot * trend.direction : null,
    breakoutState: atLevel ? edge.breakout.state : null,
    responseAtBoundary: atLevel ? response : null,
    responseDuringMatureTrend: trend.mature ? response : null,
    atLevel,
    levelState: atLevel ? edge.state : null,
    trendStage: trend.stage,
    regime: regime?.regime ?? null,
    volatility: regime?.volatility ?? null,
    spotResponse: displacement === null ? null : displacement * Math.abs(spot),
    absorptionRisk:
      displacement === null ? null : -spot * Math.max(0, 1 - Math.max(0, side * displacement)),
    futuresDivergence: disagreement === null ? null : spot - futures,
  };
};
