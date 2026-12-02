import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { ResearchDataError } from '../researchDataError';

export const requestedRound = (parameters) => {
  const start = parameters.get('startsAt');
  const round = /^\d{13}$/.test(start ?? '') ? getOpeningRound(Number(start)) : null;
  if (!round || round.startsAt !== Number(start) || parameters.getAll('startsAt').length !== 1)
    throw new ResearchDataError('Choose a scheduled 15-minute UTC opening.', 400);
  return round;
};

export const assertEmptyRoundHeartbeat = async (request) => {
  const invalid = () =>
    new ResearchDataError('The round observer accepts an empty heartbeat.', 400);
  if (new URL(request.url).search || Number(request.headers.get('content-length')) > 0)
    throw invalid();
  if (!request.body) return;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value.byteLength) {
        await reader.cancel();
        throw invalid();
      }
    }
  } finally {
    reader.releaseLock();
  }
};
