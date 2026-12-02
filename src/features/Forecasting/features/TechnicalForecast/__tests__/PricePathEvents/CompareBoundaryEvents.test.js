import {
  evaluatePricePathEvents,
  measurePriceExcursion,
  scoreObservedBoundaryEvents,
} from '../../utils/pricePathEvents.utils';
import { prepareChartPriceInput } from '../../utils/chartPriceInput.utils';

const minute = 60_000;
const start = Date.UTC(2026, 9, 10);
const series = {
  sourceId: 'coinbase-btc-usd',
  construction: 'native-minutes',
  instrument: 'BTC-USD',
  currency: 'USD',
};
const elapsed = (pairs) =>
  pairs.map(([minutes, price]) => ({ elapsedMs: minutes * minute, price }));
const returned = elapsed([
  [0, 98],
  [1, 104],
  [2, 106],
  [3, 98],
  [4, 101],
  [5, 98],
]);
const sustained = elapsed([
  [0, 98],
  [1, 98],
  [2, 104],
  [3, 106],
  [4, 104],
  [5, 98],
]);
const fixture = (mirror = false, decisionAt = start) => {
  const flip = (price) => (mirror ? 200 - price : price);
  const boundary = {
    id: 'zone-1',
    version: 4,
    role: mirror ? 'support' : 'resistance',
    lower: 99,
    upper: 101,
    intervalSeconds: 60,
    atr: 4,
    availableAt: start,
  };
  const paths = [returned, sustained].map((points, i) => ({
    id: i ? 'later' : 'early',
    kind: i ? 'continuation' : 'false_break',
    points: points.map((p) => ({ ...p, price: flip(p.price) })),
  }));
  return {
    id: 'forecast-1',
    status: 'available',
    decisionAt,
    provenance: 'original-recording',
    resolutionMs: minute,
    anchor: { price: flip(98), eventAt: decisionAt, availableAt: decisionAt },
    series,
    boundaries: [boundary],
    paths,
    observedRange: { lower: mirror ? 97 : 96, upper: mirror ? 104 : 103 },
  };
};

it.each([false, true])(
  'distinguishes mirrored paths with identical endpoints (support mirror %s)',
  (mirror) => {
    const issue = fixture(mirror);
    const report = evaluatePricePathEvents(issue, { horizonMs: 5 * minute });
    const [
      {
        paths: [early, later],
        timing,
      },
    ] = report.boundaries;
    expect(report).toMatchObject({
      status: 'available',
      probabilities: null,
      probabilityReason: 'no_validated_event_model',
    });
    expect(early).toMatchObject({
      firstTouchMs: 10_000,
      closingBreakMs: minute,
      sustainedBreakMs: 2 * minute,
      reclaimMs: 3 * minute,
      failedBreakDurationMs: 2 * minute,
      maxCloseDisplacement: 5,
      maxCloseDisplacementAtr: 1.25,
    });
    expect(later).toMatchObject({
      firstTouchMs: minute + 10_000,
      closingBreakMs: 2 * minute,
      sustainedBreakMs: 3 * minute,
      reclaimMs: 5 * minute,
      failedBreakDurationMs: 3 * minute,
    });
    expect(early.excursion.firstBeyondMs).toBe(30_000);
    expect(early.excursion.firstReturnMs).toBe(157_500);
    expect(later.excursion.durationBeyondMs).toBeGreaterThan(early.excursion.durationBeyondMs);
    expect(early.returnToRangeMs).toBe(142_500);
    expect(later.returnToRangeMs).toBe(250_000);
    expect(timing.closingBreakMs).toEqual({ earliestMs: minute, latestMs: 2 * minute });
  },
);

it('distinguishes a wick-like excursion, retest holding on a close, and a later reclaimed break', () => {
  const issue = fixture();
  issue.paths = [
    {
      id: 'wiggle',
      points: elapsed([
        [0, 98],
        [0.5, 104],
        [1, 98],
        [2, 105],
        [2.5, 100],
        [3, 103],
        [4, 99],
      ]),
    },
  ];
  const [row] = evaluatePricePathEvents(issue, { horizonMs: 4 * minute }).boundaries[0].paths;
  expect(row.excursion.episodes).toHaveLength(3);
  expect(row).toMatchObject({
    firstTouchMs: 5000,
    closingBreakMs: 2 * minute,
    heldRetestMs: 3 * minute,
    sustainedBreakMs: 3 * minute,
    reclaimMs: 4 * minute,
  });
  const [early] = evaluatePricePathEvents(issue, { horizonMs: minute }).boundaries[0].paths;
  expect(early.closingBreakMs).toBeNull();
  expect(early.rejectionMs).toBe(minute);
  expect(row.firstRetestMs).toBe(2 * minute + 24_000);
  expect(early.excursion.maxDisplacement).toBe(3);
});

it('aligns closes to UTC, clips a final partial candle and labels horizons below input resolution', () => {
  const issue = fixture(false, start + 15_000);
  const original = JSON.stringify(issue);
  const [result] = evaluatePricePathEvents(issue, { horizonMs: 65_000 }).boundaries[0].paths;
  expect(result).toMatchObject({
    closingBreakMs: 45_000,
    sustainedBreakMs: null,
    eligibleCloses: 1,
  });
  expect(result.excursion.episodes.at(-1)).toMatchObject({ endMs: 65_000, recovered: false });
  expect(JSON.stringify(issue)).toBe(original);
  expect(evaluatePricePathEvents(issue, { horizonMs: 30_000 }).reason).toBe(
    'below_source_resolution',
  );
  expect(evaluatePricePathEvents(issue, { horizonMs: 900_001 }).reason).toBe('unsupported_horizon');
  expect(
    evaluatePricePathEvents({ ...issue, status: 'unavailable', reason: 'missing_data' }).reason,
  ).toBe('missing_data');
});

it('measures strict target occupancy, including initial adverse positions and a return stopping on equality', () => {
  const path = {
    points: elapsed([
      [0, 103],
      [1, 100],
      [2, 100],
      [3, 102],
      [4, 100],
    ]),
  };
  const report = measurePriceExcursion(path, 100, 'above', 4 * minute);
  expect(report).toMatchObject({
    startsBeyond: true,
    endsBeyond: false,
    firstBeyondMs: 0,
    firstReturnMs: minute,
    durationBeyondMs: 3 * minute,
    longestBeyondMs: 2 * minute,
    maxDisplacement: 3,
  });
  expect(report.episodes).toEqual([
    { startMs: 0, endMs: minute, recovered: true },
    { startMs: 2 * minute, endMs: 4 * minute, recovered: true },
  ]);
  expect(measurePriceExcursion(path, 100, 'below', 4 * minute).episodes).toEqual([]);
  expect(measurePriceExcursion(path, 100, 'above', 5 * minute)).toBeNull();
});

const observed = (rows, asOf = start + rows.length * minute + 550) => {
  const candles = rows.map(([open, high, low, close], i) => ({
    time: start + i * minute,
    open,
    high,
    low,
    close,
    volume: 12,
  }));
  return prepareChartPriceInput({
    sourceId: series.sourceId,
    candles,
    asOf,
    candlesAvailableAt: asOf,
  }).snapshot;
};

it.each([false, true])(
  'treats realized wick timing as interval-censored and ambiguous intrabar order (%s)',
  (mirror) => {
    const issue = fixture(mirror);
    const transform = (rows) =>
      mirror ? rows.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c]) : rows;
    const rows = transform([
      [98, 104, 97, 103],
      [104, 107, 100, 105],
      [105, 106, 98, 100],
    ]);
    const score = (n) =>
      scoreObservedBoundaryEvents(issue, issue.boundaries[0], observed(rows.slice(0, n)), {
        horizonMs: n * minute,
      });
    const first = score(1);
    expect(first.status).toBe('scored');
    expect(first.events).toMatchObject({
      touch: true,
      firstTouch: { fromMs: 0, toMs: minute },
      closingBreak: true,
      closingBreakMs: minute,
      sustainedBreakMs: null,
      excursion: {
        firstReturn: null,
        recovery: 'ambiguous_intrabar_order',
        barOccupancyBoundsMs: { minimum: 0, maximum: minute },
      },
    });
    expect(score(3).events).toMatchObject({
      sustainedBreakMs: 2 * minute,
      heldRetestMs: 2 * minute,
      reclaimMs: 3 * minute,
      excursion: { firstReturn: { fromMs: 0, toMs: 2 * minute }, recovery: 'observed' },
    });
  },
);

it('censors unresolved labels on a gap, wrong provenance or a horizon bisecting a candle', () => {
  const issue = fixture(),
    boundary = issue.boundaries[0];
  const snap = observed([
    [98, 101, 97, 99],
    [99, 102, 98, 101],
    [101, 105, 100, 104],
  ]);
  const stale = { ...issue, anchor: { price: 100, eventAt: start - 1000, availableAt: start } };
  expect(scoreObservedBoundaryEvents(stale, boundary, snap, { horizonMs: minute }).reason).toBe(
    'missing_price_at_issue',
  );
  const first = snap.bars[60][0];
  const prior = {
    ...first,
    startAt: start - minute,
    endAt: start,
    firstEventAt: start,
    lastEventAt: start,
    open: 103,
    high: 103,
    low: 103,
    close: 103,
  };
  const withStart = { ...snap, bars: { ...snap.bars, 60: [prior, ...snap.bars[60]] } };
  expect(
    scoreObservedBoundaryEvents(stale, boundary, withStart, { horizonMs: minute }),
  ).toMatchObject({
    status: 'scored',
    observedStartPrice: 103,
    events: { firstTouch: { fromMs: 0, toMs: minute } },
  });
  expect(
    scoreObservedBoundaryEvents(issue, boundary, snap, { horizonMs: 2 * minute + 1 }).reason,
  ).toBe('partial_endpoint_candle');
  expect(
    scoreObservedBoundaryEvents(
      issue,
      boundary,
      { ...snap, provenance: 'synthetic-fixture' },
      { horizonMs: minute },
    ).reason,
  ).toBe('source_mismatch');
  expect(
    scoreObservedBoundaryEvents(issue, { ...boundary, upper: 111 }, snap, { horizonMs: minute })
      .reason,
  ).toBe('boundary_not_known_at_issue');
  const future = snap.bars[60][1];
  const withLate = {
    ...snap,
    bars: {
      ...snap.bars,
      60: snap.bars[60].map((bar) =>
        bar === future ? { ...bar, availableAt: snap.decisionAt + 1 } : bar,
      ),
    },
  };
  expect(
    scoreObservedBoundaryEvents(issue, boundary, withLate, { horizonMs: 3 * minute }),
  ).toMatchObject({ status: 'censored', reason: 'incomplete_price_history', events: null });
});
