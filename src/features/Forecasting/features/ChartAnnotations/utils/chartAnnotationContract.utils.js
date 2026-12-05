import {
  compareText,
  isMarketTime,
  matchesMarketIdentity,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const seriesFields = [
  'sourceId',
  'instrument',
  'currency',
  'construction',
  'recordingId',
  'connectionId',
];
const hasText = (value) => typeof value === 'string' && value.length > 0;
const hasSeries = (series) =>
  series?.sourceId === 'coinbase-btc-usd' &&
  matchesMarketIdentity(series, series.sourceId) &&
  series.instrument === 'BTC-USD' &&
  series.currency === 'USD' &&
  ['native-minutes', 'executions', 'trade-history'].includes(series.construction) &&
  (series.construction === 'executions'
    ? hasText(series.recordingId) &&
      Number.isSafeInteger(series.connectionId) &&
      series.connectionId >= 0
    : series.recordingId == null && series.connectionId == null);
export const matchesAnnotationSeries = (left, right) =>
  hasSeries(left) &&
  hasSeries(right) &&
  seriesFields.every((key) => (left[key] ?? null) === (right[key] ?? null));
export const annotationContextMatches = (input, series, provenance, asOf) =>
  matchesAnnotationSeries(input?.series, series) &&
  input.provenance === provenance &&
  isMarketTime(input.decisionAt) &&
  input.decisionAt <= asOf;

const price = (value) => Number.isFinite(value) && value > 0;
const pointCounts = { point: 1, 'time-marker': 1, line: 2, polyline: 2, band: 1 };
const validGeometry = ({ kind, geometry, basis, availableAt }) => {
  const type = geometry?.type;
  const points = geometry?.points;
  if (
    !Object.hasOwn(pointCounts, type) ||
    !Array.isArray(points) ||
    points.length < pointCounts[type]
  )
    return false;
  if (['point', 'time-marker', 'line'].includes(type) && points.length !== pointCounts[type])
    return false;
  if (
    geometry.pivots != null &&
    (kind !== 'price-zone' ||
      type !== 'band' ||
      basis !== 'observed' ||
      !Array.isArray(geometry.pivots) ||
      !geometry.pivots.every(
        (pivot) => isMarketTime(pivot?.time) && pivot.time <= availableAt && price(pivot.price),
      ))
  )
    return false;
  const pricePanel = (geometry.panel ?? 'price') === 'price';
  const coordinate = pricePanel ? price : Number.isFinite;
  return points.every((point) => {
    if (!isMarketTime(point?.time) || (basis === 'observed' && point.time > availableAt))
      return false;
    if (type === 'time-marker') return true;
    if (type === 'band')
      return coordinate(point.lower) && coordinate(point.upper) && point.lower <= point.upper;
    return pricePanel ? price(point.price) : Number.isFinite(point.value);
  });
};

// A snapshot carries only admitted, source-bound geometry. An entity keeps its
// identity through new versions; different feeds, streams and timeframes do not collide.
export const buildChartAnnotationSet = ({
  scope,
  asOf,
  series,
  provenance,
  groups,
  reason = null,
}) => {
  const identity = hasSeries(series)
    ? Object.fromEntries(seriesFields.map((key) => [key, series[key] ?? null]))
    : null;
  const annotations = new Map();
  if (!reason && identity && isMarketTime(asOf) && hasText(provenance)) {
    const stream = [provenance, ...seriesFields.map((key) => identity[key])];
    for (const [family, rows] of Object.entries(groups)) {
      for (const row of rows) {
        if (
          !hasText(row.entityId) ||
          !hasText(row.kind) ||
          !hasText(row.label) ||
          !hasText(row.explanation) ||
          !hasText(row.state) ||
          !['observed', 'projected'].includes(row.basis) ||
          !(
            row.intervalSeconds == null ||
            (Number.isSafeInteger(row.intervalSeconds) && row.intervalSeconds > 0)
          ) ||
          !isMarketTime(row.detectedAt) ||
          !isMarketTime(row.availableAt) ||
          row.detectedAt > row.availableAt ||
          row.availableAt > asOf ||
          !validGeometry(row)
        )
          continue;
        const domain = [...stream, family, row.intervalSeconds ?? null];
        const id = JSON.stringify([...domain, row.entityId, row.kind, row.part ?? null]);
        const annotation = {
          ...row,
          schemaVersion: 'chart-annotation-v1',
          id,
          family,
          series: identity,
          provenance,
          groupId: JSON.stringify([...domain, row.groupId ?? row.entityId]),
          intervalSeconds: row.intervalSeconds ?? null,
          direction: row.direction ?? null,
          relevance: row.relevance ?? 'context',
          geometry: { panel: 'price', ...row.geometry },
        };
        // Multiple observations can describe the same entity in a historical page.
        const previous = annotations.get(id);
        if (!previous || annotation.availableAt > previous.availableAt)
          annotations.set(id, annotation);
      }
    }
  }
  const unavailable =
    reason ??
    (!identity || !isMarketTime(asOf) || !hasText(provenance) ? 'missing_source_or_cutoff' : null);
  return {
    schemaVersion: 'chart-annotations-v1',
    scope,
    asOf: asOf ?? null,
    series: identity,
    provenance: provenance ?? null,
    status: unavailable ? 'unavailable' : 'available',
    reason: unavailable,
    annotations: [...annotations.values()].sort((a, b) => compareText(a.id, b.id)),
  };
};

// Compare wire values independent of property order after a JSON/cache round trip.
const equalValue = (left, right) => {
  if (left === right) return true;
  if (
    !left ||
    !right ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equalValue(left[key], right[key]))
  );
};
const sameAnnotationVersion = (before, after) => {
  if (
    before.availabilityBasis === 'structure-snapshot' &&
    after.availabilityBasis === before.availabilityBasis
  ) {
    // A stateless detector can certify its geometry again at a later snapshot.
    // An existing consumer already received this version at the earlier cutoff.
    return equalValue(
      { ...before, detectedAt: after.detectedAt, availableAt: after.availableAt },
      after,
    );
  }
  return equalValue(before, after);
};

/** Applies to complete market snapshots. Round history pages are merged by ID. */
export const diffMarketChartAnnotations = (previous, next) => {
  if (next?.scope !== 'market')
    throw new TypeError('Supply a complete market annotation snapshot.');
  const reset =
    previous?.scope !== next.scope ||
    previous.schemaVersion !== next.schemaVersion ||
    previous.provenance !== next.provenance ||
    !matchesAnnotationSeries(previous.series, next.series) ||
    previous.asOf > next.asOf;
  if (reset) return { reset: true, upsert: next.annotations, removed: [] };
  const before = new Map(previous.annotations.map((row) => [row.id, row]));
  const upsert = [];
  for (const row of next.annotations) {
    const old = before.get(row.id);
    if (!old || !sameAnnotationVersion(old, row)) upsert.push(row);
    before.delete(row.id);
  }
  return { reset: false, upsert, removed: [...before.keys()] };
};
