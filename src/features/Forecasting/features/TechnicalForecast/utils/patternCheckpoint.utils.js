import { marketIntervals } from '../../../../MarketData/features/MarketSnapshots/utils/marketBars.utils.js';
import { isClosedPattern } from './patternLifecycle.utils.js';

const checkpointVersion = 'pattern-session-v1';
const states = [
  'emerging',
  'developing',
  'formed',
  'confirmed',
  'completed',
  'failed',
  'invalidated',
  'expired',
];
const directions = ['bullish', 'bearish', 'neutral'];
const recordFields = new Set([
  'type',
  'category',
  'bias',
  'stage',
  'anchorAt',
  'geometryQuality',
  'geometry',
  'pivotIds',
  'zoneIds',
  'levels',
  'levelSlopes',
  'objectiveDistance',
  'expiryBars',
  'supportingEvidence',
  'conflictingEvidence',
  'anchors',
  'id',
  'parentId',
  'intervalSeconds',
  'source',
  'firstDetectedAt',
  'geometryEndAt',
  'geometryAvailableAt',
  'geometryIssuedAt',
  'expiresAt',
  'breakDirection',
  'objectives',
  'transitions',
  'state',
  'updatedAt',
  'breakAvailableAt',
  'breakEndAt',
  'breakLevels',
  'version',
  'original',
  'ageBars',
  'sourceQuality',
]);
const time = (value) => Number.isSafeInteger(value) && value > 0;
const price = (value) => Number.isFinite(value) && value > 0;
const strings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const levels = (value) => price(value?.lower) && price(value.upper) && value.lower < value.upper;
const assert = (condition) => {
  if (!condition) throw new TypeError('Invalid persistent chart pattern checkpoint.');
};

// Check and detach persisted data before any record becomes visible to the tracker.
// Reject executable values, unexpected prototypes, cycles and oversized inputs.
const copyJson = (input) => {
  let remaining = 1_000_000;
  let characters = 16 * 1024 * 1024;
  const copy = (value, depth) => {
    assert(depth <= 12 && --remaining >= 0);
    if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      characters -= value.length;
      assert(value.length <= 4096 && characters >= 0);
      return value;
    }
    if (Array.isArray(value)) {
      assert(value.length <= remaining);
      return Object.freeze(value.map((item) => copy(item, depth + 1)));
    }
    assert(typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
    const entries = Object.entries(value);
    assert(entries.length <= 100);
    return Object.freeze(
      Object.fromEntries(
        entries.map(([key, field]) => {
          assert(key.length <= 128 && !['constructor', 'prototype', '__proto__'].includes(key));
          return [key, copy(field, depth + 1)];
        }),
      ),
    );
  };
  return copy(input, 0);
};

const validAnchors = (anchors, cutoff) =>
  Array.isArray(anchors) &&
  anchors.length > 0 &&
  anchors.every(
    (anchor) =>
      typeof anchor?.id === 'string' &&
      time(anchor.time) &&
      time(anchor.availableAt) &&
      anchor.time <= anchor.availableAt &&
      anchor.availableAt <= cutoff &&
      (anchor.kind === 'bar'
        ? anchor.status === 'closed' &&
          [anchor.open, anchor.high, anchor.low, anchor.close].every(price)
        : ['high', 'low'].includes(anchor.kind) &&
          ['provisional', 'confirmed'].includes(anchor.status) &&
          price(anchor.price)),
  );

const validObjectives = (value) =>
  value && ['bullish', 'bearish'].every((side) => value[side] === null || price(value[side]));
const validGeometry = (value) =>
  value &&
  !Array.isArray(value) &&
  typeof value === 'object' &&
  Object.values(value).every((entry) => Number.isFinite(entry) || typeof entry === 'string');
const validSlopes = (value) => Number.isFinite(value?.lower) && Number.isFinite(value.upper);

const validateRecord = (record, series, provenance, cutoff) => {
  assert(record && Object.keys(record).every((field) => recordFields.has(field)));
  const scope = [
    'chart-patterns-v2',
    provenance,
    series.sourceId,
    series.instrument,
    series.currency,
    series.construction,
    series.recordingId,
    series.connectionId,
    record.intervalSeconds,
    record.type,
    record.bias,
    record.anchorAt,
  ];
  const id = JSON.parse(record.id);
  assert(
    Array.isArray(id) &&
      id.length === 14 &&
      scope.every((field, index) => id[index] === field) &&
      (id[12] === null || (time(id[12]) && id[12] <= record.firstDetectedAt)) &&
      id[13] === record.parentId,
  );
  assert(
    marketIntervals.includes(record.intervalSeconds) &&
      record.source?.provenance === provenance &&
      Object.keys(series).every((key) => record.source[key] === series[key]) &&
      time(record.anchorAt) &&
      time(record.version) &&
      directions.includes(record.bias) &&
      typeof record.type === 'string' &&
      ['continuation', 'consolidation', 'reversal', 'candlestick'].includes(record.category) &&
      states.includes(record.state) &&
      states.slice(0, 3).includes(record.stage) &&
      time(record.firstDetectedAt) &&
      time(record.updatedAt) &&
      record.anchorAt <= record.firstDetectedAt &&
      record.firstDetectedAt <= record.updatedAt &&
      record.updatedAt <= cutoff &&
      time(record.geometryEndAt) &&
      time(record.geometryAvailableAt) &&
      record.geometryEndAt <= record.geometryAvailableAt &&
      record.geometryAvailableAt <= record.geometryIssuedAt &&
      record.geometryIssuedAt <= record.updatedAt &&
      time(record.expiresAt) &&
      time(record.expiryBars) &&
      price(record.objectiveDistance) &&
      levels(record.levels) &&
      validSlopes(record.levelSlopes) &&
      validObjectives(record.objectives) &&
      validGeometry(record.geometry) &&
      Number.isFinite(record.geometryQuality) &&
      [
        record.zoneIds,
        record.pivotIds,
        record.supportingEvidence,
        record.conflictingEvidence,
      ].every(strings) &&
      validAnchors(record.anchors, record.geometryIssuedAt),
  );
  assert(
    record.original?.anchorAt === record.anchorAt &&
      validAnchors(record.original.anchors, record.firstDetectedAt) &&
      levels(record.original.levels) &&
      validSlopes(record.original.levelSlopes) &&
      validObjectives(record.original.objectives) &&
      validGeometry(record.original.geometry) &&
      time(record.original.geometryEndAt) &&
      record.original.geometryEndAt <= record.firstDetectedAt,
  );
  assert(
    Array.isArray(record.transitions) &&
      record.transitions.length > 0 &&
      record.transitions[0].decisionAt === record.firstDetectedAt &&
      record.transitions.at(-1).state === record.state &&
      record.transitions.every(
        (event, index, events) =>
          states.includes(event?.state) &&
          typeof event.reason === 'string' &&
          time(event.decisionAt) &&
          (index === 0 || event.decisionAt >= events[index - 1].decisionAt) &&
          event.decisionAt <= record.updatedAt &&
          levels(event.levels) &&
          validObjectives(event.objectives) &&
          strings(event.pivotIds) &&
          (event.barEndAt === null ||
            (time(event.barEndAt) &&
              time(event.inputAvailableAt) &&
              event.barEndAt <= event.inputAvailableAt &&
              event.inputAvailableAt <= event.decisionAt)),
      ),
  );
  if (record.breakDirection !== null)
    assert(
      ['bullish', 'bearish'].includes(record.breakDirection) &&
        levels(record.breakLevels) &&
        time(record.breakEndAt) &&
        time(record.breakAvailableAt) &&
        record.breakEndAt <= record.breakAvailableAt &&
        record.breakAvailableAt <= record.updatedAt &&
        price(record.objectives[record.breakDirection]),
    );
  else assert(!['confirmed', 'completed', 'failed'].includes(record.state));
};

export const writePatternCheckpoint = (cutoff, identity, frames, records) => ({
  version: checkpointVersion,
  cutoff,
  identity,
  records: [...records.values()],
  frames: [...frames].map(([interval, frame]) => ({
    interval,
    vintage: frame.vintage,
    everObserved: frame.everObserved,
    active: frame.active.map((pattern) => pattern.id),
    aliases: [...frame.aliases],
    bars: frame.bars.map((bar) => [
      bar.startAt,
      bar.barAvailableAt,
      bar.open,
      bar.high,
      bar.low,
      bar.close,
    ]),
  })),
});

const restoreFrame = (saved, records, cutoff, lookback) => {
  const width = saved.interval * 1000;
  assert(
    typeof saved.everObserved === 'boolean' &&
      (saved.vintage === null || (time(saved.vintage) && saved.vintage <= cutoff)) &&
      Array.isArray(saved.bars) &&
      saved.bars.length <= Math.ceil(lookback / width) &&
      strings(saved.active) &&
      new Set(saved.active).size === saved.active.length &&
      Array.isArray(saved.aliases),
  );
  const bars = saved.bars.map((row, index, rows) => {
    assert(Array.isArray(row) && row.length === 6);
    const [startAt, barAvailableAt, open, high, low, close] = row;
    const endAt = startAt + width;
    assert(
      time(startAt) &&
        startAt % width === 0 &&
        time(barAvailableAt) &&
        endAt <= barAvailableAt &&
        barAvailableAt <= cutoff &&
        startAt >= cutoff - lookback &&
        (!index || startAt === rows[index - 1][0] + width) &&
        [open, high, low, close].every(price) &&
        low <= Math.min(open, close) &&
        high >= Math.max(open, close),
    );
    return { startAt, endAt, barAvailableAt, open, high, low, close };
  });
  const active = saved.active.map((id) => {
    const record = records.get(id);
    assert(record && record.intervalSeconds === saved.interval && !isClosedPattern(record));
    return record;
  });
  const aliases = new Map();
  for (const row of saved.aliases) {
    assert(Array.isArray(row) && row.length === 2 && strings(row) && !aliases.has(row[0]));
    const record = records.get(row[1]);
    assert(record && record.intervalSeconds === saved.interval);
    const id = JSON.parse(record.id);
    const alias = JSON.parse(row[0]);
    assert(
      Array.isArray(alias) &&
        alias.length === id.length &&
        time(alias[11]) &&
        alias[11] <= cutoff &&
        (alias[12] === null || (time(alias[12]) && alias[12] <= cutoff)) &&
        id.every((field, index) => [11, 12].includes(index) || field === alias[index]),
    );
    aliases.set(row[0], row[1]);
  }
  assert((!bars.length || saved.everObserved) && (!active.length || bars.length));
  return { bars, active, aliases, vintage: saved.vintage, everObserved: saved.everObserved };
};

export const readPatternCheckpoint = (checkpoint, persistent) => {
  const records = new Map();
  const frames = new Map();
  if (checkpoint === null) return { records, frames, cutoff: null, identity: null };
  try {
    assert(persistent && checkpoint?.version === checkpointVersion && time(checkpoint.cutoff));
    const { cutoff, identity, records: stored, frames: storedFrames } = copyJson(checkpoint);
    const [provenance, lookback, series] = JSON.parse(identity);
    assert(
      ['original-recording', 'synthetic-fixture'].includes(provenance) &&
        time(lookback) &&
        series &&
        typeof series.sourceId === 'string' &&
        typeof series.construction === 'string' &&
        typeof series.instrument === 'string' &&
        typeof series.currency === 'string' &&
        Array.isArray(stored) &&
        stored.length <= 4096 &&
        Array.isArray(storedFrames) &&
        storedFrames.length === marketIntervals.length,
    );
    for (const record of stored) {
      validateRecord(record, series, provenance, cutoff);
      assert(!records.has(record.id));
      records.set(record.id, record);
    }
    const activeIds = new Set();
    for (const saved of storedFrames) {
      assert(marketIntervals.includes(saved.interval) && !frames.has(saved.interval));
      const frame = restoreFrame(saved, records, cutoff, lookback);
      frames.set(saved.interval, frame);
      for (const pattern of frame.active) activeIds.add(pattern.id);
    }
    assert(stored.every((pattern) => isClosedPattern(pattern) || activeIds.has(pattern.id)));
    return { records, frames, cutoff, identity };
  } catch {
    throw new TypeError('Invalid persistent chart pattern checkpoint.');
  }
};
