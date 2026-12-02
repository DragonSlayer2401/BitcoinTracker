import { matchesAnnotationSeries } from './chartAnnotationContract.utils';
import { getMomentumAnnotations } from './momentumAnnotations.utils';
import { isClosedPattern } from '../../TechnicalForecast/utils/patternLifecycle.utils';

const price = (value) => Number.isFinite(value) && value > 0;
const time = (value) => Number.isSafeInteger(value) && value > 0;
const nameOf = (text) => text.replaceAll('-', ' ');
const point = (time, price) => ({ time, price });
const eligiblePattern = (pattern, interval, source, cutoff, provenance) =>
  typeof pattern?.id === 'string' &&
  typeof pattern.type === 'string' &&
  matchesAnnotationSeries(pattern.source, source) &&
  pattern.source.provenance === provenance &&
  pattern.intervalSeconds === interval &&
  time(interval) &&
  time(pattern.firstDetectedAt) &&
  time(pattern.geometryIssuedAt) &&
  time(pattern.updatedAt) &&
  time(pattern.anchorAt) &&
  pattern.anchorAt <= pattern.firstDetectedAt &&
  pattern.firstDetectedAt <= pattern.geometryIssuedAt &&
  pattern.geometryIssuedAt <= pattern.updatedAt &&
  pattern.updatedAt <= cutoff &&
  time(pattern.geometryEndAt) &&
  pattern.geometryEndAt <= pattern.geometryAvailableAt &&
  pattern.geometryAvailableAt <= pattern.geometryIssuedAt &&
  time(pattern.expiresAt) &&
  (isClosedPattern(pattern) || cutoff < pattern.expiresAt + interval * 1000) &&
  price(pattern.levels?.lower) &&
  price(pattern.levels?.upper) &&
  pattern.levels.lower < pattern.levels.upper &&
  ['lower', 'upper'].every((side) => Number.isFinite(pattern.levelSlopes?.[side])) &&
  Array.isArray(pattern.anchors) &&
  pattern.anchors.length > 0 &&
  pattern.anchors.every(
    (anchor) =>
      time(anchor.time) &&
      time(anchor.availableAt) &&
      anchor.time <= anchor.availableAt &&
      anchor.availableAt <= pattern.geometryIssuedAt &&
      (anchor.kind === 'bar'
        ? ['open', 'close', 'high', 'low'].every((key) => price(anchor[key]))
        : ['high', 'low'].includes(anchor.kind) && price(anchor.price)),
  );

// The two tracking windows can track the same occurrence independently. Only
// coalesce geometrically and directionally equivalent versions at this cutoff.
const occurrence = (record) =>
  JSON.stringify([record.intervalSeconds, record.type, record.bias, record.anchorAt]);
const sameShape = (a, b) =>
  a.state === b.state &&
  a.breakDirection === b.breakDirection &&
  a.geometryEndAt === b.geometryEndAt &&
  ['lower', 'upper'].every(
    (side) => a.levels[side] === b.levels[side] && a.levelSlopes[side] === b.levelSlopes[side],
  ) &&
  ['bullish', 'bearish'].every((side) => a.objectives[side] === b.objectives[side]) &&
  a.anchors.length === b.anchors.length &&
  a.anchors.every((anchor, i) => {
    const other = b.anchors[i];
    return [
      'id',
      'kind',
      'role',
      'status',
      'time',
      'price',
      'open',
      'high',
      'low',
      'close',
      'availableAt',
    ].every((key) => anchor[key] === other[key]);
  });

const describePattern = ({ record, chart, persistent }, issue, pricePaths) => {
  const {
    type,
    state,
    intervalSeconds: interval,
    geometryIssuedAt,
    updatedAt,
    geometryEndAt,
    levels,
  } = record;
  const side = record.breakDirection ?? record.bias;
  const forecasts = chart
    ? issue.forecasts.filter(
        (f) => f.intervalSeconds === interval && f.primaryPattern?.id === chart.id,
      )
    : [];
  const horizons = forecasts.filter((f) => f.mode === 'heuristic').map((f) => f.horizonSeconds);
  const selected = persistent && pricePaths?.evidence?.formation;
  const pathUses = selected?.id === record.id && selected.version === record.version;
  const base = {
    // The live chart can use a shorter lookback than the persistent tracker.
    // Distinct detector windows retain identities even if both nominate one anchor.
    entityId: persistent
      ? record.id
      : JSON.stringify(['chart-window', issue.lookbackMs, record.id]),
    intervalSeconds: interval,
    detectedAt: record.firstDetectedAt,
    availableAt: updatedAt,
    state,
    direction: side,
    relevance: horizons.length || pathUses ? 'primary' : 'context',
    basis: 'observed',
    entityVersion: record.version ?? updatedAt,
    links: {
      chartPatternId: chart?.id ?? null,
      structurePatternId: persistent?.id ?? null,
      parentId: record.parentId,
      chartIssueAt: forecasts.length ? issue.decisionAt : null,
      horizonSeconds: horizons,
      modelReplacedHorizons: forecasts
        .filter((f) => f.mode === 'trained')
        .map((f) => f.horizonSeconds),
      pathIssueId: pathUses ? pricePaths.id : null,
      pathIssueAt: pathUses ? pricePaths.decisionAt : null,
    },
  };
  const title = nameOf(type);
  const records = [];
  const add = (kind, part, label, geometry, explanation, fields = {}) =>
    records.push({ ...base, kind, part, label, geometry, explanation, ...fields });
  const anchors = record.anchors;
  const pivots = anchors
    .filter((anchor) => anchor.kind === 'high' || anchor.kind === 'low')
    .sort((a, b) => a.time - b.time);
  const width = interval * 1000;
  const last = geometryEndAt - width; // detector fits by candle index, displayed at the candle's start.
  const first = type === 'failed-continuation' ? last : (pivots[0]?.time ?? record.anchorAt);
  const reversal = record.category === 'reversal' && record.geometry.necklineTouchCount > 0;
  const neck = record.bias === 'bearish' ? 'lower' : 'upper';
  const evidence = {
    type,
    category: record.category,
    geometryQuality: record.geometryQuality,
    measurements: record.geometry,
    supporting: record.supportingEvidence,
    contradicting: record.conflictingEvidence,
    anchors,
    geometryEndAt,
    geometryAvailableAt: record.geometryAvailableAt,
    geometryIssuedAt,
    reliability: 'unvalidated',
  };
  const directionRule = side === 'bullish' ? 'lower' : side === 'bearish' ? 'upper' : null;
  const invalidation =
    state === 'confirmed'
      ? 'A subsequent eligible close returning across the broken edge fails the confirmed formation.'
      : directionRule
        ? 'An eligible close beyond the ' + directionRule + ' edge opposes this formation.'
        : 'An early break before the formation is ready can invalidate the setup.';
  if (pivots.length) {
    const shoulders = ['head-and-shoulders', 'inverse-head-and-shoulders'].includes(type);
    const reversalNames = shoulders
      ? ['left shoulder', 'neckline', 'head', 'neckline', 'right shoulder']
      : ['double-top', 'double-bottom', 'triple-top', 'triple-bottom'].includes(type)
        ? ['first extreme', 'neckline', 'second extreme', 'neckline', 'third extreme']
        : [];
    add(
      'pattern-anchors',
      'swings',
      title + ' pivots',
      {
        type: pivots.length > 1 ? 'polyline' : 'point',
        points: pivots.map((a) => point(a.time, a.price)),
      },
      'The ' +
        title +
        ' detector used ' +
        pivots.length +
        ' swing points. Their status and observation times are recorded with the geometry.',
      {
        evidence: {
          ...evidence,
          pivots: pivots.map(({ id, kind, status }, index) => ({
            id,
            kind,
            status,
            role: reversalNames[index] ?? kind,
          })),
        },
        invalidation,
      },
    );
  } else {
    const candles = anchors.filter((a) => a.kind === 'bar' && !a.role);
    if (candles.length) {
      const points = candles.map((bar) => ({ time: bar.time, lower: bar.low, upper: bar.high }));
      add(
        'pattern-footprint',
        'candles',
        title + ' candles',
        { type: 'band', points },
        'The ' +
          title +
          ' detector used these closed candles. Their highs and lows bound the observed footprint.',
        { evidence, invalidation },
      );
    }
  }
  const startPriceOf = (edge) => levels[edge] - (record.levelSlopes[edge] * (last - first)) / width;
  for (const edge of ['upper', 'lower']) {
    const startPrice = startPriceOf(edge);
    if (first > last || !price(startPrice)) continue;
    const points =
      first === last
        ? [point(first, levels[edge])]
        : [point(first, startPrice), point(last, levels[edge])];
    const role = reversal && edge === neck ? 'neckline' : edge + ' edge';
    add(
      'pattern-boundary',
      edge,
      title + ' ' + role,
      { type: points.length === 1 ? 'point' : 'line', points },
      'The detector fitted the ' +
        role +
        ' through the observed candle window at ' +
        record.levelSlopes[edge] +
        ' price units per candle.',
      {
        invalidation,
        evidence: {
          slopePerBar: record.levelSlopes[edge],
          geometryEndAt,
          geometryIssuedAt,
          breakoutDirection: edge === 'upper' ? 'bullish' : 'bearish',
          confirmsOnEligibleCross: state === 'formed' && edge !== directionRule,
          adverseEdgeBeforeConfirmation:
            edge === directionRule && !isClosedPattern(record) && state !== 'confirmed',
        },
      },
    );
  }
  // These two fitted rails are the boundaries used by the channel, triangle,
  // rectangle, wedge and flag detector. Limit the envelope to its measured window.
  if (Number.isFinite(record.geometry.seedSpanBars) && first < last) {
    const lower = startPriceOf('lower'),
      upper = startPriceOf('upper');
    if (price(lower) && upper > lower) {
      const contracts = record.levelSlopes.upper < record.levelSlopes.lower;
      add(
        'pattern-channel',
        'envelope',
        title + ' fitted range',
        {
          type: 'band',
          points: [
            { time: first, lower, upper },
            { time: last, lower: levels.lower, upper: levels.upper },
          ],
        },
        contracts
          ? 'The fitted upper and lower boundaries converge across this observed range.'
          : 'The upper and lower boundaries enclose the consolidation measured by the detector.',
        {
          evidence: {
            upperSlope: record.levelSlopes.upper,
            lowerSlope: record.levelSlopes.lower,
            highTouches: record.geometry.highTouches,
            lowTouches: record.geometry.lowTouches,
            geometryIssuedAt,
          },
          invalidation,
        },
      );
    }
  }
  const startPole = anchors.find((bar) => bar.role === 'pole-start');
  const endPole = anchors.find((bar) => bar.role === 'pole-end');
  if (
    startPole &&
    endPole &&
    endPole.time - startPole.time === 4 * width &&
    endPole.close - startPole.close === record.geometry.priorMove
  ) {
    add(
      'trendline',
      'flagpole',
      title + ' pole',
      {
        type: 'line',
        points: [startPole, endPole].map((bar) => point(bar.time + width, bar.close)),
      },
      'The detector measured the preceding impulse between these two candle closes.',
      {
        evidence: {
          move: record.geometry.priorMove,
          retracementFraction: record.geometry.retracementFraction,
        },
      },
    );
  }
  for (const dir of ['bullish', 'bearish']) {
    const target = record.objectives[dir];
    if (!price(target)) continue;
    const confirmed = record.transitions.findLast(
      (event) => event.state === 'confirmed' && event.objectives[dir] === target,
    );
    const issuedAt = confirmed?.decisionAt ?? geometryIssuedAt;
    add(
      'price-objective',
      dir + '-objective',
      title + ' ' + dir + ' objective',
      { type: 'point', points: [point(issuedAt, target)] },
      'This is the measured price objective recorded by the detector. The timestamp indicates when the level was issued.',
      {
        basis: 'projected',
        direction: dir,
        evidence: { objectiveDistance: record.objectiveDistance, issuedAt },
      },
    );
  }
  const latest = record.transitions.at(-1);
  if (
    latest &&
    ['confirmed', 'failed', 'invalidated', 'completed'].includes(latest.state) &&
    price(latest.close) &&
    time(latest.barEndAt) &&
    latest.barEndAt <= latest.inputAvailableAt &&
    latest.inputAvailableAt <= latest.decisionAt
  ) {
    add(
      'pattern-event',
      latest.state,
      title + ' ' + latest.state,
      { type: 'point', points: [point(latest.barEndAt, latest.close)] },
      'The detector recorded this closing-bar transition because of ' +
        latest.reason.replaceAll('_', ' ') +
        '.',
      {
        evidence: {
          barEndAt: latest.barEndAt,
          inputAvailableAt: latest.inputAvailableAt,
          decisionAt: latest.decisionAt,
          levels: latest.levels,
        },
      },
    );
  }
  return records;
};

export const getPatternAnnotations = ({
  issue,
  structure,
  pricePaths,
  chartEvidence,
  asOf,
  series,
  provenance,
}) => {
  const chartMatches =
    issue &&
    issue.decisionAt <= asOf &&
    issue.provenance === provenance &&
    matchesAnnotationSeries(issue.series, series) &&
    chartEvidence?.decisionAt === issue.decisionAt &&
    chartEvidence.provenance === provenance &&
    matchesAnnotationSeries(chartEvidence.series, series);
  const structureMatches =
    structure?.schemaVersion === 'technical-structure-v1' &&
    structure.decisionAt <= asOf &&
    matchesAnnotationSeries(structure.series, series) &&
    structure.provenance === provenance;
  const entries = [];
  const byShape = new Map();
  for (const frame of structureMatches ? structure.timeframes : []) {
    if (!matchesAnnotationSeries(frame, series)) continue;
    for (const record of frame.formations) {
      if (
        !eligiblePattern(record, frame.intervalSeconds, series, structure.decisionAt, provenance) ||
        (isClosedPattern(record) && record.updatedAt !== structure.decisionAt)
      )
        continue;
      const entry = { record, persistent: record, chart: null };
      entries.push(entry);
      const key = occurrence(record);
      if (!byShape.has(key)) byShape.set(key, []);
      byShape.get(key).push(entry);
    }
  }
  for (const frame of chartMatches ? chartEvidence.timeframes : []) {
    const issued = issue.timeframes.find((f) => f.intervalSeconds === frame.intervalSeconds);
    for (const record of frame.formations) {
      if (
        !eligiblePattern(record, frame.intervalSeconds, series, issue.decisionAt, provenance) ||
        !issued?.formations.some(
          (summary) =>
            summary.id === record.id &&
            summary.state === record.state &&
            summary.updatedAt === record.updatedAt,
        )
      )
        continue;
      const match = byShape
        .get(occurrence(record))
        ?.find((entry) => !entry.chart && sameShape(entry.record, record));
      if (match) match.chart = record;
      else entries.push({ record, chart: record, persistent: null });
    }
  }
  const relevantPaths =
    pricePaths?.decisionAt <= asOf &&
    pricePaths.provenance === provenance &&
    matchesAnnotationSeries(pricePaths.series, series)
      ? pricePaths
      : null;
  return [
    ...entries.flatMap((entry) => describePattern(entry, issue, relevantPaths)),
    ...(chartMatches ? getMomentumAnnotations(issue, chartEvidence, series) : []),
  ];
};
