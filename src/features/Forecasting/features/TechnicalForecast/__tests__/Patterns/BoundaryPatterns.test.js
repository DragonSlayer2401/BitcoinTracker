import { detectBoundaryPatterns } from '../../utils/patternDetectors/boundaryPatterns.utils.js';
import { analyzeStructureSwings } from '../../utils/structureSwings.utils.js';
import { analyzeStructureZones } from '../../utils/structureZones.utils.js';
import { classifyStructureRegime } from '../../utils/structureRegimes.utils.js';

const start = Date.UTC(2026, 0, 1);
const minute = 60_000;
const barAt = (index, close, wick = 0.1) => ({
  provenance: 'synthetic-fixture',
  sourceId: 'coinbase-btc-usd',
  instrument: 'BTC-USD',
  currency: 'USD',
  construction: 'native-minutes',
  recordingId: null,
  connectionId: null,
  intervalSeconds: 60,
  startAt: start + index * minute,
  endAt: start + (index + 1) * minute,
  availableAt: start + (index + 1) * minute + 10,
  barAvailableAt: start + (index + 1) * minute + 10,
  open: close,
  high: close + wick,
  low: close - wick,
  close,
});

// An impulse ends at index 4, then price traverses the corridor every three bars.
const boundaryBars = (upperSlope, lowerSlope, { count = 22, poleStep = 10, mirror = false } = {}) =>
  Array.from({ length: count }, (_, i) => {
    const step = i - 4;
    const fraction = Math.abs((step % 6) - 3) / 3;
    const low = 110 + lowerSlope * step;
    const high = 120 + upperSlope * step;
    const price = step < 0 ? 120 + step * poleStep : low + (high - low) * fraction;
    return barAt(i, mirror ? 260 - price : price);
  });

const frameFor = (bars) => {
  const swings = analyzeStructureSwings(bars);
  const levels = analyzeStructureZones(bars, swings.pivots);
  return { swings, levels, regime: classifyStructureRegime(bars, swings, levels) };
};
const detect = (bars) => detectBoundaryPatterns({ bars, frame: frameFor(bars) });
const candidateOf = (patterns, type) => patterns.find((pattern) => pattern.type === type);

it.each([
  [0, 0, 'rectangle', 'rectangle', 'neutral'],
  [0, 0, 'rectangle-continuation', 'rectangle-continuation', 'bullish'],
  [-0.3, -0.3, 'falling-channel', 'rising-channel', 'bearish'],
  [-0.3, -0.3, 'bull-flag', 'bear-flag', 'bullish'],
  [0, 0.35, 'ascending-triangle', 'descending-triangle', 'bullish'],
  [-0.22, 0.22, 'symmetrical-triangle', 'symmetrical-triangle', 'neutral'],
  [-0.22, 0.22, 'bullish-pennant', 'bearish-pennant', 'bullish'],
  [0.2, 0.52, 'rising-wedge', 'falling-wedge', 'bearish'],
  [0.2, 0.52, 'narrowing-channel', 'narrowing-channel', 'neutral'],
  [0.2, 0.52, 'converging-trendlines', 'converging-trendlines', 'neutral'],
])('fits %s/%s edges for %s and mirrored %s', (upper, lower, type, mirroredType, bias) => {
  const bars = boundaryBars(upper, lower);
  const pattern = candidateOf(detect(bars), type);
  const reflected = candidateOf(detect(boundaryBars(upper, lower, { mirror: true })), mirroredType);
  expect(pattern).toMatchObject({
    type,
    bias,
    stage: 'formed',
    anchorAt: bars[4].startAt,
    geometry: { highTouches: 3, lowTouches: 3 },
  });
  expect(reflected).toMatchObject({
    type: mirroredType,
    bias: { bullish: 'bearish', bearish: 'bullish', neutral: 'neutral' }[bias],
    stage: 'formed',
    anchorAt: pattern.anchorAt,
    geometryQuality: expect.any(Number),
  });
  expect(reflected.pivotIds).toHaveLength(6);
  expect(pattern.levelSlopes.upper).toBeCloseTo(upper);
  expect(pattern.levelSlopes.lower).toBeCloseTo(lower);
  expect(reflected.levels.upper).toBeCloseTo(260 - pattern.levels.lower);
  expect(reflected.levels.lower).toBeCloseTo(260 - pattern.levels.upper);
  expect(reflected.geometryQuality).toBeCloseTo(pattern.geometryQuality);
  expect(reflected.objectiveDistance).toBeCloseTo(pattern.objectiveDistance);
  expect(pattern.objectiveDistance).toBeCloseTo(
    ['bull-flag', 'bullish-pennant'].includes(type) ? 40 : 10.2,
  );
});

it('waits for the fourth pivot to be confirmed, then retains the seed as independent touches accrue', () => {
  const bars = boundaryBars(0, 0);
  const states = [14, 15, 16, 19, 22].map((n) =>
    candidateOf(detect(bars.slice(0, n)), 'rectangle'),
  );
  expect(states.map((pattern) => pattern?.stage)).toEqual([
    undefined,
    undefined,
    'emerging',
    'developing',
    'formed',
  ]);
  expect(states.slice(2).map((pattern) => pattern.anchorAt)).toEqual(
    Array(3).fill(bars[4].startAt),
  );
  expect(states[4].pivotIds.slice(0, 4)).toEqual(states[2].pivotIds);
  expect(states[4].levels).toEqual(states[2].levels);
  expect(states[2].geometryQuality).toBeLessThan(states[4].geometryQuality);
});

it('keeps an unqualified pole, expanding range and asymmetric contraction out of their respective families', () => {
  const shallowPole = detect(boundaryBars(-0.3, -0.3, { poleStep: 2 }));
  expect(candidateOf(shallowPole, 'falling-channel')).toBeDefined();
  expect(candidateOf(shallowPole, 'bull-flag')).toBeUndefined();
  const noPole = detect(boundaryBars(-0.22, 0.22, { poleStep: 0 }));
  expect(candidateOf(noPole, 'bullish-pennant')).toBeUndefined();
  expect(
    candidateOf(detect(boundaryBars(0, 0, { poleStep: 0 })), 'rectangle-continuation'),
  ).toBeUndefined();
  const widening = detect(boundaryBars(0.4, -0.4));
  for (const type of [
    'symmetrical-triangle',
    'converging-trendlines',
    'ascending-triangle',
    'descending-triangle',
    'rectangle',
  ])
    expect(candidateOf(widening, type)).toBeUndefined();
  const asymmetric = detect(boundaryBars(-0.19, 0.45, { count: 16 }));
  expect(candidateOf(asymmetric, 'converging-trendlines')).toBeDefined();
  expect(candidateOf(asymmetric, 'symmetrical-triangle')).toBeUndefined();
  const narrow = detect(boundaryBars(0.2, 0.52, { poleStep: 0, count: 16 }));
  expect(candidateOf(narrow, 'rising-wedge')).toBeUndefined();
});

it('retires penetrated edges and does not infer alternating visits on an outside bar', () => {
  const bars = boundaryBars(0, 0, { count: 16 });
  const before = candidateOf(detect(bars), 'rectangle');
  expect(before).toBeDefined();
  const exceedsWickTolerance = { ...barAt(16, 118), high: before.levels.upper + 2 };
  expect(candidateOf(detect([...bars, exceedsWickTolerance]), 'rectangle')).toBeUndefined();
  const outside = bars.map((bar, i) => (i === 10 ? { ...bar, low: 108 } : bar));
  expect(
    frameFor(outside).swings.pivots.filter((p) => p.barIndex === 10 && p.status === 'confirmed'),
  ).toHaveLength(2);
  expect(candidateOf(detect(outside), 'rectangle')).toBeUndefined();
});

const compressionBars = (widths) => widths.map((width, i) => barAt(i, 120, width / 2));
const quiet = compressionBars([...Array(6).fill(10), ...Array(12).fill(2)]);

it.each(['volatility-squeeze', 'range-compression'])(
  'freezes the first three-bar %s envelope and tracks its duration',
  (type) => {
    expect(candidateOf(detect(quiet.slice(0, 8)), type)).toBeUndefined();
    const stages = [9, 10, 11, 18].map((n) => candidateOf(detect(quiet.slice(0, n)), type));
    expect(stages.map((p) => p.stage)).toEqual(['emerging', 'developing', 'formed', 'formed']);
    for (const pattern of stages) {
      expect(pattern).toMatchObject({
        anchorAt: quiet[6].startAt,
        category: 'consolidation',
        bias: 'neutral',
        levels: { upper: 121, lower: 119 },
        objectiveDistance: 2,
        geometry: { rangeRatio: 0.2, trueRangeRatio: 0.2 },
        pivotIds: [],
      });
    }
    expect(candidateOf(detect([...quiet, barAt(18, 120, 1)]), type)).toBeUndefined();
    expect(candidateOf(detect([...quiet.slice(0, 10), barAt(10, 121.5)]), type)).toBeUndefined();
  },
);

it('distinguishes a narrow envelope from a true-range squeeze, rejects zero baselines and preserves scale', () => {
  const marginal = detect(compressionBars([...Array(6).fill(10), ...Array(3).fill(5.5)]));
  expect(candidateOf(marginal, 'range-compression')).toBeUndefined();
  expect(candidateOf(marginal, 'volatility-squeeze')).toBeDefined();
  const flat = compressionBars(Array(13).fill(0));
  expect(detect(flat)).toEqual([]);
  const unrepresentable = quiet.map((bar, i) => ({
    ...bar,
    low: i < 6 ? 0.1 : 0.2,
    high: i < 6 ? Number.MAX_VALUE : Number.MAX_VALUE / 3,
  }));
  expect(detect(unrepresentable)).toEqual([]);
  const scaled = boundaryBars(0, 0).map((bar) => ({
    ...bar,
    open: bar.open * 1e200,
    high: bar.high * 1e200,
    low: bar.low * 1e200,
    close: bar.close * 1e200,
  }));
  const rectangle = candidateOf(detect(scaled), 'rectangle');
  expect(rectangle.geometryQuality).toBeCloseTo(1);
  expect(Object.values(rectangle.geometry).every(Number.isFinite)).toBe(true);
});

it('preserves contrary regime evidence and refuses a backdated fourth pivot', () => {
  const bars = boundaryBars(0, 0.35, { count: 16 });
  const frame = frameFor(bars);
  const patterns = detectBoundaryPatterns({
    bars,
    frame: { ...frame, regime: { direction: 'bearish', descriptors: [] } },
  });
  expect(candidateOf(patterns, 'ascending-triangle').conflictingEvidence).toContain(
    'opposing-structure-regime',
  );
  const latePivots = frame.swings.pivots.map((p) =>
    p.barIndex === 13 ? { ...p, confirmedAt: bars.at(-1).availableAt + minute } : p,
  );
  const late = detectBoundaryPatterns({
    bars,
    frame: { ...frame, swings: { ...frame.swings, pivots: latePivots } },
  });
  expect(candidateOf(late, 'ascending-triangle')).toBeUndefined();
});
