/** @jest-environment node */
import * as echarts from 'echarts';
import { getPriceChartOption } from '../../utils/priceChart.utils';

const minute = 60_000;
const start = Date.UTC(2026, 3, 1, 18);
const at = (offset) => start + offset * minute;
const price = (offset, value) => ({ time: at(offset), price: value });
const series = {
  sourceId: 'coinbase-btc-usd',
  instrument: 'BTC-USD',
  currency: 'USD',
  construction: 'native-minutes',
};
const row = (id, type, points, options = {}) => ({
  id,
  label: id,
  kind: 'pattern-boundary',
  series,
  basis: 'observed',
  state: 'confirmed',
  geometry: { panel: 'price', type, points },
  ...options,
});
const options = (engineAnnotations, overrides = {}) =>
  getPriceChartOption({
    readings: [price(0, 100), price(1, 102)],
    candles: [],
    view: 'line',
    source: 'coinbase',
    startTime: start,
    endTime: at(5),
    engineAnnotations,
    markingDetail: 'all',
    ...overrides,
  });
const fixtures = [
  row(
    'Support zone',
    'band',
    [
      { time: at(0), lower: 90, upper: 95 },
      { time: at(3), lower: 92, upper: 98 },
    ],
    { kind: 'price-zone', evidence: { currentRole: 'support' } },
  ),
  row('Confirmed high', 'point', [price(1, 102)], {
    kind: 'swing-marker',
    evidence: { kind: 'high' },
  }),
  row('Flag boundary', 'line', [price(1, 100), price(2, 103)]),
  row('Primary scenario', 'polyline', [price(4, 103), price(5, 108), price(7, 105)], {
    basis: 'projected',
    relevance: 'primary',
  }),
  row('Horizon range', 'band', [{ time: at(7), lower: 99, upper: 112 }], { basis: 'projected' }),
  row('Issued UP', 'time-marker', [{ time: at(2) }], { kind: 'round-opening' }),
  row('RSI divergence', 'line', [], {
    geometry: {
      panel: 'rsi',
      type: 'line',
      points: [
        { time: at(0), value: 70 },
        { time: at(1), value: 50 },
      ],
    },
  }),
  row('MACD transition', 'point', [], {
    geometry: { panel: 'macd', type: 'point', points: [{ time: at(0), value: -15 }] },
  }),
];

test.each([360, 1100])('ECharts paints engine geometry in the correct grids at %i px', (width) => {
  const result = options(fixtures, {
    showRsi: true,
    showMacd: true,
    selectedEngineId: 'Primary scenario',
  });
  expect(result.axisEndTime).toBe(at(7));
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height: 400 });
  try {
    chart.setOption(result.option);
    const svg = chart.renderToSVGString();
    for (const row of fixtures) expect(svg).not.toContain('>' + row.label + '</text>');
    const shapes = (name) => {
      const model = chart
        .getModel()
        .getSeries()
        .find((s) => s.id === 'engine:' + name);
      expect(model).toBeDefined();
      return model
        .getData()
        .getItemGraphicEl(0)
        .children()
        .filter((el) => el.type !== 'text');
    };
    const pixel = (pane, time, value) =>
      chart.convertToPixel({ xAxisIndex: pane, yAxisIndex: pane }, [at(time), value]);
    expect(shapes('Support zone')[0].shape.points).toEqual([
      pixel(0, 0, 95),
      pixel(0, 3, 98),
      pixel(0, 3, 92),
      pixel(0, 0, 90),
    ]);
    expect(shapes('Confirmed high')[0].shape.points[0]).toEqual(pixel(0, 1, 102));
    expect(shapes('Flag boundary')[0].shape.points).toEqual([pixel(0, 1, 100), pixel(0, 2, 103)]);
    const path = shapes('Primary scenario')[0];
    expect(path.shape.points).toEqual([pixel(0, 4, 103), pixel(0, 5, 108), pixel(0, 7, 105)]);
    expect(path.style.lineDash.length).toBeGreaterThan(0);
    expect(path.style.lineWidth).toBeGreaterThan(shapes('Flag boundary')[0].style.lineWidth);
    expect(shapes('Horizon range')[0].shape.points).toEqual([pixel(0, 7, 112), pixel(0, 7, 99)]);
    const event = shapes('Issued UP')[0].shape.points;
    expect(event.map((point) => point[0])).toEqual([pixel(0, 2, 100)[0], pixel(0, 2, 100)[0]]);
    expect(event[1][1] - event[0][1]).toBeCloseTo(result.option.grid[0].height);
    expect(shapes('RSI divergence')[0].shape.points).toEqual([pixel(2, 0, 70), pixel(2, 1, 50)]);
    const [cx, cy] = pixel(1, 0, -15);
    expect(shapes('MACD transition')[0].shape).toMatchObject({ cx, cy });
    expect(result.option.yAxis[0].min).toBeGreaterThan(80);
    expect(result.option.yAxis[1].min).toBeLessThan(-15);
  } finally {
    chart.dispose();
  }
});

test('zoom scales only the visible segment and keeps time-only and off-chart values off the price axis', () => {
  const { option, visibleRange } = options(
    [
      row('crossing rail', 'line', [price(-100, 1), price(100, 201)]),
      row('irrelevant peak', 'point', [price(-1, 50_000)]),
      row('issued', 'time-marker', [{ time: at(3) }]),
    ],
    {
      readings: [price(0, 100), price(1, 102), price(4, 104)],
      zoomRange: { startTime: at(2), endTime: at(3) },
    },
  );
  expect(visibleRange).toEqual({ startTime: at(2), endTime: at(3) });
  expect(option.series.map((s) => s.id)).toEqual([
    'observed-price',
    'engine:crossing rail',
    'engine:issued',
  ]);
  expect(option.yAxis[0].min).toBeCloseTo(102.85);
  expect(option.yAxis[0].max).toBeCloseTo(104.15);
});

test.each([
  ['line', at(3)],
  ['candles', at(2)],
])(
  'a zoomed %s chart limits every pane to the last plotted price plus a small margin',
  (view, latestTime) => {
    const forecast = row('Projected path', 'polyline', [price(2, 103), price(30, 110)], {
      basis: 'projected',
      relevance: 'primary',
    });
    const props = {
      view,
      readings: [price(0, 100), price(3, 103)],
      candles: [{ time: at(2), endTime: at(3), open: 101, close: 103, low: 100, high: 104 }],
      currentReading: price(5, 109),
      deadline: at(20),
      showMacd: true,
      showRsi: true,
    };
    expect(options([forecast], props).visibleRange.endTime).toBe(at(30));
    const { option, visibleRange } = options([forecast], {
      ...props,
      zoomRange: { startTime: at(25), endTime: at(26) },
    });
    // At the closest zoom, three seconds of margin occupy five percent of the pane.
    const rightEdge = latestTime + 3_000;
    expect(visibleRange).toEqual({ startTime: rightEdge - minute, endTime: rightEdge });
    expect(option.xAxis.map((axis) => axis.max)).toEqual([rightEdge, rightEdge, rightEdge]);
    expect(option.dataZoom[0].endValue).toBe(rightEdge);
  },
);

test.each([360, 1100])(
  'paints the issued zone classifications and their actual price pivots at %i px',
  (width) => {
    const pivots = [price(0, 99), price(2, 100)];
    const band = (id, classification, confirmationStatus) =>
      row(id, 'band', [], {
        kind: 'price-zone',
        state: 'active',
        evidence: { classification, confirmationStatus, originalRole: 'resistance' },
        geometry: {
          type: 'band',
          points: [
            { time: at(3), lower: 99.5, upper: 100.5 },
            { time: at(5), lower: 99.5, upper: 100.5 },
          ],
          pivots,
        },
      });
    const zones = [
      band('lower', 'support', 'confirmed'),
      band('upper', 'resistance', 'provisional'),
      band('shared', 'contested', 'confirmed'),
      band('lost', 'invalidated', 'confirmed'),
    ];
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height: 400 });
    try {
      chart.setOption(options(zones).option);
      const shapes = (id) =>
        chart
          .getModel()
          .getSeries()
          .find((s) => s.id === 'engine:' + id)
          .getData()
          .getItemGraphicEl(0)
          .children()
          .filter((el) => !el.invisible);
      expect(shapes('lower')[0].style).toMatchObject({ fill: '#6be4b3', lineDash: null });
      expect(shapes('upper')[0].style).toMatchObject({ fill: '#ff96a5', lineDash: [2, 3] });
      expect(shapes('shared')[0].style.fill).toBe('#f7ca85');
      expect(shapes('lost')[0].style.fill).toBe('#a8b3ad');
      const markers = shapes('shared').filter((el) => el.type === 'circle');
      expect(markers.map((el) => [el.shape.cx, el.shape.cy])).toEqual(
        pivots.map((p) => chart.convertToPixel({ gridIndex: 0 }, [p.time, p.price])),
      );
      chart.setOption(
        options(zones, { zoomRange: { startTime: at(0), endTime: at(1) } }).option,
        true,
      );
      expect(shapes('shared').map((el) => el.type)).toEqual(['circle']);
    } finally {
      chart.dispose();
    }
  },
);

test('a visible price band wins over nearby line padding while isolated thin lines are easy to hit', () => {
  const zone = row(
    'Support zone',
    'band',
    [
      { time: at(1), lower: 100.04, upper: 100.06 },
      { time: at(2), lower: 100.04, upper: 100.06 },
    ],
    { kind: 'price-zone', evidence: { currentRole: 'support' } },
  );
  const rail = row('Support trendline', 'line', [price(1, 100), price(4, 100)]);
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 360, height: 400 });
  try {
    chart.setOption(options([zone, rail]).option);
    chart.renderToSVGString();
    const pixel = (time, value) => chart.convertToPixel({ gridIndex: 0 }, [time, value]);
    const [x, y] = pixel(at(1.5), 100.05);
    const [isolatedX, railY] = pixel(at(3), 100);
    expect(railY - y).toBeGreaterThan(3);
    expect(railY - y).toBeLessThan(12);
    const click = jest.fn();
    chart.on('click', click);
    const clickAt = (zrX, zrY) => {
      for (const action of ['mousedown', 'mouseup', 'click']) {
        chart.getZr().handler.dispatch(action, { zrX, zrY });
      }
    };
    clickAt(x, y);
    clickAt(isolatedX, railY - 8);
    expect(click.mock.calls.map(([event]) => event.data.annotationId)).toEqual([zone.id, rail.id]);
  } finally {
    chart.dispose();
  }
});

test('focused markings leave room for candles when the same pattern includes a distant objective', () => {
  const pattern = { family: 'pattern', groupId: 'double-top', relevance: 'primary' };
  const pivots = row(
    'Double top pivots',
    'polyline',
    [price(0, 102), price(1, 101), price(2, 102)],
    {
      ...pattern,
      kind: 'pattern-anchors',
    },
  );
  const edge = row('Double top neckline', 'line', [price(0, 101), price(2, 101)], pattern);
  const objective = row('Double top objective', 'point', [price(8, 75)], {
    ...pattern,
    kind: 'price-objective',
    basis: 'projected',
  });
  const rows = [edge, objective, pivots];
  const focused = options(rows, { markingDetail: 'focused' });
  expect(focused.visibleEngineIds).toEqual(new Set([pivots.id]));
  expect(focused.availableEngineIds).toEqual(new Set(rows.map((item) => item.id)));
  expect(focused.option.yAxis[0].min).toBeGreaterThan(95);
  expect(focused.axisEndTime).toBe(at(5));
  const inspected = options(rows, { markingDetail: 'focused', selectedEngineId: objective.id });
  expect(inspected.visibleEngineIds).toEqual(new Set([pivots.id, objective.id]));
  expect(inspected.axisEndTime).toBe(at(8));
  const detailed = options(rows, { markingDetail: 'all' });
  expect(detailed.visibleEngineIds).toEqual(focused.availableEngineIds);
  expect(detailed.option.yAxis[0].min).toBeLessThan(75);
});

test('a recorded settlement published after close uses its actual time without adding a price', () => {
  const marker = row('Final settlement', 'time-marker', [{ time: at(8) }], {
    family: 'round',
    kind: 'official-settlement',
  });
  const review = options([marker]);
  expect(review.axisEndTime).toBe(at(8));
  expect(review.visibleEngineIds.has(marker.id)).toBe(true);
  expect(review.option.yAxis[0].min).toBeCloseTo(options([]).option.yAxis[0].min);
  const zoomed = options([marker], { zoomRange: { startTime: at(1), endTime: at(5) } });
  expect(zoomed.visibleEngineIds.has(marker.id)).toBe(false);
});

test('marks follow the selected feed and enabled panes, and drawings retain input priority', () => {
  const candles = {
    ...series,
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    construction: 'native-minutes',
  };
  const rows = [
    ...fixtures.map((annotation) => ({
      ...annotation,
      series: { ...series, sourceId: 'unsupported-venue' },
    })),
    row('native spot', 'point', [price(1, 100)], { series: candles }),
    row('trade stream', 'point', [price(1, 100)], {
      series: { ...candles, construction: 'executions' },
    }),
  ];
  const { option, axisEndTime } = options(rows, {
    source: 'coinbase',
    isDrawing: true,
    annotations: [{ id: 'manual', type: 'trend', start: price(1, 100), end: price(2, 101) }],
  });
  expect(axisEndTime).toBe(at(5));
  expect(option.series.map((s) => s.id)).toEqual([
    'observed-price',
    'annotation-manual',
    'engine:native spot',
  ]);
  expect(option.series.at(-1)).toMatchObject({
    silent: true,
    data: [{ annotationId: 'native spot' }],
  });
  expect(options(rows).option.series.some((s) => s.id === 'engine:RSI divergence')).toBe(false);
});
