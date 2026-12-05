import { formatDateTime, formatPrice } from '@/utils/format.utils';
import { formatChartOverlayInterval } from '../utils/chartOverlaySelection.utils';

const words = (text) => (typeof text === 'string' ? text.replace(/[_-]/g, ' ') : '');
const unique = (items) => [...new Set(items.filter(Boolean))];
const joined = (items) => unique(items.flat().map(words)).join(' · ');
const contribution = {
  primary: 'Used in the primary forecast',
  supporting: 'Supports the forecast',
  contradicting: 'Conflicts with the forecast',
  alternative: 'Alternative scenario',
  context: 'Chart context',
};

export const getAnnotationValue = (point) => {
  if (Number.isFinite(point?.price)) return formatPrice(point.price);
  if (Number.isFinite(point?.lower) && Number.isFinite(point?.upper)) {
    return formatPrice(point.lower) + ' – ' + formatPrice(point.upper);
  }
  if (Number.isFinite(point?.value)) return point.value.toFixed(2);
  return '';
};

const getInvalidation = (condition) => {
  if (typeof condition === 'string') return condition;
  if (!Number.isFinite(condition?.price)) return '';
  return [words(condition.crossing), formatPrice(condition.price)].filter(Boolean).join(' ');
};

const sourceName = (row) =>
  [row.series?.sourceId, row.series?.instrument, words(row.series?.construction)]
    .filter(Boolean)
    .join(' · ');

const scorePoints = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});
const factorNames = {
  touches: 'touches',
  reaction: 'reaction size',
  rejection: 'rejection',
  consistency: 'pivot consistency',
  recency: 'recency',
  retests: 'retests',
  roleReversal: 'role reversal',
  width: 'width',
  violations: 'violations',
};

export const getZoneEvidenceDetails = (row) => {
  if (row.kind !== 'price-zone') return [];
  const { confirmationStatus, strength } = row.evidence ?? {};
  const components = Object.entries(strength?.components ?? {})
    .filter(([, points]) => Number.isFinite(points))
    .map(([name, points]) => (factorNames[name] ?? words(name)) + ' ' + scorePoints.format(points));
  return [
    ['Confirmation', words(confirmationStatus)],
    ['Zone status', words(row.state)],
    ['Strength', Number.isFinite(strength?.score) && strength.score + '/100'],
    [
      'Independent touches',
      Number.isSafeInteger(strength?.independentTouches) && String(strength.independentTouches),
    ],
    ['Score factors', components.join(' · ')],
  ].filter(([, value]) => value);
};

export const getAnnotationCaption = (row) => {
  const point = row.geometry.points.at(-1);
  return [
    row.links?.origin === 'round-opening' ? 'Original round ' + row.label : row.label,
    row.intervalSeconds ? formatChartOverlayInterval(row.intervalSeconds) : null,
    row.evidence?.horizonSeconds
      ? formatChartOverlayInterval(row.evidence.horizonSeconds) + ' ahead'
      : null,
    getAnnotationValue(point),
    formatDateTime(row.detectedAt),
  ]
    .filter(Boolean)
    .join(' · ');
};

const getAnchorLines = (rows) => {
  const evidence = rows.find((item) => item.evidence?.anchors?.length)?.evidence;
  const anchors = [...(evidence?.anchors ?? [])];
  if (
    evidence?.originalAnchor &&
    !anchors.some((anchor) => anchor.id === evidence.originalAnchor.id)
  ) {
    anchors.unshift(evidence.originalAnchor);
  }
  const roles = new Map((evidence?.pivots ?? []).map((pivot) => [pivot.id, pivot]));
  return unique(
    anchors.map((point) => {
      const pivot = roles.get(point.id);
      const price =
        getAnnotationValue(point) || getAnnotationValue({ lower: point.low, upper: point.high });
      return [
        words(pivot?.role ?? point.role ?? point.kind ?? point.basis),
        words(pivot?.status ?? point.status),
        price,
        Number.isFinite(point.time) && formatDateTime(point.time),
      ]
        .filter(Boolean)
        .join(' · ');
    }),
  );
};

const Detail = ({ name, value }) =>
  value ? (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  ) : null;

export default function ChartAnnotationDetails({ row, relatedRows = [] }) {
  const group = [row, ...relatedRows.filter((related) => related.id !== row.id)];
  const evidence = row.evidence ?? {};
  const anchors = getAnchorLines(group);
  const confirming = group.filter((item) => item.evidence?.confirmsOnEligibleCross);
  const objectives = group.filter((item) => item.kind === 'price-objective');
  const invalidation = group.map((item) => getInvalidation(item.invalidation)).find(Boolean);
  const direction = words(row.direction);
  const calibration = group
    .map((item) => item.evidence?.calibrationStatus ?? item.evidence?.reliability)
    .find(Boolean);
  const original = row.links?.origin === 'round-opening';
  const point = row.geometry.points.at(-1);
  const support = joined(group.flatMap((item) => item.evidence?.supporting ?? []));
  const conflicts = joined(group.flatMap((item) => item.evidence?.contradicting ?? []));
  return (
    <section className="chart-mark-details" aria-label="Selected chart marking">
      <p>{row.explanation}</p>
      <dl>
        <Detail
          name="Timeframe"
          value={
            row.intervalSeconds ? formatChartOverlayInterval(row.intervalSeconds) : 'Round event'
          }
        />
        {row.kind !== 'price-zone' && <Detail name="State" value={words(row.state)} />}
        {getZoneEvidenceDetails(row).map(([name, value]) => (
          <Detail key={name} name={name} value={value} />
        ))}
        <Detail
          name="Basis"
          value={[
            original ? 'Original round forecast' : '',
            row.basis === 'projected' ? 'Projected' : 'Observed',
            words(evidence.basis),
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <Detail name="Source" value={sourceName(row)} />
        <Detail name="Forecast role" value={contribution[row.relevance]} />
        <Detail name="Direction" value={direction} />
        <Detail name="Detected" value={formatDateTime(row.detectedAt)} />
        {row.availableAt !== row.detectedAt && (
          <Detail name="Available" value={formatDateTime(row.availableAt)} />
        )}
        <Detail
          name="Target time"
          value={Number.isFinite(evidence.targetAt) && formatDateTime(evidence.targetAt)}
        />
        <Detail
          name={
            row.geometry.panel === 'rsi'
              ? 'RSI'
              : row.geometry.panel === 'macd'
                ? 'MACD'
                : 'Price level'
          }
          value={getAnnotationValue(point)}
        />
        <Detail
          name="Supporting evidence"
          value={
            support ||
            (group.some((item) => Array.isArray(item.evidence?.supporting)) && 'None recorded')
          }
        />
        <Detail
          name="Contradictory evidence"
          value={
            conflicts ||
            (group.some((item) => Array.isArray(item.evidence?.contradicting)) && 'None recorded')
          }
        />
        <Detail
          name="Contract target"
          value={Number.isFinite(evidence.target) && formatPrice(evidence.target)}
        />
        <Detail
          name="Settlement average"
          value={
            Number.isFinite(evidence.settlementAverage) && formatPrice(evidence.settlementAverage)
          }
        />
        <Detail name="Round result" value={words(evidence.result)} />
        <Detail name="Reason" value={joined([evidence.reason, evidence.retirementReason])} />
        <Detail
          name="Confirmation"
          value={confirming
            .map(
              (item) =>
                'An eligible close ' +
                (item.evidence.breakoutDirection === 'bullish' ? 'above ' : 'below ') +
                'the fitted boundary would confirm the formation. Its last measured level was ' +
                getAnnotationValue(item.geometry.points.at(-1)) +
                '.',
            )
            .join(' ')}
        />
        <Detail name="Invalidation" value={invalidation} />
        <Detail
          name={row.family === 'pattern' ? 'Measured objectives' : 'Scenario objectives'}
          value={unique(
            objectives.map((item) =>
              [words(item.direction), getAnnotationValue(item.geometry.points.at(-1))]
                .filter(Boolean)
                .join(' '),
            ),
          ).join(' · ')}
        />
        <Detail
          name="Predictive reliability"
          value={
            calibration
              ? words(calibration)
              : row.family === 'pattern'
                ? 'No validation supplied for this formation'
                : ''
          }
        />
      </dl>
      {anchors.length > 0 && (
        <details>
          <summary>Detector anchors ({anchors.length})</summary>
          <ul>
            {anchors.map((anchor) => (
              <li key={anchor}>{anchor}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
