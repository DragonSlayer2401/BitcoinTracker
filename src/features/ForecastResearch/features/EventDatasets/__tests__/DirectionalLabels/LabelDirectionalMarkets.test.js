/** @jest-environment node */
import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { createTechnicalConfirmationTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/confirmation.utils';
import { createDirectionalFeatureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils';
import { analyzeMarketStructure } from '@/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils';
import { benchmarkMarketDecision } from '../../utils/directionalBenchmarks.utils';
import {
  directionalLabelPolicy,
  freezeDirectionalDecision,
  labelDirectionalDecision,
} from '../../utils/directionalLabels.utils';

const decisionAt = Date.UTC(2026, 8, 15, 12);
const provenance = 'synthetic-fixture';
const snapshotId = 'a'.repeat(64);
const reference = (second, price, override = {}) => ({
  kind: 'reference',
  sourceId: 'cf-brti',
  recordingId: 'fixture',
  instrument: 'BRTI',
  currency: 'USD',
  eventAt: decisionAt + second * 1000,
  receivedAt: decisionAt + second * 1000,
  price,
  id: 'index-' + second,
  provenance,
  ...override,
});
const at = (second) => decisionAt + second * 1000;
const history = Array.from({ length: 180 }, (_, i) => reference(i - 179, 821 + i));
const issue = (replay, cutoff = decisionAt, tracker = createTechnicalConfirmationTracker()) => {
  const snapshot = replay.asOf(cutoff);
  const confirmation = tracker.observe(snapshot);
  return freezeDirectionalDecision({ snapshot, snapshotId, confirmation });
};
const prepare = (observations) => {
  const replay = createMarketReplay({ observations, provenance });
  const decision = issue(replay);
  const asOf = at(1800);
  const label = (horizonSeconds = 15, overrides) =>
    labelDirectionalDecision({
      decision,
      replay,
      asOf,
      replayThroughAt: asOf,
      horizonSeconds,
      ...overrides,
    });
  return { replay, decision, label, asOf };
};
const endpointArchive = (replay, asOf, horizonSeconds = 15) => {
  const rows = benchmarkMarketDecision({
    replay,
    asOf,
    snapshot: replay.asOf(decisionAt),
    snapshotId,
  });
  const row = rows.find((entry) => entry.horizonSeconds === horizonSeconds);
  return { decisionAt, horizonSeconds, snapshotId, ...row.label };
};

it('reproduces the exact matured Phase 1 endpoint on every horizon and keeps the pre-issue anchor vintage', () => {
  const observations = [
    ...history,
    reference(0, 999, { id: 'late-amend', receivedAt: at(1), revision: 2 }),
    ...Array.from({ length: 900 }, (_, i) => reference(i + 1, i % 2 ? '1002' : '998')),
  ];
  const { replay, decision, label, asOf } = prepare(observations);
  expect(decision.anchor.price).toBe(1000);
  for (const horizon of directionalLabelPolicy.horizons) {
    const archive = endpointArchive(replay, asOf, horizon);
    const result = label(horizon, { archivedEndpoint: archive });
    expect(result).toMatchObject({
      reason: null,
      displacement: archive.displacement,
      direction: horizon === 15 ? 'down' : 'up',
      logReturn: archive.logReturn,
      magnitude: 2,
      revisionCutoff: at(horizon + 600),
      path: { status: 'complete', observedSeconds: horizon, maximumUpUsd: 2, maximumDownUsd: 2 },
    });
  }
  expect(label(15, { asOf: at(615) - 1 })).toMatchObject({
    endpoint: null,
    displacement: null,
    direction: null,
    reason: 'label_vintage_open',
    path: { status: 'censored', observedSeconds: null },
  });
  expect(() => label(20)).toThrow(/horizon/);
});

it('joins an independently verified frozen endpoint without inferring intervening path coverage', () => {
  const { replay, label, asOf } = prepare([reference(-2, '100'), reference(15, '100')]);
  const archivedEndpoint = endpointArchive(replay, asOf);
  expect(label(15, { replayThroughAt: at(614), archivedEndpoint })).toMatchObject({
    effectiveHorizonMs: 17_000,
    direction: 'neutral',
    displacement: 0,
    path: { reason: 'unverified_path_vintage', observedSeconds: null, maximumUpUsd: null },
  });
  for (const change of [
    { snapshotId: 'other' },
    { decisionAt: at(1) },
    { horizonSeconds: 30 },
    { revisionCutoff: at(616) },
    { effectiveHorizonMs: 15_000 },
    { displacement: 1 },
    { endpoint: { ...archivedEndpoint.endpoint, availableAt: at(616) } },
    { endpoint: { ...archivedEndpoint.endpoint, provenance: 'original-recording' } },
    { endpoint: { ...archivedEndpoint.endpoint, sourceId: 'coinbase-btc-usd' } },
  ])
    expect(() => label(15, { archivedEndpoint: { ...archivedEndpoint, ...change } })).toThrow();
  expect(() =>
    label(15, {
      archivedEndpoint: {
        ...archivedEndpoint,
        endpoint: { ...archivedEndpoint.endpoint, id: 'different-receipt' },
      },
    }),
  ).toThrow(/disagree/);
});

it('keeps reversal and continuation separate, proves a held event before a gap, and censors later first hits and excursions', () => {
  const prices = [
    995, 994, 995, 1006, 1007, 1006, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000,
  ];
  const future = prices.map((price, i) => reference(i + 1, price));
  const events = (row) =>
    row.events.filter(
      (event) => event.intervalSeconds === 5 && ['continuation', 'reversal'].includes(event.type),
    );
  const full = prepare([...history, ...future]).label();
  expect(events(full)).toEqual([
    expect.objectContaining({
      type: 'continuation',
      side: 'bullish',
      occurred: true,
      timeToEventMs: 6000,
    }),
    expect.objectContaining({
      type: 'reversal',
      side: 'bearish',
      occurred: true,
      timeToEventMs: 3000,
    }),
  ]);
  const partial = prepare([
    ...history,
    ...future,
    reference(5, 900, { id: 'conflicting' }),
  ]).label();
  expect(events(partial)).toEqual([
    expect.objectContaining({
      type: 'continuation',
      occurred: null,
      reason: 'missing_path_second',
      censoring: 'right',
      lastContinuousAt: at(4),
    }),
    expect.objectContaining({ type: 'reversal', occurred: true, eventAt: at(3) }),
  ]);
  expect(partial).toMatchObject({
    direction: 'neutral',
    path: {
      observedSeconds: 14,
      firstMissingAt: at(5),
      maximumUpUsd: null,
      maximumDownUsd: null,
    },
  });
});

it('retains the interval of a later witnessed hold following a gap, with separate price and receipt times', () => {
  const future = [
    1000, 1000, 1000, 1006, 1008, 1006, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000,
  ].map((price, i) => reference(i + 1, price, i === 3 ? { receivedAt: at(20) } : {}));
  const select = (rows) =>
    prepare([...history, ...rows])
      .label()
      .events.find((e) => e.intervalSeconds === 5 && e.type === 'continuation');
  expect(select(future)).toMatchObject({
    occurred: true,
    eventAt: at(6),
    inputAvailableAt: at(20),
  });
  expect(select(future.slice(1))).toMatchObject({
    occurred: null,
    eventAt: null,
    timeToEventMs: null,
    censoring: 'interval',
    lastContinuousAt: at(0),
    firstHitByAt: at(6),
    inputAvailableAt: at(20),
  });
});

it('withholds stale and cross-instrument anchors and rejects unsupported chart series', () => {
  const replay = createMarketReplay({
    observations: [
      reference(-6, 100),
      reference(15, 104),
      {
        ...reference(0, 999),
        sourceId: 'coinbase-btc-usd',
        instrument: 'BTC-USD',
        kind: 'trade',
        tradeId: '1',
        size: 1,
        side: 'buy',
      },
    ],
    provenance,
  });
  const snapshot = replay.asOf(decisionAt);
  expect(snapshot.anchor.sourceId).toBe('coinbase-btc-usd');
  const decision = issue(replay);
  expect(
    labelDirectionalDecision({
      decision,
      horizonSeconds: 15,
      replay,
      asOf: at(615),
      replayThroughAt: at(615),
    }),
  ).toMatchObject({
    reason: 'stale_price',
    displacement: null,
    direction: null,
    endpoint: { price: 104 },
  });
  const confirmation = createTechnicalConfirmationTracker({
    sourceId: 'coinbase-btc-usd',
    construction: 'native-minutes',
  }).observe(snapshot);
  expect(() => freezeDirectionalDecision({ snapshot, snapshotId, confirmation })).toThrow(/BRTI/);
});

it('freezes the nearest active zones and counts breakouts only after three strict outside observations', () => {
  const cyclic = Array.from({ length: 360 }, (_, i) =>
    reference(i - 359, 100 + 10 * Math.sin(((i - 359 + 1.25) * 2 * Math.PI) / 47)),
  );
  const { resistance, support } = prepare(cyclic).decision.frames.find(
    (frame) => frame.intervalSeconds === 5,
  );
  const above = resistance.price + 1;
  const below = support.price - 1;
  const future = [
    above,
    above,
    resistance.price,
    above,
    above,
    above,
    below,
    below,
    support.price,
    below,
    below,
    below,
    100,
    100,
    100,
  ].map((price, i) => reference(i + 1, price));
  const result = prepare([...cyclic, ...future]).label();
  expect(
    result.events.find((event) => event.type === 'breakout' && event.intervalSeconds === 5),
  ).toMatchObject({
    id: resistance.id,
    level: resistance.upper,
    occurred: true,
    timeToEventMs: 6000,
  });
  expect(
    result.events.find((event) => event.type === 'breakdown' && event.intervalSeconds === 5),
  ).toMatchObject({ id: support.id, level: support.lower, occurred: true, timeToEventMs: 12_000 });
});

it.each([1, -1])(
  'separates the issued objectives, first barrier, ordered completion and later failure for a mirrored doji (%i)',
  (sign) => {
    const closes = [200, 201, 202, 203, 204, 205, 208, 205];
    const observations = closes.flatMap((close, index) =>
      Array.from({ length: 60 }, (_, i) =>
        reference(
          (index - 6) * 60 + 1 + i,
          205 + sign * (close - 205 + (i === 58 ? 1 : i === 57 ? -1 : 0)),
        ),
      ),
    );
    const replay = createMarketReplay({ observations, provenance });
    const tracker = createTechnicalConfirmationTracker();
    const [decision, next, last] = [0, 60, 120].map((s) => issue(replay, at(s), tracker));
    const formation = decision.formations.find(
      (item) => item.intervalSeconds === 60 && item.type === 'doji',
    );
    const label = (horizonSeconds, futureDecisions) =>
      labelDirectionalDecision({
        decision,
        horizonSeconds,
        replay,
        replayThroughAt: at(720),
        asOf: at(720),
        futureDecisions,
      });
    const result = label(120, [next, last]);
    const events = result.events.filter((entry) => entry.id === formation.id);
    const side = sign > 0 ? 'bullish' : 'bearish';
    // The three-minute forecast selects the 60s chart. Every projected opportunity
    // must match the identity, side and deadline the independent outcome join uses.
    const features = createDirectionalFeatureTracker()
      .observe(replay.asOf(decisionAt), snapshotId)
      .forHorizon(180);
    const labels = labelDirectionalDecision({
      decision,
      horizonSeconds: 180,
      replay,
      asOf: at(780),
      replayThroughAt: at(780),
      futureDecisions: [next, last],
    });
    const targets = labels.events
      .filter((event) => event.intervalSeconds === 60 && event.status !== 'ineligible')
      .map(({ type, id, intervalSeconds, side, level, deadline }) => ({
        type,
        id,
        intervalSeconds,
        side,
        level: level ?? null,
        deadline: deadline ?? at(180),
      }));
    expect(features.eventOpportunities).toEqual(targets);
    expect(
      features.eventOpportunities
        .filter((event) => event.id === formation.id && event.type === 'objectiveTouch')
        .map((event) => event.side),
    ).toEqual(['bullish', 'bearish']);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'objectiveTouch', side, occurred: true, eventAt: at(1) }),
        expect.objectContaining({ type: 'objectiveHold', side, occurred: false }),
        expect.objectContaining({
          type: 'invalidationTouch',
          side,
          occurred: true,
          eventAt: at(118),
        }),
        expect.objectContaining({
          type: 'formationCompletion',
          occurred: true,
          eventAt: at(60),
          barEndAt: at(60),
        }),
        expect.objectContaining({
          type: 'formationFailed',
          occurred: true,
          eventAt: at(120),
          transitionReason: 'close_returned_across_break',
        }),
        expect.objectContaining({
          type: 'formationExpired',
          occurred: false,
          competingState: 'failed',
        }),
        expect.objectContaining({
          type: 'geometryFormed',
          occurred: null,
          reason: 'state_not_at_risk',
        }),
      ]),
    );
    expect(result.formations.find((entry) => entry.id === formation.id).scenarios).toContainEqual({
      side,
      firstBarrier: 'objective',
      firstBarrierAt: at(1),
      deadline: at(120),
      favorableExcursionUsd: 4,
      adverseExcursionUsd: 1,
    });
    expect(
      label(120, [last]).events.find((e) => e.type === 'formationFailed' && e.id === formation.id),
    ).toMatchObject({ occurred: null, reason: 'missing_lifecycle_visit' });
    expect(
      label(15, [next]).events.find(
        (e) => e.type === 'formationCompletion' && e.id === formation.id,
      ),
    ).toMatchObject({ occurred: null, reason: 'between_lifecycle_visits' });
  },
);

it.each(['formed', 'invalidated'])(
  'tracks an emerging compression into the later %s state without changing its pre-issued geometry',
  (outcome) => {
    const ranges = [...Array(6).fill(5), ...Array(5).fill(1)];
    const observations = ranges.flatMap((radius, index) =>
      Array.from({ length: 60 }, (_, i) =>
        reference(
          (index - 9) * 60 + 1 + i,
          100 +
            (i === 58 ? radius : i === 57 ? -radius : 0) +
            (outcome === 'invalidated' && index >= 9 ? 10 : 0),
        ),
      ),
    );
    const replay = createMarketReplay({ observations, provenance });
    const tracker = createTechnicalConfirmationTracker();
    const [decision, ...futureDecisions] = [0, 60, 120].map((s) => issue(replay, at(s), tracker));
    const formation = decision.formations.find(
      (entry) => entry.intervalSeconds === 60 && entry.type === 'range-compression',
    );
    expect(formation).toMatchObject({ state: 'emerging', levels: { upper: 101, lower: 99 } });
    const label = labelDirectionalDecision({
      decision,
      horizonSeconds: 120,
      asOf: at(720),
      futureDecisions,
    });
    const event = (type) =>
      label.events.find((entry) => entry.id === formation.id && entry.type === type);
    expect(event('geometryFormed')).toMatchObject(
      outcome === 'formed'
        ? { occurred: true, eventAt: at(120) }
        : { occurred: false, competingState: 'invalidated' },
    );
    expect(event('formationInvalidated')).toMatchObject(
      outcome === 'formed'
        ? { occurred: false }
        : { occurred: true, eventAt: at(60), transitionReason: 'break_before_formation' },
    );
  },
);

it('omits contract metadata at every projection level and resists later chart mutations', () => {
  const replay = createMarketReplay({ observations: history, provenance });
  const snapshot = replay.asOf(decisionAt);
  const confirmation = createTechnicalConfirmationTracker().observe(snapshot);
  const structure = analyzeMarketStructure(snapshot);
  const inject = (value) =>
    Array.isArray(value)
      ? value.map(inject)
      : value && typeof value === 'object'
        ? {
            ...Object.fromEntries(
              Object.entries(value).map(([key, child]) => [key, inject(child)]),
            ),
            strike: 123456,
            sideNow: 'YES',
            settlementProbability: 0.9,
            marketTicker: 'forbidden',
          }
        : value;
  const original = freezeDirectionalDecision({ snapshot, snapshotId, confirmation, structure });
  const changed = freezeDirectionalDecision({
    snapshot: inject(snapshot),
    snapshotId,
    confirmation: inject(confirmation),
    structure: inject(structure),
  });
  expect(changed).toEqual(original);
  expect(Object.isFrozen(original.frames[0])).toBe(true);
  expect(JSON.stringify(original)).not.toContain('forbidden');
});

it.each([
  [1, 'objective'],
  [5, 'censored'],
])(
  'orders a fixed objective reached at second %i against a converging projected invalidation edge',
  (hitSecond, firstBarrier) => {
    const path = Array.from({ length: 15 }, (_, i) =>
      reference(i + 1, i + 1 >= hitSecond ? 1005 : 1000 + (i + 1) * 0.9),
    );
    const { decision, label } = prepare([...history, ...path]);
    const scenario = {
      id: 'ascending-triangle',
      intervalSeconds: 60,
      type: 'ascending-triangle',
      bias: 'bullish',
      state: 'formed',
      expiresAt: at(60),
      geometryEndAt: decisionAt,
      transitions: [],
      levels: { upper: 1003, lower: 999 },
      levelSlopes: { upper: 0, lower: 60 },
      objectives: { bullish: 1005, bearish: null },
    };
    const result = label(15, { decision: { ...decision, formations: [scenario] } });
    expect(result.formations[0].scenarios[0]).toMatchObject({
      firstBarrier,
      firstBarrierAt: firstBarrier === 'objective' ? at(1) : null,
    });
  },
);
