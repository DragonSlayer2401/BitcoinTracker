import {
  isCoinbaseMinuteSeries,
  matchesMarketIdentity,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import jStat from 'jstat';
import {
  getKalshiOutcome,
  isKalshiContract,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { selectIssueHorizon } from './chartCloseHorizon.utils';

// Interpolate the issued spot forecast to the contract close. The spread is an
// assumption about Coinbase prices and has no calibration to exchange outcomes.
const projectSpotRange = (forecast, anchor, target, fraction) => {
  const { lower, upper } = forecast.range;
  const z90 = 1.2815515655446004;
  const sigma = Math.log(upper / lower) / (2 * (forecast.mode === 'trained' ? z90 : 1));
  if (!(sigma > 0 && Number.isFinite(sigma))) return {};
  const center = Math.log(forecast.expectedPrice) - sigma ** 2 / 2;
  const atClose = (z) => anchor + fraction * (Math.exp(center + z * sigma) - anchor);
  const threshold = anchor + (target - anchor) / fraction;
  const probabilityYes =
    threshold <= 0 ? 1 : jStat.normal.cdf((center - Math.log(threshold)) / sigma, 0, 1);
  const lowerAtClose = atClose(-z90);
  const upperAtClose = atClose(z90);
  if (!(
    lowerAtClose > 0 &&
    upperAtClose > lowerAtClose &&
    Number.isFinite(upperAtClose) &&
    Number.isFinite(probabilityYes)
  ))
    return {};
  return {
    probabilityYes,
    probabilityNo: 1 - probabilityYes,
    spotInterval: { lower: lowerAtClose, upper: upperAtClose },
  };
};

export const projectCoinbaseClose = (issue, market) => {
  const cutoff = issue.decisionAt;
  const result = {
    version: 'coinbase-close-estimate-v1',
    sourceId: 'coinbase-btc-usd',
    cutoff,
    contractTicker: null,
    target: null,
    officialResult: null,
    probabilityYes: null,
    probabilityNo: null,
    status: 'unavailable',
    quality: 'unavailable',
  };
  if (!isKalshiContract(market)) return { ...result, reason: 'missing_contract' };
  result.contractTicker = market.ticker;
  result.target = market.target;
  const outcome = getKalshiOutcome(market, cutoff);
  if (outcome)
    return {
      ...result,
      status: 'resolved',
      quality: 'official-finalized',
      officialResult: {
        result: outcome.result.toUpperCase(),
        settlementPrice: outcome.observedPrice,
        settledAt: outcome.settledAt,
        confirmedThrough: outcome.confirmedThrough,
      },
    };
  if (cutoff >= market.expiresAt) return { ...result, reason: 'awaiting_exchange_result' };
  if (cutoff < market.startsAt) return { ...result, reason: 'round_not_open' };
  if (issue.series?.sourceId !== 'coinbase-btc-usd')
    return { ...result, reason: 'missing_coinbase_prices' };
  const { reason, forecast } = selectIssueHorizon(issue, cutoff, market.expiresAt);
  if (reason) return { ...result, reason };
  const fraction = (market.expiresAt - cutoff) / (forecast.horizonSeconds * 1000);
  const expectedSpotClose = issue.anchor.price + fraction * forecast.expectedDisplacement;
  return {
    ...result,
    status: 'available',
    quality: 'coinbase-close-projection',
    reason: null,
    calibrationStatus: 'uncalibrated',
    chartMode: forecast.mode,
    horizonSeconds: forecast.horizonSeconds,
    expectedSpotClose,
    spotSide: expectedSpotClose >= market.target ? 'UP' : 'DOWN',
    ...projectSpotRange(forecast, issue.anchor.price, market.target, fraction),
  };
};

export const projectCoinbasePaths = (issue, market, paths) => {
  const available = isKalshiContract(market);
  const result = {
    schemaVersion: 'coinbase-close-paths-v1',
    sourceId: 'coinbase-btc-usd',
    decisionAt: issue.decisionAt,
    contractTicker: available ? market.ticker : null,
    target: available ? market.target : null,
    remainingMs: available ? market.expiresAt - issue.decisionAt : null,
    pathIssueId: paths.id,
    primaryPathId: paths.primaryPathId,
    status: 'unavailable',
    scenarios: [],
  };
  const remaining = paths.remaining;
  if (
    !available ||
    !isCoinbaseMinuteSeries(issue.series) ||
    !isCoinbaseMinuteSeries(paths.series) ||
    !matchesMarketIdentity(paths.anchor, 'coinbase-btc-usd') ||
    remaining?.elapsedMs !== result.remainingMs ||
    !remaining?.scenarios?.length
  )
    return {
      ...result,
      reason: remaining?.reason ?? paths.reason ?? 'missing_coinbase_path_to_close',
    };
  return {
    ...result,
    status: 'available',
    reason: null,
    scenarios: remaining.scenarios.map(({ id, price }) => ({
      pathId: id,
      expectedSpotClose: price,
      spotSide: price >= market.target ? 'UP' : 'DOWN',
    })),
  };
};
