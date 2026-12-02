import 'server-only';
import { directionalHorizons } from '@/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils';
import { ResearchDataError } from '../researchDataError';

const isObject = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
const isTime = (value) => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
const isTicker = (value) => typeof value === 'string' && /^[A-Z0-9][A-Z0-9.-]{0,119}$/.test(value);
const isStream = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/i.test(value);
const shortString = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512;
const optionalString = (value) => value == null || shortString(value);
const isList = (items, maximum, predicate) =>
  Array.isArray(items) && items.length <= maximum && items.every(predicate);
const unique = (items, key) => new Set(items.map((item) => item[key])).size === items.length;
const invalid = (message) => {
  throw new ResearchDataError(message);
};

// Bound both stored bytes and the work needed to interpret untrusted JSON. A GET page
// contains at most twenty of these snapshots. Only presentation records enter this store.
const isBoundedJson = (value, depth = 0) => {
  if (depth > 14) return false;
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 2048;
  const children = Array.isArray(value) ? value : Object.values(value);
  return children.length <= 128 && children.every((child) => isBoundedJson(child, depth + 1));
};

// Every field that can contain structured data is declared here. Other evidence
// fields must be JSON scalars, so an unexpected nested object cannot reach a renderer.
const scalar = (value) => ['string', 'boolean', 'number'].includes(typeof value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const shape =
  (fields = {}) =>
  (value) =>
    isObject(value) &&
    Object.entries(value).every(
      ([key, item]) =>
        item == null || (Object.hasOwn(fields, key) ? fields[key](item) : scalar(item)),
    );
const dictionary = (check) => (value) => isObject(value) && Object.values(value).every(check);
const listOf =
  (check, maximum = 64) =>
  (value) =>
    isList(value, maximum, check);
const textList = listOf(shortString);
const flat = shape();
const flatNumbers = dictionary((n) => n === null || Number.isFinite(n));
const counters = dictionary(count);
const flags = dictionary((flag) => flag === null || typeof flag === 'boolean');
const slotCount = (value) => count(value) && value <= 60;
const validHypothesis = shape({
  id: shortString,
  status: shortString,
  supporters: textList,
  contradictions: textList,
  alignment: dictionary(optionalString),
});
const boundary = shape({ breach: flat });
const frameShape = shape({
  consecutiveBars: count,
  regime: shape({ direction: shortString, descriptors: textList }),
  parent: shape({
    alignment: shortString,
    lower: flat,
    higher: flat,
    higherRetracementBoundary: boundary,
  }),
  pivots: listOf(shape({ kind: shortString, type: shortString })),
  zones: listOf(flat),
  patterns: listOf(shape({ objectives: flatNumbers })),
  cues: listOf(flat),
  hypotheses: listOf(validHypothesis),
  invalidations: listOf(shape({ rule: boundary })),
  pressure: shape({ spotHealth: flat, futuresHealth: flat }),
  indicators: dictionary(flat),
  counts: counters,
});
const validFrame = (frame) =>
  frameShape(frame) &&
  Number.isSafeInteger(frame.intervalSeconds) &&
  frame.intervalSeconds > 0 &&
  isList(frame.pivots, 64, (pivot) => shortString(pivot.id)) &&
  unique(frame.pivots, 'id') &&
  isList(frame.patterns, 64, (pattern) => shortString(pattern.id) && shortString(pattern.state)) &&
  unique(frame.patterns, 'id') &&
  (!frame.counts ||
    (Array.isArray(frame.zones) &&
      ['pivots', 'patterns', 'zones'].every(
        (key) => count(frame.counts[key]) && frame.counts[key] >= frame[key].length,
      )));
const horizonShape = shape({
  reasons: textList,
  probabilities: flatNumbers,
  quantiles: flatNumbers,
  uncertainty: flat,
  sampleSupport: shape({ trainingRows: count, confirmationRows: count, calibrationRows: count }),
  modelId: shortString,
  modelVersion: shortString,
  direction: shortString,
});
const validHorizon = (horizon) =>
  horizonShape(horizon) &&
  directionalHorizons.includes(horizon.horizonSeconds) &&
  ['issued', 'unavailable', 'unsupported', 'abstained'].includes(horizon.status) &&
  Array.isArray(horizon.reasons);
const validFeed = (feed) =>
  flat(feed) &&
  shortString(feed.sourceId) &&
  typeof feed.available === 'boolean' &&
  optionalString(feed.reason);
const incumbentShape = shape({
  modelId: shortString,
  modelVersion: shortString,
  settlementInterval: flat,
  observedSampleCount: slotCount,
  pressureAdjustments: listOf(
    (item) => flat(item) && shortString(item.sourceId) && Number.isFinite(item.percentagePoints),
    2,
  ),
  modelUsed: (value) => typeof value === 'boolean',
});
const shadowShape = shape({
  officialResult: flat,
  settlementInterval: flat,
  observedSampleCount: slotCount,
  missingElapsedSampleCount: slotCount,
  futureSampleCount: slotCount,
  modelUsed: shortString,
  modelVersion: shortString,
});
const settlementShape = shape({
  incumbent: incumbentShape,
  shadow: shadowShape,
  directionDisagreements: dictionary(flags),
});
const positionShape = shape({
  reference: shape({ sourceId: shortString, price: Number.isFinite }),
  side: shortString,
});
const probability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const probabilityPair = (estimate, available) =>
  available
    ? probability(estimate.probabilityYes) &&
      probability(estimate.probabilityNo) &&
      Math.abs(estimate.probabilityYes + estimate.probabilityNo - 1) <= 1e-6
    : estimate.probabilityYes == null && estimate.probabilityNo == null;

const validateSnapshot = (snapshot) => {
  if (!isObject(snapshot) || snapshot.schemaVersion !== 'forecast-presentation-v1')
    invalid('Expected a versioned forecast comparison.');
  const fields = [
    'schemaVersion',
    'asOf',
    'ticker',
    'position',
    'horizons',
    'frames',
    'feeds',
    'settlement',
    'versions',
    'quality',
    'coverage',
  ];
  if (!Object.keys(snapshot).every((key) => fields.includes(key)))
    invalid('Only forecast presentation fields can be recorded.');
  if (!isBoundedJson(snapshot))
    invalid('Forecast comparison exceeds the supported evidence limits.');
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 96 * 1024)
    throw new ResearchDataError('The forecast comparison is too large.', 413);
  const { feeds, frames, horizons, coverage, versions, position, settlement, quality } = snapshot;
  if (
    !dictionary(optionalString)(versions) ||
    !positionShape(position) ||
    !isObject(quality) ||
    !Object.entries(quality).every(([name, value]) =>
      name === 'exclusions' ? counters(value) : count(value),
    ) ||
    !isList(feeds, 16, validFeed) ||
    !unique(feeds, 'sourceId') ||
    !isList(frames, 16, validFrame) ||
    !unique(frames, 'intervalSeconds') ||
    !isList(horizons, 16, validHorizon) ||
    horizons.length !== directionalHorizons.length ||
    !unique(horizons, 'horizonSeconds') ||
    !counters(coverage) ||
    coverage.scheduled !== horizons.length ||
    coverage.issued !== horizons.filter((horizon) => horizon.status === 'issued').length ||
    (quality.unavailableFeeds != null &&
      quality.unavailableFeeds !== feeds.filter((feed) => !feed.available).length) ||
    (quality.conflictingHorizons != null &&
      quality.conflictingHorizons !==
        horizons.filter((horizon) => horizon.status === 'abstained').length) ||
    !settlementShape(settlement) ||
    typeof settlement.incumbent?.available !== 'boolean' ||
    !['available', 'unavailable', 'resolved'].includes(settlement.shadow?.status) ||
    !probabilityPair(settlement.incumbent, settlement.incumbent.available) ||
    !probabilityPair(settlement.shadow, settlement.shadow.status === 'available')
  )
    invalid('Invalid forecast comparison evidence or coverage.');
};

export const validateMonitorIssue = (body, recordedAt) => {
  if (!isObject(body) || !isStream(body.streamId))
    invalid('A valid observation stream is required.');
  if (!Number.isFinite(body.latencyMs) || body.latencyMs < 0)
    invalid('A measured projection duration is required.');
  const failed = body.errorCode != null;
  if (failed) {
    if (body.errorCode !== 'projection_failed' || body.snapshot != null)
      invalid('Invalid observation error.');
  } else validateSnapshot(body.snapshot);
  const { ticker, asOf } = failed ? body : body.snapshot;
  if (ticker !== null && !isTicker(ticker)) invalid('Invalid contract ticker.');
  if (!isTime(asOf) || asOf > recordedAt + 60_000) invalid('Invalid observation cutoff.');
  return {
    streamId: body.streamId,
    ticker,
    asOf,
    latencyMs: body.latencyMs,
    snapshot: body.snapshot ?? null,
    errorCode: body.errorCode ?? null,
  };
};

export const readStoredMonitorIssue = (payload) => {
  try {
    const record = JSON.parse(payload);
    const issue = validateMonitorIssue(record, record.recordedAt);
    const changeValue = (value) =>
      value === null || typeof value === 'string' || Number.isFinite(value);
    if (
      issue.asOf !== record.asOf ||
      issue.ticker !== record.ticker ||
      !isTime(record.recordedAt) ||
      (record.previousAsOf !== null &&
        (!isTime(record.previousAsOf) || record.previousAsOf >= issue.asOf)) ||
      record.endToEndMs !==
        (record.recordedAt >= issue.asOf ? record.recordedAt - issue.asOf : null) ||
      !count(record.omittedChanges) ||
      !isList(
        record.changes,
        32,
        (change) =>
          isObject(change) &&
          shortString(change.kind) &&
          typeof change.subject === 'string' &&
          changeValue(change.from) &&
          changeValue(change.to),
      )
    )
      invalid('Invalid observation history metadata.');
    return record;
  } catch {
    throw new ResearchDataError(
      'A saved forecast comparison has invalid evidence or metadata.',
      503,
    );
  }
};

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
    invalid('Invalid forecast comparison history filter.');
  return { ticker, streamId, asOf, limit, before };
};
