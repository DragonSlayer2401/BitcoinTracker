const endpoint = '/api/research/opening-round';

const requestOpeningRound = async (url, method, signal) => {
  const response = await fetch(url, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('The opening prediction is unavailable.');
  return response.json();
};

// The server derives the active round, market evidence and issuance time.
export const observeCurrentOpeningRound = (_startsAt, signal) =>
  requestOpeningRound(endpoint, 'POST', signal);

export const readOpeningRound = (startsAt, signal) =>
  requestOpeningRound(endpoint + '?startsAt=' + startsAt, 'GET', signal);
