const endpoint = '/api/research/round-monitoring';

const requestAssessment = async (url, method, signal) => {
  const response = await fetch(url, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Round monitoring is unavailable.');
  const { assessment } = await response.json();
  if (assessment === null) return null;
  if (
    assessment?.schemaVersion !== 'round-monitoring-v1' ||
    !Number.isSafeInteger(assessment.observedAt) ||
    !Number.isSafeInteger(assessment.issuedAt) ||
    assessment.issuedAt < assessment.observedAt ||
    !Array.isArray(assessment.positions) ||
    assessment.positions.some(
      (position) =>
        !position?.id ||
        !['simulated', 'hypothetical'].includes(position.basis) ||
        typeof position.action !== 'string',
    )
  )
    throw new Error('Invalid round assessment.');
  return assessment;
};

export const observeCurrentRound = (_startsAt, signal) =>
  requestAssessment(endpoint, 'POST', signal);
export const readRoundAssessment = (startsAt, signal) =>
  requestAssessment(endpoint + '?startsAt=' + startsAt, 'GET', signal);
