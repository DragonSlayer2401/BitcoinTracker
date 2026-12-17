import { readSettlementWindow } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementWindow.utils';
import { readRecoveryContext } from '@/features/Forecasting/features/ContextualForecast/utils/technical/contextRecovery.utils';
import {
  readLatestRoundTrade,
  readRoundTradePrices,
} from '@/features/Forecasting/features/RoundForecast/utils/roundTradeTrend.utils';
import { matchesOpeningReference } from '@/features/Forecasting/features/RoundForecast/utils/roundRecovery.utils';
import { readExecutableQuote } from '@/features/ForecastResearch/features/RecoveryResearch/utils/executionSimulation.utils';
import { getRecoveryCheckpoint } from '@/features/ForecastResearch/features/RecoveryResearch/utils/recoveryModel.utils';
import { readCoinbaseReferenceSamples } from '@/services/coinbase/roundPressure.service';
import { readSettlementSamples } from './settlementFeed.service';

const minute = 60_000;
const finite = Number.isFinite;
const imbalance = (buy, sell) =>
  finite(buy) && finite(sell) && buy + sell > 0 ? (buy - sell) / (buy + sell) : null;

const readWindow = (contract, observedAt, opening) => {
  const end = opening ? contract.startsAt : contract.expiresAt;
  const samples = readSettlementSamples(end - minute, end, observedAt);
  const trades = readCoinbaseReferenceSamples(end - minute, end, observedAt);
  return {
    samples,
    trades,
    window: readSettlementWindow({ contract, asOf: observedAt, samples, trades, opening }),
  };
};

const readVolatility = (candles, at) => {
  // Parkinson's log range estimator for the last five completed minutes.
  const end = Math.floor(at / minute) * minute;
  let squares = 0;
  for (let i = 1; i <= 5; i++) {
    const bar = candles?.get(end - i * minute);
    if (
      !bar ||
      bar.isComplete === false ||
      bar.isPartial ||
      bar.isForming ||
      (bar.state !== undefined && bar.state !== 'complete')
    )
      return null;
    squares += Math.log(bar.high / bar.low) ** 2;
  }
  return squares > 0 ? Math.sqrt(squares / (5 * 4 * Math.log(2))) : null;
};

export const buildRecoveryObservation = (input, shadow) => {
  const {
    round,
    observedAt,
    opening,
    market,
    marketAvailableAt,
    marketPressure,
    marketRegime,
    thesis,
  } = input;
  const { startsAt, expiresAt } = round;
  const agreed =
    market?.startsAt === startsAt &&
    market.expiresAt === expiresAt &&
    ['open', 'active'].includes(market.status) &&
    Number.isSafeInteger(marketAvailableAt) &&
    market.receivedAt <= marketAvailableAt &&
    marketAvailableAt <= observedAt &&
    (!opening?.decision?.reference ||
      matchesOpeningReference(opening, market, marketAvailableAt, observedAt));
  const closing = agreed ? readWindow(market, observedAt, false) : null;
  const settlement = closing?.window ?? { status: 'unverified', source: null };
  const valid = settlement.source === 'cf-brti';
  const previous =
    valid && observedAt - startsAt < minute ? readWindow(market, observedAt, true) : null;
  const target = valid ? market.target : null;
  const quote = valid ? readExecutableQuote(market, observedAt, marketAvailableAt) : null;
  const spot =
    readLatestRoundTrade(input, observedAt, Math.max(startsAt, observedAt - 20000)) ?? null;
  const recent = readRoundTradePrices(input.spotTrades, observedAt, observedAt - minute);
  const prior = recent.find((trade) => trade.eventAt < spot?.eventAt);
  const seconds = (expiresAt - observedAt) / 1000;
  const sigma = readVolatility(input.spotHistory?.candles, observedAt);
  const remainingVolatility =
    sigma && spot ? spot.price * sigma * Math.sqrt((expiresAt - spot.eventAt) / minute) : null;
  const distanceFromTarget = target && spot ? spot.price - target : null;
  const normalize = (value) =>
    remainingVolatility && finite(value) ? value / remainingVolatility : null;
  const difference = (price) => (spot && finite(price) ? spot.price - price : null);
  const direction = opening?.decision?.side ?? shadow?.direction ?? null;
  const evidence = shadow?.evidence;
  const invalidation = evidence?.invalidation;
  const invalidated =
    thesis?.evidence?.invalidation?.breached ??
    (spot &&
    direction &&
    finite(invalidation) &&
    finite(shadow?.anchor?.price) &&
    (direction === 'UP' ? invalidation <= shadow.anchor.price : invalidation >= shadow.anchor.price)
      ? direction === 'UP'
        ? spot.price < invalidation
        : spot.price > invalidation
      : null);
  const pressure = marketPressure?.capturedAt <= observedAt ? marketPressure : null;
  const latestFlow = pressure?.windows?.findLast(
    (row) =>
      row.availableAt <= observedAt &&
      row.endAt <= row.availableAt &&
      observedAt - row.endAt <= 20_000,
  );
  const depth = pressure?.depth;
  const boundaries = thesis?.evidence?.boundaries ?? [];
  const regime =
    marketRegime?.availableAt <= observedAt &&
    marketRegime.endAt <= marketRegime.availableAt &&
    observedAt - marketRegime.endAt < 2 * minute
      ? marketRegime
      : null;
  const features = {
    seconds,
    normalizedDistance: normalize(distanceFromTarget),
    volatility: sigma,
    regime: regime?.regime ?? null,
    stress: regime?.volatility ?? null,
    momentum: prior ? normalize(spot.price - prior.price) : null,
    approachPerSecond:
      prior && target
        ? ((Math.abs(prior.price - target) - Math.abs(distanceFromTarget)) * 1000) /
          (spot.eventAt - prior.eventAt)
        : null,
    invalidated,
    support: normalize(
      difference(evidence?.support ?? boundaries.find((item) => item.role === 'support')?.upper),
    ),
    resistance: normalize(
      difference(
        evidence?.resistance ?? boundaries.find((item) => item.role === 'resistance')?.lower,
      ),
    ),
    spread: quote?.spread ?? null,
    depth: imbalance(quote?.yesBidSize, quote?.yesAskSize),
    flow: imbalance(latestFlow?.buyBtc, latestFlow?.sellBtc),
    spotDepth:
      depth?.receivedAt <= observedAt && observedAt - depth.receivedAt <= 5000
        ? imbalance(depth.bidBtc, depth.askBtc)
        : null,
    samplesLeft: settlement.remainingCount ?? null,
    observedMargin:
      settlement.status === 'partial' ? normalize(settlement.observedAverage - target) : null,
    requiredMove: normalize(difference(settlement.requiredRemainingAverage)),
  };
  const current = {
    startsAt,
    expiresAt,
    observedAt,
    direction,
    original: opening?.decision?.side ?? null,
    shadowDirection: shadow?.direction ?? null,
    openingProbabilityUp: shadow?.probabilityUp ?? null,
    target,
    ticker: valid ? market.ticker : null,
    quote,
    spot,
    distanceFromTarget,
    remainingVolatility,
    features,
    checkpoint: getRecoveryCheckpoint(seconds),
    settlement,
    ...(previous && {
      openingWindow: previous.window,
      openingSamples: { brti: previous.samples, coinbase: previous.trades },
    }),
    ...(valid &&
      seconds <= 60 && { closingSamples: { brti: closing.samples, coinbase: closing.trades } }),
  };
  if (input.includeContext) Object.assign(current, readRecoveryContext(input, current));
  return current;
};
