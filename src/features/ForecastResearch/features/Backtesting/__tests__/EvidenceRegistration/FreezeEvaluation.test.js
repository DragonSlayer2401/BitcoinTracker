/** @jest-environment node */
import { createHash } from 'node:crypto';
import { backtestProtocol, buildBacktestSchedule } from '../../utils/backtestProtocol.utils.js';
import { estimatePairedGain, planPairedBlocks } from '../../utils/backtestUncertainty.utils.js';

const day = 86_400_000;
const start = Date.UTC(2027, 3, 5);
const unit = (date, number, gain) => {
  const startAt = start + date * day + number * 60_000;
  return {
    id: date + '-' + number,
    startAt,
    endAt: startAt + 180_001,
    candidateLoss: 10,
    baselineLoss: 10 + gain,
  };
};
const compare = (units) =>
  estimatePairedGain(units, { target: 'directional', windowStartAt: start });

it('reproduces the registered UTC periods and the published protocol content', () => {
  expect(JSON.parse(JSON.stringify(backtestProtocol))).toEqual(backtestProtocol);
  // Changing policy or numerical gates requires an intentional registration revision.
  expect(createHash('sha256').update(JSON.stringify(backtestProtocol)).digest('hex')).toBe(
    'ccfd34c099db4f5b55d43fa136437be40747ed3f4dd1f62d8b00dbf606848e3d',
  );
  expect(Object.isFrozen(backtestProtocol.directional.primary.baselines)).toBe(true);
  const registration = Date.UTC(2026, 11, 1, 12);
  const schedule = buildBacktestSchedule(registration);
  expect(schedule.validation).toHaveLength(3);
  expect(schedule.development.endAt - schedule.development.startAt).toBe(56 * day);
  expect(schedule.validation.map((fold) => fold.trainingStartAt)).toEqual(
    Array(3).fill(schedule.development.startAt),
  );
  expect(schedule.validation.map((fold) => fold.trainingEndAt)).toEqual(
    schedule.validation.map((fold) => fold.startAt),
  );
  expect(schedule.validation[2].endAt).toBe(schedule.calibration.startAt);
  expect(schedule.calibration.endAt).toBe(Date.UTC(2026, 11, 7));
  expect(schedule.artifactLock.endAt).toBe(Date.UTC(2026, 11, 14));
  expect(schedule.final.startAt).toBe(schedule.artifactLock.endAt);
  expect(schedule.final.endAt - schedule.final.startAt).toBe(56 * day);
  expect(schedule.outcomeCloseAt - schedule.final.endAt).toBe(7 * day);
  expect(buildBacktestSchedule(schedule.calibration.endAt).calibration.endAt).toBe(
    schedule.calibration.endAt + 7 * day,
  );
  expect(() => buildBacktestSchedule(NaN)).toThrow();
  for (const target of ['directional', 'settlement', 'settlementSide'])
    expect(planPairedBlocks(target)).toEqual({
      forPower: 47,
      forPrecision: 48,
      minimumEffectiveBlocks: 48,
    });
});

it('estimates a paired unit-weighted gain reproducibly and checks both block lengths', () => {
  const units = Array.from({ length: 56 }, (_, date) =>
    Array.from({ length: 5 }, (_, number) => unit(date, number, 3 + (date % 3) * 0.1)),
  ).flat();
  const scored = compare(units);
  expect(scored).toMatchObject({
    pairedUnits: 280,
    marginalConfidenceLevel: 0.99,
    primary: { blocks: 56, effectiveBlocks: 56 },
    sensitivity: { blocks: 28, effectiveBlocks: 28 },
    passesLossGates: true,
  });
  expect(scored.primary.interval[0]).toBeGreaterThan(1);
  expect(scored.allPairedGain).toBeCloseTo(scored.primary.gain, 12);
  expect(compare([...units].reverse())).toEqual(scored);
  expect(estimatePairedGain(units, { target: 'directional' }).passesLossGates).toBeNull();
  // Very consistent nearby calendar days can reverse the daily-only verdict.
  const alternatingPairs = units.map((item, index) => ({
    ...item,
    baselineLoss: item.candidateLoss + 1.39 + (Math.floor(index / 10) % 2 ? 1 : -1),
  }));
  const veto = compare(alternatingPairs);
  expect(veto.tests.lowerBound).toBe(true);
  expect(veto.tests.sensitivityLowerBound).toBe(false);
  expect(veto.passesLossGates).toBe(false);
});

it('preserves misses and intact cross-midnight units without inflating block support', () => {
  const rows = Array.from({ length: 300 }, (_, index) => unit(0, index, index % 7));
  rows[0].candidateLoss = null;
  const crossing = { ...unit(0, 1439, 10), endAt: start + day + 1 };
  const report = compare([...rows, crossing]);
  expect(report).toMatchObject({
    scheduledUnitsSupplied: 301,
    pairedUnits: 300,
    missingPair: 1,
    crossingDayBoundary: 1,
    inferenceUnits: 299,
    primary: { blocks: 1, interval: null },
    passesLossGates: false,
  });
  expect(report.allPairedGain).toBeGreaterThan(report.primary.gain);
  const exactBoundary = compare([{ ...crossing, endAt: start + day }]);
  expect(exactBoundary.inferenceUnits).toBe(1);
  expect(compare([])).toMatchObject({
    allPairedGain: null,
    primary: { gain: null, effectiveBlocks: 0 },
  });
});

it('keeps calendar gaps and unequal group weights visible and withholds degenerate intervals', () => {
  const dense = Array.from({ length: 50 }, (_, index) => unit(0, index, 1));
  const sparse = Array.from({ length: 20 }, (_, index) => unit(index + 4, 0, 5));
  const report = compare([...dense, ...sparse]);
  expect(report.primary.gain).toBeCloseTo(150 / 70);
  expect(report.primary.blockStartsAt.slice(0, 2)).toEqual([start, start + 4 * day]);
  expect(report.primary.effectiveBlocks).toBeCloseTo(70 ** 2 / 2520);
  expect(report.primary.interval).toBeNull();
  const flat = compare(Array.from({ length: 56 }, (_, index) => unit(index, 0, 1)));
  expect(flat.primary).toMatchObject({
    reason: 'no-observed-between-block-variation',
    interval: null,
  });
});

it('rejects duplicate decisions, ungrouped contracts, invalid losses and holdout mixing', () => {
  const first = unit(0, 0, 0);
  expect(() => compare([first, first])).toThrow(/uniquely/);
  expect(() => compare([first, { ...first, id: 'other' }])).toThrow(/one direction/);
  const contract = { ...first, candidateLoss: 0.25, baselineLoss: 0.15 };
  const settlement = (rows) => estimatePairedGain(rows, { target: 'settlement' });
  expect(settlement([contract]).allPairedGain).toBeCloseTo(-0.1);
  expect(() =>
    settlement([contract, { ...contract, id: 'overlap', startAt: start + 1000 }]),
  ).toThrow(/nonoverlapping/);
  expect(() => settlement([{ ...contract, baselineLoss: 1.2 }])).toThrow(/losses/);
  expect(() => compare([{ ...first, candidateLoss: NaN }])).toThrow(/losses/);
  expect(() => compare([unit(56, 0, 0)])).toThrow(/outside/);
  expect(() => estimatePairedGain([], { target: 'unregistered' })).toThrow(/Unknown/);
});
