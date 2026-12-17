import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

export const reviewWindow = (at) => {
  const round = getOpeningRound(at);
  return at >= round.startsAt + 60000 && at < round.expiresAt - 120000;
};

export const nextReview = (at, lastAttemptAt = null) => {
  const round = getOpeningRound(at);
  if (at < round.startsAt + 60000) return round.startsAt + 60000;
  if (lastAttemptAt < round.startsAt && reviewWindow(at)) return at;
  return round.expiresAt + 60000;
};

export const nextRetry = (at) => {
  const retry = at + 60000;
  return reviewWindow(retry) ? retry : getOpeningRound(at).expiresAt + 60000;
};
