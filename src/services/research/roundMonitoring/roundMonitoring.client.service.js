import { getRoundAssessment } from '@/features/Forecasting/features/RoundForecast/utils/roundAssessment.utils';

const endpoint = '/api/research/round-monitoring';

const requestAssessment = async (url, method, signal, onPressure) => {
  const response = await fetch(url, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Round monitoring is unavailable.');
  const body = await response.json();
  if (!signal?.aborted) onPressure?.(body.regimePressure ?? null);
  const assessment = getRoundAssessment(body.assessment);
  if (assessment === null) return null;
  if (
    assessment?.schemaVersion !== 'round-monitoring-v1' ||
    !Number.isSafeInteger(assessment.observedAt) ||
    !Number.isSafeInteger(assessment.issuedAt) ||
    assessment.issuedAt < assessment.observedAt ||
    typeof assessment.round?.key !== 'string' ||
    typeof assessment.thesis?.status !== 'string'
  )
    throw new Error('Invalid round assessment.');
  return assessment;
};

export const observeCurrentRound = (_startsAt, signal, onPressure) =>
  requestAssessment(endpoint, 'POST', signal, onPressure);
export const readRoundAssessment = (startsAt, signal) =>
  requestAssessment(endpoint + '?startsAt=' + startsAt, 'GET', signal);
