import { analyzeChartHypothesis } from '../../utils/chartHypothesis.utils';
import { projectChartMovement } from '../../utils/chartProjection.utils';
import { prepareStructureFrames } from '../../utils/marketStructure.utils';
import { analyzeTechnicalIndicators } from '../../utils/technicalIndicators.utils';
import { candleAt, minuteCandles, priceReplay } from './helpers/chartPrices';

const observations = minuteCandles(
  [100, 101, 100, 99, 100, 101, 100].map((price) => candleAt(price)),
);
const snapshot = priceReplay(observations).asOf(observations.at(-1).receivedAt);
const prepared = prepareStructureFrames(snapshot, {
  sourceId: 'coinbase-btc-usd',
  construction: 'native-minutes',
}).frames.find(({ frame }) => frame.intervalSeconds === 60);
const indicators = analyzeTechnicalIndicators(prepared);
const support = {
  id: 'lower-pivots',
  classification: 'support',
  currentRole: 'support',
  confirmationStatus: 'confirmed',
  strength: { score: 80 },
  atr: 2,
  lower: 99,
  upper: 99.5,
};
const rejection = {
  zoneId: support.id,
  side: 'support',
  type: 'rejection',
  lower: support.lower,
  upper: support.upper,
  barEndAt: prepared.frame.endAt,
  observedAt: prepared.frame.availableAt,
};
const project = (zones, zoneEvents, price = 100, trend = 'neutral') => {
  const frame = {
    ...prepared.frame,
    levels: { zones, zoneEvents },
    regime: {
      ...prepared.frame.regime,
      direction: trend,
      descriptors: [],
      retracementBoundary: null,
    },
  };
  const chart = { frame, bars: prepared.bars, indicators, formations: [] };
  const inputs = { anchorPrice: price, horizonSeconds: 180 };
  const analysis = analyzeChartHypothesis({ ...chart, ...inputs });
  return { ...analysis, ...projectChartMovement({ chart, analysis, ...inputs }) };
};

it('scales the same observed rejection by strength, confirmation and distance exactly once', () => {
  const strong = project([support], [rejection]);
  const weak = project([{ ...support, strength: { score: 35 } }], [rejection]);
  const provisional = project([{ ...support, confirmationStatus: 'provisional' }], [rejection]);
  const distant = project([support], [rejection], 103);
  expect(strong.outlook).toBe('bullish');
  for (const reading of [weak, provisional, distant]) {
    expect(reading.expectedDisplacement).toBeGreaterThan(0);
    expect(reading.expectedDisplacement).toBeLessThan(strong.expectedDisplacement);
  }
  const duplicate = { ...rejection, type: 'repeated-rejection' };
  expect(project([support], [rejection, duplicate]).expectedDisplacement).toBe(
    strong.expectedDisplacement,
  );
  expect(project([support], []).expectedDisplacement).toBe(0);
  expect(project([support], [rejection], 100, 'bearish').outlook).toBe('bullish');
  expect(
    project([{ ...support, confirmationStatus: 'provisional' }], [rejection], 100, 'bearish')
      .outlook,
  ).toBe('bearish');
  expect(
    project([support], [{ ...rejection, observedAt: prepared.frame.availableAt + 1 }])
      .expectedDisplacement,
  ).toBe(0);
});

it('excludes suppressed, invalidated and pending breaks and represents the contested interval once', () => {
  const sell = { ...rejection, zoneId: 'upper-pivots', side: 'resistance' };
  for (const classification of ['invalidated', 'broken']) {
    const zone = { ...support, classification, currentRole: null };
    expect(project([zone], [rejection, sell])).toMatchObject({
      outlook: 'neutral',
      expectedDisplacement: 0,
      support: [],
      resistance: [],
    });
  }
  const neutral = {
    ...support,
    id: 'shared',
    classification: 'contested',
    currentRole: null,
    upper: 100,
  };
  expect(project([neutral], [rejection, sell])).toMatchObject({
    outlook: 'uncertain',
    expectedDisplacement: null,
    support: [],
    resistance: [],
    contradictoryEvidence: expect.arrayContaining([expect.stringMatching(/contested level/)]),
  });
  expect(project([neutral], [rejection, sell], 110).outlook).toBe('neutral');
});

it('uses the new defending role on an accepted break or retest and ignores an outdated rejection', () => {
  const oldSide = { ...rejection, side: 'resistance' };
  expect(project([support], [oldSide]).expectedDisplacement).toBe(0);
  for (const type of ['retest', 'acceptance']) {
    const result = project([support], [{ ...oldSide, type }]);
    expect(result.outlook).toBe('bullish');
    expect(result.expectedDisplacement).toBeGreaterThan(0);
  }
});
