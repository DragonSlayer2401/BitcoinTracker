// @ts-check
const minute = 60000;
const day = 24 * 60 * minute;
const blockMs = 15 * minute;

export const directionalSplitPolicy = Object.freeze({
  version: 'directional-forward-groups-v1',
  blockMs,
  maximumHorizonMs: 15 * minute,
  revisionWaitMs: 10 * minute,
  embargoMs: 15 * minute,
  minimumDevelopmentRows: 12,
  minimumDevelopmentDates: 3,
  minimumFoldRows: 8,
  minimumFoldDates: 2,
});

export const decisionBlock = (row) => Math.floor(row.decisionAt / blockMs) * blockMs;
export const countDates = (rows) =>
  new Set(rows.map(({ decisionAt }) => Math.floor(decisionAt / day))).size;
export const describeRows = (rows) => ({
  rows: rows.length,
  blocks: new Set(rows.map(decisionBlock)).size,
  dates: countDates(rows),
  startAt: rows[0]?.decisionAt ?? null,
  endAt: rows.at(-1)?.decisionAt ?? null,
});

// Bound every horizon by the latest vintage possible for this sampling policy.
// When a later label clock is supplied the longer protection wins.
const protectedUntil = (row) =>
  Math.max(
    row.decisionAt +
      directionalSplitPolicy.maximumHorizonMs +
      directionalSplitPolicy.revisionWaitMs,
    Number.isSafeInteger(row.labelAvailableAt) ? row.labelAvailableAt : 0,
    row.exposureEndAt ?? 0,
  ) + directionalSplitPolicy.embargoMs;

// Partition scheduled UTC blocks before reading labels or feature completeness.
// Purge entire earlier blocks if any decision's protected window crosses the boundary.
export const splitDirectionalBlocks = (scheduled) => {
  const blocks = [...new Set(scheduled.map(decisionBlock))];
  if (blocks.length < 3)
    return {
      development: [],
      calibration: [],
      test: [],
      calibrationStart: null,
      testStart: null,
      purged: scheduled.length,
    };
  const testIndex = Math.min(blocks.length - 1, Math.max(2, Math.floor(0.8 * blocks.length)));
  const calibrationIndex = Math.min(testIndex - 1, Math.max(1, Math.floor(0.6 * blocks.length)));
  const calibrationStart = blocks[calibrationIndex];
  const testStart = blocks[testIndex];
  const development = purgeDirectionalBlocks(
    scheduled.filter((row) => decisionBlock(row) < calibrationStart),
    calibrationStart,
  );
  const calibration = purgeDirectionalBlocks(
    scheduled.filter(
      (row) => decisionBlock(row) >= calibrationStart && decisionBlock(row) < testStart,
    ),
    testStart,
  );
  const test = scheduled.filter((row) => decisionBlock(row) >= testStart);
  return {
    development,
    calibration,
    test,
    calibrationStart,
    testStart,
    purged: scheduled.length - development.length - calibration.length - test.length,
  };
};

export const purgeDirectionalBlocks = (scheduled, boundary) => {
  const crossed = new Set(
    scheduled.filter((row) => protectedUntil(row) >= boundary).map(decisionBlock),
  );
  return scheduled.filter((row) => !crossed.has(decisionBlock(row)));
};

// One vote per non-intersecting market/path/publication window. Sample the first
// eligible observation deterministically; the outcome's sign never selects it.
export const separateDirectionalRows = (rows) => {
  const separated = [];
  let nextEligible = 0;
  for (const row of rows) {
    if (row.decisionAt <= nextEligible) continue;
    separated.push(row);
    nextEligible = protectedUntil(row);
  }
  return separated;
};
