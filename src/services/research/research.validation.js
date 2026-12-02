import { ResearchDataError } from './researchDataError';

export { ResearchDataError };

export const MAXIMUM_RESEARCH_BATCH = 100;
export const MAXIMUM_RESEARCH_BODY_BYTES = 4 * 1024 * 1024;
export const MAXIMUM_RESEARCH_INPUT_BYTES = 2 * 1024 * 1024;
const maximumRowBytes = 128 * 1024;
export function isResearchIdentifier(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    !/[\u0000-\u001f]/.test(value)
  );
}

export function isResearchTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000_000;
}

function getCanonicalValue(value, depth = 0) {
  if (depth > 24) throw new ResearchDataError('Research data is nested too deeply.');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((item) => getCanonicalValue(item, depth + 1));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, getCanonicalValue(value[key], depth + 1)]),
    );
  }
  throw new ResearchDataError('Research data must contain only finite JSON values.');
}

export function getCanonicalResearchJson(value, maximumBytes = maximumRowBytes) {
  const json = JSON.stringify(getCanonicalValue(value));
  if (Buffer.byteLength(json, 'utf8') > maximumBytes) {
    throw new ResearchDataError('Research data exceeds the supported record size.', 413);
  }
  return json;
}

export function validateResearchBatch(rows) {
  if (!Array.isArray(rows) || rows.length > MAXIMUM_RESEARCH_BATCH) {
    throw new ResearchDataError(
      `Send no more than ${MAXIMUM_RESEARCH_BATCH} research records at once.`,
    );
  }
}

/** @param {{after?:number|string, limit?:number|string}} [parameters] */
export function getResearchPage({ after = 0, limit = 500 } = {}) {
  const cursor = typeof after === 'string' && /^\d+$/.test(after) ? Number(after) : after;
  const count = typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : limit;
  if (
    typeof cursor !== 'number' ||
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    typeof count !== 'number' ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 2000
  ) {
    throw new ResearchDataError('Use a nonnegative cursor and a page size from 1 to 2000.');
  }
  return { after: cursor, limit: count };
}
