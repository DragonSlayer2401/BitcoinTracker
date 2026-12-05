/** @jest-environment node */
import { IDBFactory } from 'fake-indexeddb';
import { openBrowserStructureStore } from '../../utils/browserStructureStore.utils';
import { createTechnicalStructureTracker } from '../../utils/technicalStructure.utils';
import { createChartPriceInput } from '../../utils/chartPriceInput.utils';
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils.js';

const minute = 60_000;
const start = Date.UTC(2026, 11, 1, 6);
const sourceId = 'coinbase-btc-usd';
const provenance = 'original-recording';
const spot = (count) =>
  Array.from({ length: count }, (_, i) => {
    const open = 100 + (i % 8 < 4 ? i % 4 : 4 - (i % 4));
    return {
      time: start + i * minute,
      open,
      close: open + 0.25,
      low: open - 1,
      high: open + 1,
      volume: 2,
    };
  });
const observeSpot = (session, tracker, count, lateMs = 250) => {
  const now = start + count * minute + lateMs;
  const sample = session({ now, marketData: { candles: spot(count), candlesAvailableAt: now } });
  const evidence = tracker.observe(session.getObservedPrices());
  return { sample, evidence };
};

it('restores technical structure without changing the price forecast and keeps the newest checkpoint across tabs', async () => {
  const live = createLiveChartSession();
  const tracker = createTechnicalStructureTracker();
  for (let i = 8; i <= 22; i++) observeSpot(live, tracker, i);
  const original = observeSpot(live, tracker, 23);
  const frameOf = (evidence) => evidence.timeframes.find((frame) => frame.intervalSeconds === 60);
  const originalFrame = frameOf(original.evidence);
  expect(originalFrame.levels.zones.length).toBeGreaterThan(0);
  const originalBytes = JSON.stringify(original.evidence);
  const checkpoint = tracker.checkpoint(sourceId, provenance);
  expect(() =>
    createTechnicalStructureTracker([JSON.parse(JSON.stringify(checkpoint))]),
  ).not.toThrow();

  const db = new IDBFactory();
  const tab = await openBrowserStructureStore(db);
  await tab.save(checkpoint);
  const reopened = await openBrowserStructureStore(db);
  const recovered = createTechnicalStructureTracker(await reopened.read());
  const freshPriceSession = createLiveChartSession();
  expect(observeSpot(freshPriceSession, recovered, 20).evidence).toBeNull();
  expect(observeSpot(freshPriceSession, recovered, 23).evidence).toEqual(original.evidence);
  const duringMinute = observeSpot(live, tracker, 23, 500);
  expect(duringMinute.evidence).toBe(original.evidence);
  expect(observeSpot(freshPriceSession, recovered, 23, 500).evidence).toEqual(
    duringMinute.evidence,
  );
  const idleRestore = createTechnicalStructureTracker([tracker.checkpoint(sourceId, provenance)]);
  expect(idleRestore.observe(live.getObservedPrices())).toEqual(original.evidence);
  const beforeReload = observeSpot(live, tracker, 24);
  const afterReload = observeSpot(freshPriceSession, recovered, 24);
  expect(afterReload.evidence).toEqual(beforeReload.evidence);
  // Prices go through a normal cold observer on reload. The structure checkpoint
  // cannot inject prices or receipts into an existing forecast/model contract.
  const cold = createLiveChartSession();
  observeSpot(cold, createTechnicalStructureTracker(), 20);
  observeSpot(cold, createTechnicalStructureTracker(), 23);
  observeSpot(cold, createTechnicalStructureTracker(), 23, 500);
  expect(afterReload.sample.issue).toEqual(
    observeSpot(cold, createTechnicalStructureTracker(), 24).sample.issue,
  );

  const next = recovered.checkpoint(sourceId, provenance);
  await Promise.all([reopened.save(next), tab.save(checkpoint)]);
  expect((await reopened.read())[0].decisionAt).toBe(next.decisionAt);
  const synthetic = { ...next, provenance: 'synthetic-fixture' };
  const parallelWrite = tab.save(synthetic);
  tab.close();
  await parallelWrite;
  expect((await reopened.read()).map((entry) => entry.provenance).sort()).toEqual([
    'original-recording',
    'synthetic-fixture',
  ]);
  expect(JSON.stringify(original.evidence)).toBe(originalBytes);
  expect(() => createTechnicalStructureTracker([{ ...next, sourceId: 'other-market' }])).toThrow();
  const fields = JSON.parse(next.zones.identity);
  fields[1] += minute;
  const wrongIdentity = JSON.stringify(fields);
  expect(() =>
    createTechnicalStructureTracker([
      {
        ...next,
        zones: { ...next.zones, identity: wrongIdentity },
        patterns: { ...next.patterns, identity: wrongIdentity },
      },
    ]),
  ).toThrow();
  reopened.close();
});

it('protects a restored source on an empty startup poll and withdraws a genuinely disputed last close', () => {
  const cutoff = start + minute + 250;
  const [candle] = spot(1);
  const prepare = (asOf, candles) =>
    createChartPriceInput(minute * 60)({
      asOf,
      sourceId,
      candles,
      candlesAvailableAt: asOf,
    });
  const tracker = createTechnicalStructureTracker();
  const original = tracker.observe(prepare(cutoff, [candle]));
  const frame = (issue) => issue.timeframes.find((item) => item.intervalSeconds === 60);
  expect(frame(original).levels.observedRange).toMatchObject({ barCount: 1 });
  const saved = tracker.checkpoint(sourceId, provenance);
  const resumed = createTechnicalStructureTracker([saved]);
  expect(resumed.observe(prepare(cutoff + 100, []))).toBeNull();
  expect(resumed.checkpoint(sourceId, provenance)).toEqual(saved);
  const disputed = resumed.observe(
    prepare(cutoff + 200, [candle, { ...candle, high: candle.high + 1 }]),
  );
  expect(disputed.priceInputReason).toBe('missing_chart_bars');
  expect(frame(disputed).levels.observedRange).toBeNull();
  expect(frame(original).levels.observedRange).toMatchObject({ barCount: 1 });
});

it('can describe independently received same-source history before the first live close', () => {
  const asOf = start + 30 * minute;
  const cold = createChartPriceInput(60 * minute)({ sourceId, candles: [], asOf });
  const tracker = createTechnicalStructureTracker();
  const batch = { sourceId, minutes: spot(30), receivedAt: asOf, availableAt: asOf };
  expect(tracker.observe(cold, { [sourceId]: { ...batch, availableAt: asOf + 1 } })).toBeNull();
  const evidence = tracker.observe(cold, { [sourceId]: batch });
  expect(evidence.priceInputReason).toBe('missing_chart_bars');
  expect(
    evidence.timeframes.find((frame) => frame.intervalSeconds === 60).levels.observedRange,
  ).toMatchObject({ barCount: 30, startAt: start, endAt: asOf, availableAt: asOf });
});

it('rebuilds legacy bands and dependent patterns from checkpoint prices at the saved cutoff', () => {
  const live = createLiveChartSession();
  const tracker = createTechnicalStructureTracker();
  for (let count = 8; count <= 23; count++) observeSpot(live, tracker, count);
  const saved = tracker.checkpoint(sourceId, provenance);
  const legacy = JSON.parse(JSON.stringify(saved));
  legacy.zones.schemaVersion = 'structure-zone-session-v1';
  for (const { zone } of legacy.zones.frames[60].states) {
    zone.lower = 1;
    zone.upper = 1000;
    delete zone.pivotPoints;
  }
  const archive = JSON.stringify(legacy);
  const restored = createTechnicalStructureTracker([legacy]);
  const updated = restored.observe(live.getObservedPrices());
  const zones = updated.timeframes.find((frame) => frame.intervalSeconds === 60).levels.zones;
  expect(updated.decisionAt).toBe(saved.zones.decisionAt);
  expect(zones.length).toBeGreaterThan(0);
  expect(zones.every((zone) => zone.lower > 90 && zone.upper < 110)).toBe(true);
  const next = restored.checkpoint(sourceId, provenance);
  expect(next.zones.schemaVersion).toBe('structure-zone-session-v2');
  expect(next.history).toEqual(saved.history);
  expect(createTechnicalStructureTracker([next]).observe(live.getObservedPrices())).toEqual(
    updated,
  );
  expect(JSON.stringify(legacy)).toBe(archive);
});
