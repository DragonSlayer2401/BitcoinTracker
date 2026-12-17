import { getOpeningRound } from '../../RoundForecast/utils/roundSchedule.utils';

const edges = [-60, -30, -15, -5, 0, 5, 15, 30, 45];
export const checkpointAt = (startsAt, at) => {
  if (!Number.isSafeInteger(at) || getOpeningRound(startsAt)?.startsAt !== startsAt) return null;
  const offset = (at - startsAt) / 1000;
  const index = edges.findIndex((edge, i) => offset >= edge && offset < edges[i + 1]);
  if (index < 0) return null;
  const seconds = edges[index];
  return seconds === 0 ? 'T' : 'T' + (seconds > 0 ? '+' : '') + seconds;
};

export const validContextTiming = ({
  startsAt,
  expiresAt,
  decisionAt,
  issuedAt,
  checkpoint,
  target,
  targetAvailableAt,
}) =>
  Number.isSafeInteger(issuedAt) &&
  Number.isSafeInteger(decisionAt) &&
  decisionAt <= issuedAt &&
  expiresAt === startsAt + 900000 &&
  issuedAt < expiresAt &&
  getOpeningRound(startsAt)?.startsAt === startsAt &&
  (checkpoint === 'target'
    ? target > 0 &&
      Number.isSafeInteger(targetAvailableAt) &&
      targetAvailableAt >= startsAt &&
      targetAvailableAt <= decisionAt
    : !!checkpoint &&
      checkpointAt(startsAt, decisionAt) === checkpoint &&
      checkpointAt(startsAt, issuedAt) === checkpoint);
