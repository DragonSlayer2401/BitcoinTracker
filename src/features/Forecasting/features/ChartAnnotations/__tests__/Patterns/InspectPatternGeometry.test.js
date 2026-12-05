import { createChartForecastTracker } from '../../../TechnicalForecast/utils/chartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';
import {
  candleAt,
  minute,
  minuteCandles,
  priceReplay,
} from '../../../TechnicalForecast/__tests__/ChartForecast/helpers/chartPrices';
import { createMarketChartAnnotations } from '../../utils/marketChartAnnotations.utils';

const workflow = (candles) => {
  const replay = priceReplay(candles);
  const tracker = createChartForecastTracker({ captureAnnotations: true });
  const structureTracker = createTechnicalStructureTracker();
  const observe = (time, overrides = {}) => {
    const snapshot = replay.asOf(time);
    const issue = tracker.observe({ snapshot, sourceId: 'coinbase-btc-usd', ...overrides });
    const chartEvidence = tracker.getAnnotationEvidence();
    const structure = structureTracker.observe(tracker.getObservedPrices());
    const annotations = createMarketChartAnnotations({
      issue,
      structure,
      chartEvidence,
    }).annotations;
    return { issue, chartEvidence, structure, annotations };
  };
  return { observe, tracker };
};

it('draws the measured flagpole and both detector rails on their original candle coordinates', () => {
  const candles = minuteCandles(
    Array.from({ length: 22 }, (_, i) => {
      const step = i - 4,
        fraction = Math.abs((step % 6) - 3) / 3;
      return candleAt(step < 0 ? 120 + step * 10 : 110 - 0.3 * step + 10 * fraction, 0.1);
    }),
  );
  const { observe } = workflow(candles);
  const cold = observe(candles.at(-1).receivedAt);
  const flag = cold.chartEvidence.timeframes
    .find((f) => f.intervalSeconds === 60)
    .formations.find((r) => r.type === 'bull-flag');
  expect(flag).toBeDefined();
  const rows = cold.annotations.filter((row) => row.links?.chartPatternId === flag.id);
  const structureId = rows[0].links.structurePatternId;
  expect(JSON.parse(flag.id)[0]).toBe('chart-patterns-v1');
  expect(JSON.parse(structureId)[0]).toBe('chart-patterns-v2');
  const revisedStructure = {
    ...cold.structure,
    timeframes: cold.structure.timeframes.map((frame) => ({
      ...frame,
      formations: frame.formations.map((record) =>
        record.id === structureId
          ? {
              ...record,
              version: record.version + 1,
              levels: { ...record.levels, upper: record.levels.upper + 0.25 },
            }
          : record,
      ),
    })),
  };
  const distinct = createMarketChartAnnotations({
    issue: cold.issue,
    chartEvidence: cold.chartEvidence,
    structure: revisedStructure,
  }).annotations.filter(
    (row) =>
      row.part === 'upper' &&
      (row.links?.chartPatternId === flag.id || row.links?.structurePatternId === structureId),
  );
  expect(new Set(distinct.map((row) => row.id)).size).toBe(2);
  expect(new Set(distinct.map((row) => row.geometry.points.at(-1).price)).size).toBe(2);
  expect(rows.filter((row) => row.part === 'flagpole')).toHaveLength(1);
  expect(rows.find((row) => row.part === 'flagpole')).toMatchObject({
    basis: 'observed',
    detectedAt: cold.issue.decisionAt,
    geometry: {
      points: [
        { time: candles[0].endAt, price: candles[0].close },
        { time: candles[4].endAt, price: candles[4].close },
      ],
    },
  });
  for (const edge of ['upper', 'lower']) {
    const rail = rows.find((row) => row.part === edge);
    expect(rail.geometry.points.at(-1)).toEqual({
      time: flag.geometryEndAt - minute,
      price: flag.levels[edge],
    });
    expect(rail.geometry.points[0].time).toBe(candles[4].startAt);
    expect(rail.geometry.points[0].price).toBeCloseTo(
      edge === 'upper' ? candles[4].high : 110 - 0.1,
    );
  }
  const envelope = rows.find((row) => row.kind === 'pattern-channel').geometry.points;
  expect(envelope.map((p) => p.time)).toEqual([candles[4].startAt, flag.geometryEndAt - minute]);
  expect(envelope.at(-1)).toMatchObject({ lower: flag.levels.lower, upper: flag.levels.upper });
  expect(rows.find((row) => row.kind === 'price-objective')).toMatchObject({
    basis: 'projected',
    geometry: { points: [{ time: flag.geometryIssuedAt, price: flag.objectives.bullish }] },
  });
  const later = observe(cold.issue.decisionAt + 10);
  expect(
    later.annotations.find((row) => row.id === rows.find((row) => row.part === 'flagpole').id)
      ?.availableAt,
  ).toBe(cold.issue.decisionAt);
});

it('preserves developing and confirmed reversal identity and marks the later actual closing break', () => {
  const candles = minuteCandles(
    [90, 92, 94, 96, 98, 100, 97, 94, 91, 94, 97, 100, 97, 94, 89, 96].map((p) => candleAt(p)),
  );
  const { observe } = workflow(candles);
  const results = candles.map((row) => observe(row.receivedAt));
  const rows = (index) =>
    results[index].annotations.filter((r) => r.label.startsWith('double top '));
  const developing = rows(11).find((row) => row.part === 'swings' && row.relevance === 'primary');
  expect(developing).toMatchObject({
    state: 'developing',
    geometry: {
      type: 'polyline',
      points: [
        { time: candles[5].startAt, price: candles[5].high },
        { time: candles[8].startAt, price: candles[8].low },
        { time: candles[11].startAt, price: candles[11].high },
      ],
    },
  });
  const confirmed = rows(14).find((row) => row.id === developing.id);
  expect(confirmed).toMatchObject({ state: 'confirmed', detectedAt: developing.detectedAt });
  expect(
    rows(14).find((row) => row.entityId === confirmed.entityId && row.kind === 'pattern-event'),
  ).toMatchObject({
    geometry: { points: [{ time: candles[14].endAt, price: candles[14].close }] },
  });
  expect(rows(11).some((row) => row.kind === 'pattern-event' && row.state === 'confirmed')).toBe(
    false,
  );
  expect(rows(14).some((row) => row.label === 'double top neckline')).toBe(true);
});

it.each([
  ['low', 'regular', 'bullish', 42, 36, 1],
  ['low', 'hidden', 'bullish', 36, 42, -1],
  ['high', 'regular', 'bearish', 161, 168, -1],
  ['high', 'hidden', 'bearish', 168, 161, 1],
])(
  'links the %s pivots of a %s %s divergence only after confirmation',
  (kind, type, direction, first, second, trend) => {
    const candles = minuteCandles(
      Array.from({ length: 28 }, (_, i) => {
        const close = 100 + (i <= 18 ? 18 - i : i - 18) * trend;
        const extreme = i === 18 ? first : i === 24 ? second : null;
        return [
          close,
          kind === 'high' && extreme ? extreme : 150,
          kind === 'low' && extreme ? extreme : 50,
          close,
        ];
      }),
    );
    const { observe } = workflow(candles);
    expect(
      observe(candles[25].receivedAt).annotations.filter((row) => row.kind === 'divergence-line'),
    ).toEqual([]);
    const { issue, chartEvidence, structure, annotations } = observe(candles[26].receivedAt);
    const d = chartEvidence.timeframes.find((f) => f.intervalSeconds === 60).indicators
      .divergences[0];
    const rows = annotations.filter((row) => row.kind === 'divergence-line');
    expect(rows).toHaveLength(2);
    const data = rows.find((row) => row.part === 'price');
    expect(data).toMatchObject({
      label: type + ' ' + direction + ' RSI divergence',
      direction,
      basis: 'observed',
      detectedAt: issue.decisionAt,
      geometry: {
        points: [
          { time: candles[18].startAt, price: first },
          { time: candles[24].startAt, price: second },
        ],
      },
    });
    expect(rows.find((row) => row.part === 'rsi')).toMatchObject({
      groupId: data.groupId,
      geometry: {
        panel: 'rsi',
        points: [
          { time: d.previousPivotAt, value: d.previousRsi },
          { time: d.pivotAt, value: d.rsi },
        ],
      },
    });
    expect(
      observe(issue.decisionAt + 30).annotations.find((row) => row.id === data.id).availableAt,
    ).toBe(data.availableAt);
    for (const other of [
      { ...chartEvidence, series: { ...chartEvidence.series, recordingId: 'foreign' } },
      { ...chartEvidence, decisionAt: issue.decisionAt + 1 },
      { ...chartEvidence, provenance: 'original-recording' },
    ]) {
      expect(
        createMarketChartAnnotations({ issue, structure, chartEvidence: other }).annotations.filter(
          (row) => row.kind === 'divergence-line',
        ),
      ).toEqual([]);
    }
    expect(observe(candles[27].receivedAt + 20 * minute).chartEvidence).toBeNull();
  },
);

it('dates a corrected indicator at the new cutoff and resets observation clocks when the source context changes', () => {
  const candles = minuteCandles(Array.from({ length: 45 }, (_, i) => candleAt(100 + i, 1)));
  const replay = priceReplay(candles);
  const tracker = createChartForecastTracker({ captureAnnotations: true });
  const at = candles.at(-1).receivedAt;
  const read = (cutoff, change = (snapshot) => snapshot) => {
    const snapshot = change(replay.asOf(cutoff));
    const issue = tracker.observe({ snapshot, sourceId: 'coinbase-btc-usd' });
    const data = tracker.getAnnotationEvidence();
    return { issue, data, frame: data?.timeframes.find((frame) => frame.intervalSeconds === 60) };
  };
  const original = read(at);
  const ordinary = createChartForecastTracker();
  expect(ordinary.observe({ snapshot: replay.asOf(at), sourceId: 'coinbase-btc-usd' })).toEqual(
    original.issue,
  );
  expect(ordinary.getAnnotationEvidence()).toBeNull();
  const originalIssue = JSON.stringify(original.issue);
  const same = read(at + 1);
  expect(same.frame.barIssuedAt).toBe(at);
  const corrected = read(at + 2, (snapshot) => ({
    ...snapshot,
    bars: {
      ...snapshot.bars,
      60: snapshot.bars[60].map((bar) =>
        bar.startAt === candles[35].startAt ? { ...bar, close: bar.close + 0.75 } : bar,
      ),
    },
  }));
  expect(corrected.frame.indicators.availableAt).toBe(original.frame.indicators.availableAt);
  expect(corrected.frame.indicators.features.histogram.value).not.toBe(
    original.frame.indicators.features.histogram.value,
  );
  expect(corrected.frame).toMatchObject({ barDetectedAt: at, barIssuedAt: at + 2 });
  expect(JSON.stringify(original.issue)).toBe(originalIssue);
  const withLookback = read(at + 3, (snapshot) => ({
    ...snapshot,
    lookbackMs: snapshot.lookbackMs - minute,
  }));
  expect(withLookback.frame.barDetectedAt).toBe(at + 3);
  const withProvenance = read(at + 4, (snapshot) => ({
    ...snapshot,
    provenance: 'original-recording',
    lookbackMs: snapshot.lookbackMs - minute,
  }));
  expect(withProvenance.frame.barDetectedAt).toBe(at + 4);
  tracker.observe({ snapshot: replay.asOf(at + 5), sourceId: 'other-market' });
  expect(tracker.getAnnotationEvidence()).toBeNull();
  expect(read(at + 6).frame.barDetectedAt).toBe(at + 6);
});

it('preserves the shoulder and neckline anchors and the detector slope on a sloping neckline', () => {
  const candles = minuteCandles(
    [90, 92, 94, 96, 98, 100, 97, 94, 91, 96, 102, 108, 103, 98, 92, 95, 97, 101, 98, 95].map((p) =>
      candleAt(p),
    ),
  );
  const { observe } = workflow(candles);
  const rows = observe(candles.at(-1).receivedAt).annotations.filter((row) =>
    row.label.startsWith('head and shoulders '),
  );
  const shape = rows.find((row) => row.kind === 'pattern-anchors');
  expect(shape.geometry.points).toEqual(
    [5, 8, 11, 14, 17].map((i, j) => ({
      time: candles[i].startAt,
      price: candles[i][j % 2 ? 'low' : 'high'],
    })),
  );
  expect(shape.evidence.pivots.map((p) => p.role)).toEqual([
    'left shoulder',
    'neckline',
    'head',
    'neckline',
    'right shoulder',
  ]);
  const rail = rows.find((row) => row.label === 'head and shoulders neckline');
  const [a, b] = rail.geometry.points;
  for (const i of [8, 14])
    expect(
      a.price + ((b.price - a.price) * (candles[i].startAt - a.time)) / (b.time - a.time),
    ).toBeCloseTo(candles[i].low);
});

it('associates volume and MACD changes with the exact horizon that recorded the evidence', () => {
  const candles = minuteCandles(
    Array.from({ length: 74 }, (_, i) =>
      candleAt(150 + 24 * Math.sin(i / 5) + 9 * Math.sin(i / 2.8), 0.4),
    ),
  );
  const { observe } = workflow(candles);
  const seen = new Set();
  for (const candle of candles.slice(34)) {
    const { issue, annotations } = observe(candle.receivedAt);
    for (const row of annotations.filter((a) =>
      ['momentum-marker', 'volume-confirmation'].includes(a.kind),
    )) {
      seen.add(row.kind);
      for (const use of row.evidence.horizonEvidence) {
        expect(use.issueAt).toBe(issue.decisionAt);
        const forecast = issue.forecasts.find((f) => f.horizonSeconds === use.horizonSeconds);
        const reasons =
          use.relevance === 'supporting'
            ? forecast.supportingEvidence
            : forecast.contradictoryEvidence;
        expect(reasons).toContain(use.description);
      }
    }
  }
  expect(seen).toEqual(new Set(['momentum-marker', 'volume-confirmation']));
});
