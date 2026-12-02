import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { KALSHI_SERIES } from '@/features/MarketData/utils/kalshi/contract.utils';

export const openingRoundDurationMs = 15 * 60_000;
export const nextRoundLeadMs = 60_000;
// Historical v1 openings used a short post-open capture interval.
export const openingGraceMs = 5000;

export const getOpeningRound = (time) => {
  if (!isMarketTime(time)) return null;
  const startsAt = Math.floor(time / openingRoundDurationMs) * openingRoundDurationMs;
  const expiresAt = startsAt + openingRoundDurationMs;
  if (!isMarketTime(startsAt) || !isMarketTime(expiresAt)) return null;
  return { key: `kalshi/${KALSHI_SERIES}/BTC-USD/${startsAt}/${expiresAt}`, startsAt, expiresAt };
};
