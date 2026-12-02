import { ResearchDataError } from '../researchDataError';

const isTime = (value) => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
const isTicker = (value) => typeof value === 'string' && /^[A-Z0-9][A-Z0-9.-]{0,119}$/.test(value);
const isStream = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/i.test(value);
export const getMonitorFilters = (parameters) => {
  const ticker = parameters.get('ticker');
  const streamId = parameters.get('streamId');
  const asOfValue = parameters.get('asOf');
  const asOf = asOfValue == null ? null : Number(asOfValue);
  const limit = Number(parameters.get('limit') ?? 10);
  const cursor = parameters.get('before');
  const parts = cursor == null ? null : /^(\d{1,16})\.(\d{1,16})$/.exec(cursor);
  const before = parts && { asOf: Number(parts[1]), id: Number(parts[2]) };
  if (
    (ticker != null && !isTicker(ticker)) ||
    (streamId != null && !isStream(streamId)) ||
    (asOfValue != null && !isTime(asOf)) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 20 ||
    (cursor != null &&
      (!before || !isTime(before.asOf) || !Number.isSafeInteger(before.id) || before.id < 1))
  )
    throw new ResearchDataError('Invalid forecast comparison history filter.');
  return { ticker, streamId, asOf, limit, before };
};
