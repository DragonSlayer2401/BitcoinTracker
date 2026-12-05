/** @jest-environment node */
import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { createChartForecastTracker } from '../../../TechnicalForecast/utils/chartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import { createPricePathForecast } from '../../../TechnicalForecast/utils/pricePaths.utils';
import { getStructureAnnotations } from '../../utils/structureAnnotations.utils';

const start = Date.UTC(2026, 9, 1);
const minute = 60_000;
const sourceId = 'coinbase-btc-usd';
const provenance = 'synthetic-fixture';
const formation = [
  [96, 98, 94, 96],
  [97, 100, 96, 98],
  [99, 104, 98, 101],
  [100, 102, 98, 99],
  [99, 101, 97, 98],
  [99, 104, 98, 99],
  [99, 104, 97, 100],
  [98, 100, 92, 93],
  [96, 100, 95, 99],
  [99, 104, 98, 100],
  [100, 102, 97, 98],
  [100, 104, 99, 101],
  [101, 109, 100, 108],
  [108, 112, 104, 110],
  [110, 111, 101, 104],
];
const replayPrices = (prices, selectCutoffs = (rows) => rows) => {
  const observations = prices.map(([open, high, low, close], index) => {
    const startAt = start + index * minute;
    const endAt = startAt + minute;
    return {
      kind: 'candle',
      id: 'minute-' + index,
      provenance,
      sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      recordingId: 'structure-annotations',
      startAt,
      endAt,
      eventAt: endAt,
      receivedAt: endAt,
      open,
      high,
      low,
      close,
      volume: 3,
    };
  });
  const replay = createMarketReplay({ observations, provenance, lookbackMs: 60 * minute });
  const chart = createChartForecastTracker();
  const structureTracker = createTechnicalStructureTracker();
  return selectCutoffs(observations).map(({ receivedAt }) => {
    const issue = chart.observe({ snapshot: replay.asOf(receivedAt), sourceId });
    const structure = structureTracker.observe(chart.getObservedPrices());
    const input = {
      issue,
      structure,
      pricePaths: createPricePathForecast(issue, structure),
      series: issue.series,
      provenance,
      asOf: receivedAt,
    };
    return {
      input,
      observedPrices: chart.getObservedPrices(),
      checkpoint: () => structureTracker.checkpoint(sourceId, provenance),
      frame: structure.timeframes.find((frame) => frame.intervalSeconds === 60),
      annotations: getStructureAnnotations(input).filter((item) => item.intervalSeconds === 60),
    };
  });
};

it.each([
  ['resistance', 'support', formation],
  ['support', 'resistance', formation.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c])],
])(
  'follows the original %s band through a break, %s acceptance and a close inside the band',
  (side, reverse, prices) => {
    const prefix = replayPrices(prices);
    const original = prefix[4].frame.levels.zones.find(
      (zone) => zone.side === side && zone.originalAnchor.time === start + 2 * minute,
    );
    const bandAt = (index) =>
      prefix[index].annotations.find(
        (row) => row.kind === 'price-zone' && row.entityId === original.id,
      );
    expect(bandAt(3)).toBeUndefined();
    expect(bandAt(4)).toMatchObject({
      detectedAt: original.detectedAt,
      entityVersion: original.entityVersion,
      geometry: {
        type: 'band',
        points: [
          { time: original.originalAnchor.time, lower: original.lower, upper: original.upper },
          { time: original.versionIssuedAt, lower: original.lower, upper: original.upper },
        ],
      },
      evidence: {
        originalAnchor: original.originalAnchor,
        currentRole: side,
        confirmationStatus: 'provisional',
      },
    });
    expect(bandAt(11).evidence.strength).toMatchObject({
      distinctTests: 3,
      assessment: 'deteriorating',
    });
    expect(bandAt(12)).toMatchObject({ state: 'broken', evidence: { currentRole: null } });
    expect(bandAt(13)).toMatchObject({
      state: 'role_reversed',
      evidence: { currentRole: reverse },
    });
    expect(bandAt(14)).toMatchObject({
      state: 'role_reversed',
      evidence: { currentRole: reverse, originalAnchor: original.originalAnchor },
    });
    const events = prefix[14].annotations.filter(
      (row) => row.kind === 'event-marker' && row.groupId === original.id,
    );
    for (const detector of prefix[14].frame.levels.zoneEvents.filter(
      (event) => event.zoneId === original.id,
    )) {
      expect(events.find((row) => row.entityId === detector.id)).toMatchObject({
        state: detector.type,
        geometry: { type: 'point', points: [{ time: detector.barEndAt, price: detector.close }] },
        detectedAt: detector.observedAt,
        links: { zoneId: original.id },
      });
    }
    const range = prefix[14].frame.levels.observedRange;
    expect(prefix[14].annotations.find((row) => row.kind === 'observed-range')).toMatchObject({
      basis: 'observed',
      availableAt: range.availableAt,
      geometry: {
        points: [
          { time: range.startAt, lower: range.lower, upper: range.upper },
          { time: range.endAt, lower: range.lower, upper: range.upper },
        ],
      },
    });
  },
);

it('draws the frozen detector bounds and fitted pivots on the first batched receipt', () => {
  const { input, frame, annotations } = replayPrices(formation, (rows) => [rows.at(-1)])[0];
  const bands = annotations.filter((row) => row.kind === 'price-zone');
  expect(bands.length).toBeGreaterThan(0);
  for (const zone of frame.levels.zones) {
    const band = bands.find((row) => row.entityId === zone.id);
    expect(band).toMatchObject({
      detectedAt: input.asOf,
      availableAt: input.asOf,
      evidence: {
        classification: zone.classification,
        confirmationStatus: zone.confirmationStatus,
        strength: zone.strength,
      },
      explanation: zone.classificationReason,
    });
    const pivotPoints = zone.pivotPoints
      .map(({ time, price }) => ({ time, price }))
      .sort((a, b) => a.time - b.time);
    expect(band.geometry.pivots).toEqual(pivotPoints);
    expect(band.geometry.points).toEqual([
      { time: pivotPoints[0].time, lower: zone.lower, upper: zone.upper },
      { time: input.asOf, lower: zone.lower, upper: zone.upper },
    ]);
    expect(pivotPoints[0].time).toBeLessThan(input.asOf);
  }
  expect(getStructureAnnotations({ ...input, asOf: input.asOf - 1 })).toEqual([]);
});

it('separates the swing extremum from its confirmation and anchors structural breaks to their source closes', () => {
  const prices = [
    100, 102, 104, 102, 100, 102, 105, 107, 105, 103, 105, 108, 110, 107, 105, 102,
  ].map((close) => [close, close + 0.5, close - 0.5, close]);
  const prefixes = replayPrices(prices);
  const pivotId = prefixes[2].frame.swings.pivots[0].id;
  const pivotAt = (i) => prefixes[i].annotations.find((row) => row.entityId === pivotId);
  expect(pivotAt(2)).toMatchObject({
    state: 'provisional',
    basis: 'observed',
    availableAt: start + 3 * minute,
    geometry: { points: [{ time: start + 2 * minute, price: 104.5 }] },
    evidence: { withinBarOrder: 'unknown' },
  });
  expect(pivotAt(4)).toMatchObject({
    state: 'confirmed',
    detectedAt: start + 5 * minute,
    availableAt: start + 5 * minute,
  });
  const latest = prefixes.at(-1);
  const signals = latest.annotations.filter((row) =>
    ['break-of-structure', 'change-of-character'].includes(row.state),
  );
  expect(signals.map((event) => event.state)).toEqual([
    'break-of-structure',
    'break-of-structure',
    'change-of-character',
  ]);
  expect(signals.at(-1)).toMatchObject({
    detectedAt: start + 16 * minute,
    geometry: { points: [{ time: start + 16 * minute, price: 102 }] },
    direction: 'bearish',
  });
  expect(
    latest.annotations.filter((row) => row.evidence.sequence).map((row) => row.evidence.sequence),
  ).toEqual(['HH', 'HL', 'HH']);
});

it('retains the issue clock of batched zone events and reads checkpoints that contain only the candle receipt', () => {
  const { input, frame, annotations, checkpoint, observedPrices } = replayPrices(
    formation,
    (rows) => [rows[4], rows.at(-1)],
  ).at(-1);
  const event = frame.levels.zoneEvents.find(
    (row) => row.type === 'touch' && row.barEndAt < input.asOf,
  );
  expect(frame.levels.zoneEventIssuedAt[frame.levels.zoneEvents.indexOf(event)]).toBe(input.asOf);
  const swing = annotations.find(
    (row) =>
      row.kind === 'swing-marker' &&
      row.evidence.confirmedAt < input.asOf &&
      row.evidence.confirmedAt !== null,
  );
  expect(swing).toMatchObject({
    availabilityBasis: 'structure-snapshot',
    availableAt: input.asOf,
    detectedAt: input.asOf,
  });
  expect(annotations.find((row) => row.entityId === event.id)).toMatchObject({
    detectedAt: input.asOf,
    availableAt: input.asOf,
    geometry: { points: [{ time: event.barEndAt, price: event.close }] },
  });
  const saved = checkpoint();
  const invalid = structuredClone(saved);
  invalid.zones.frames[60].events[0].decisionAt = input.asOf + 1;
  expect(() => createTechnicalStructureTracker([invalid])).toThrow('Invalid zone');
  for (const detectorFrame of Object.values(saved.zones.frames)) {
    for (const row of detectorFrame.events) delete row.decisionAt;
  }
  const restored = createTechnicalStructureTracker([saved]).observe(observedPrices);
  const legacy = getStructureAnnotations({ ...input, structure: restored });
  expect(legacy.find((row) => row.entityId === event.id)).toMatchObject({
    detectedAt: restored.decisionAt,
    availableAt: restored.decisionAt,
    geometry: { points: [{ time: event.barEndAt, price: event.close }] },
  });
  expect(getStructureAnnotations({ ...input, structure: restored, asOf: input.asOf - 1 })).toEqual(
    [],
  );
});

it('evaluates detector-fitted lines against the same confirmed source pivots and rejects later or foreign evidence', () => {
  const waves = Array.from(
    { length: 25 },
    (_, i) => 100 + i + [0, 2, 4, 2, 0, -2, -4, -2][i % 8],
  ).map((close) => [close, close + 0.5, close - 0.5, close]);
  const { input, frame, annotations } = replayPrices(waves).at(-1);
  for (const kind of ['trendline', 'channel']) {
    for (const role of ['support', 'resistance']) {
      const owner = (kind === 'channel' ? frame.swings.channel : frame.swings.trendlines)[role];
      const result = annotations.find((row) => row.kind === kind && row.part === role);
      expect(result.links.pivotIds).toEqual(owner.pivotIds);
      const anchors = owner.pivotIds.map((id) =>
        frame.swings.pivots.find((pivot) => pivot.id === id),
      );
      expect(result.geometry.points).toEqual(
        [anchors[0], anchors.at(-1)].map((pivot) => ({
          time: pivot.pivotAt,
          price: owner.anchorPrice + owner.slopePerBar * (pivot.barIndex - owner.anchorBarIndex),
        })),
      );
    }
  }
  expect(getStructureAnnotations({ ...input, asOf: input.issue.decisionAt - 1 })).toEqual([]);
  expect(
    getStructureAnnotations({
      ...input,
      structure: { ...input.structure, provenance: 'original-recording' },
    }),
  ).toEqual([]);
  expect(
    getStructureAnnotations({ ...input, series: { ...input.series, sourceId: 'other-source' } }),
  ).toEqual([]);
  const zone = frame.levels.zones[0];
  const future = { ...zone, versionIssuedAt: input.asOf + 1 };
  const foreign = { ...zone, source: { ...zone.source, instrument: 'ETH-USD' } };
  for (const invalid of [future, foreign]) {
    const structure = {
      ...input.structure,
      timeframes: [{ ...frame, levels: { ...frame.levels, zones: [invalid], retiredZones: [] } }],
    };
    expect(
      getStructureAnnotations({ ...input, structure }).filter((row) => row.kind === 'price-zone'),
    ).toEqual([]);
  }
});
