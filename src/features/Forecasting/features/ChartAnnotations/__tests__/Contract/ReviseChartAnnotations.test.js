/** @jest-environment node */
import {
  buildChartAnnotationSet,
  diffMarketChartAnnotations,
} from '../../utils/chartAnnotationContract.utils';
import { createMarketChartAnnotations } from '../../utils/marketChartAnnotations.utils';

const series = {
  sourceId: 'coinbase-btc-usd',
  instrument: 'BTC-USD',
  currency: 'USD',
  construction: 'native-minutes',
};
const base = { scope: 'market', series, asOf: 1_800_000, provenance: 'synthetic-fixture' };
const zone = {
  entityId: 'zone-1',
  kind: 'price-zone',
  intervalSeconds: 60,
  detectedAt: 1_100_000,
  availableAt: 1_200_000,
  basis: 'observed',
  state: 'tested',
  label: 'Support',
  explanation: 'Two recorded lows established the zone.',
  geometry: {
    type: 'band',
    points: [
      { time: 1_100_000, lower: 99, upper: 101 },
      { time: 1_200_000, lower: 99, upper: 101 },
    ],
  },
};
const snapshot = (rows, overrides = {}) =>
  buildChartAnnotationSet({ ...base, ...overrides, groups: { structure: rows } });

it('preserves identities on revision, removes retired geometry and resets on a source or vintage change', () => {
  const before = snapshot([zone]);
  const unchanged = snapshot([structuredClone(zone)], { asOf: base.asOf + 1 });
  expect(diffMarketChartAnnotations(before, unchanged)).toEqual({
    reset: false,
    upsert: [],
    removed: [],
  });
  const revised = snapshot([{ ...zone, state: 'reclaimed', availableAt: 1_300_000 }]);
  const [row] = revised.annotations;
  expect(row.id).toBe(before.annotations[0].id);
  expect(diffMarketChartAnnotations(before, revised)).toEqual({
    reset: false,
    upsert: [row],
    removed: [],
  });
  expect(diffMarketChartAnnotations(revised, snapshot([])).removed).toEqual([row.id]);
  const other = snapshot([zone], { provenance: 'original-recording' });
  expect(other.annotations[0].id).not.toBe(row.id);
  expect(diffMarketChartAnnotations(before, other).reset).toBe(true);
  expect(diffMarketChartAnnotations(unchanged, before).reset).toBe(true);
});

it('keeps an unchanged detector shape through a later publication and a reordered JSON cache', () => {
  const pivot = { ...zone, availabilityBasis: 'structure-snapshot' };
  const first = snapshot([pivot]);
  const latest = {
    ...pivot,
    detectedAt: 1_400_000,
    availableAt: 1_400_000,
    evidence: { observedAt: 1_200_000 },
  };
  expect(diffMarketChartAnnotations(first, snapshot([latest])).upsert).toHaveLength(1);
  const cached = snapshot([{ ...pivot, evidence: { observedAt: 1_200_000 } }]);
  cached.annotations[0] = Object.fromEntries(Object.entries(cached.annotations[0]).reverse());
  expect(diffMarketChartAnnotations(cached, snapshot([latest]))).toEqual({
    reset: false,
    upsert: [],
    removed: [],
  });
});

it('admits only visible observations and finite price coordinates while retaining explicit future projections and time-only events', () => {
  const projection = {
    ...zone,
    kind: 'forecast-interval',
    basis: 'projected',
    geometry: { type: 'band', points: [{ time: 2_000_000, lower: 95, upper: 105 }] },
  };
  const opening = {
    ...zone,
    kind: 'round-opening',
    geometry: { type: 'time-marker', points: [{ time: 1_200_000 }] },
  };
  const rows = snapshot([
    projection,
    opening,
    { ...zone, availableAt: base.asOf + 1 },
    { ...projection, basis: 'observed' },
    { ...zone, geometry: { type: 'point', points: [{ time: 1_100_000, price: Infinity }] } },
  ]).annotations;
  expect(rows.map((row) => row.kind).sort()).toEqual(['forecast-interval', 'round-opening']);
  expect(rows.find((row) => row.kind === 'round-opening').geometry.points[0]).toEqual({
    time: 1_200_000,
  });
  expect(JSON.parse(JSON.stringify(rows))).toEqual(rows);
});

it('withholds a mismatched chart source and refuses a later issue for an earlier replay cutoff', () => {
  const issue = {
    schemaVersion: 'chart-price-forecast-v2',
    decisionAt: base.asOf,
    series,
    provenance: base.provenance,
  };
  for (const override of [
    { series: { ...series, sourceId: 'other-source' } },
    {
      issue: { ...issue, series: { ...series, sourceId: 'other-source' } },
      series: { ...series, sourceId: 'other-source' },
    },
    { asOf: issue.decisionAt - 1 },
  ]) {
    expect(createMarketChartAnnotations({ issue, ...override })).toMatchObject({
      status: 'unavailable',
      annotations: [],
      reason: 'matching_chart_issue_unavailable',
    });
  }
});
