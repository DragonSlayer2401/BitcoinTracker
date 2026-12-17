export const chartOverlayGroups = [
  ['levels', 'Support and resistance'],
  ['patterns', 'Chart patterns'],
  ['structure', 'Market structure'],
  ['regime', 'Market regime changes'],
  ['supertrend', 'Supertrend (300, 2) levels'],
  ['trendlines', 'Trendlines and channels'],
  ['momentum', 'Momentum divergence'],
  ['paths', 'Forecast paths'],
  ['ranges', 'Forecast ranges'],
  ['round', 'Round forecast markers'],
  ['invalidations', 'Invalidation levels'],
  ['history', 'Historical or completed patterns'],
];

export const contextualOverlayLabels = {
  'trend-impulse': 'Directional impulses',
  'trend-correction': 'Corrective moves',
  'trend-stage': 'Trend maturity',
  'structure-weakness': 'Structural deterioration',
  'leg-divergence': 'Momentum across impulses',
  'developing-reversal': 'Developing reversals',
  'failed-breakout': 'Failed breakouts',
  'level-reaction': 'Support and resistance reactions',
  'bullish-scenario': 'Bullish scenario',
  'bearish-scenario': 'Bearish scenario',
  'scenario-invalidation': 'Scenario invalidations',
  'settlement-distribution': 'Expected settlement range',
};

export const defaultOverlayPreferences = {
  detail: 'focused',
  timeframe: 'auto',
  levels: true,
  patterns: true,
  structure: true,
  regime: true,
  supertrend: false,
  trendlines: true,
  momentum: true,
  paths: true,
  ranges: false,
  round: true,
  invalidations: false,
  history: false,
  ...Object.fromEntries(Object.keys(contextualOverlayLabels).map((key) => [key, false])),
};

const groupsByKind = {
  'price-zone': 'levels',
  'pattern-anchors': 'patterns',
  'pattern-footprint': 'patterns',
  'pattern-boundary': 'patterns',
  'pattern-channel': 'patterns',
  'pattern-event': 'patterns',
  'observed-range': 'structure',
  'event-marker': 'structure',
  'swing-marker': 'structure',
  'regime-transition': 'regime',
  'supertrend-level': 'supertrend',
  trendline: 'trendlines',
  channel: 'trendlines',
  'divergence-line': 'momentum',
  'momentum-marker': 'momentum',
  'volume-confirmation': 'momentum',
  'forecast-path': 'paths',
  'forecast-endpoint': 'paths',
  'forecast-interval': 'ranges',
  'invalidation-boundary': 'invalidations',
  'opening-thesis': 'round',
  'round-opening': 'round',
  'contract-target': 'round',
  'thesis-transition': 'round',
  'official-settlement': 'round',
};

const overlayGroup = (row) => {
  if (row.family === 'contextual' && Object.hasOwn(contextualOverlayLabels, row.kind))
    return row.kind;
  if (row.kind === 'event-marker' && row.links?.zoneId) return 'levels';
  if (row.kind === 'price-objective') return row.family === 'pattern' ? 'patterns' : 'paths';
  return groupsByKind[row.kind];
};

const closedStates = new Set(['completed', 'failed', 'expired', 'invalidated', 'retired']);

export const isChartOverlayEnabled = (row, settings) => {
  const group = overlayGroup(row);
  if (!group) return false;
  const historicalPattern = closedStates.has(row.state) && row.family === 'pattern';
  if (historicalPattern && !settings.history) return false;
  if (!(historicalPattern && group === 'patterns') && !settings[group]) return false;
  const explicitFrame = Number(settings.timeframe);
  return !explicitFrame || !row.intervalSeconds || row.intervalSeconds === explicitFrame;
};

export const formatChartOverlayInterval = (seconds) => {
  if (seconds % 86400 === 0) return seconds / 86400 + 'd';
  if (seconds % 3600 === 0) return seconds / 3600 + 'h';
  if (seconds % 60 === 0) return seconds / 60 + 'm';
  return seconds + 's';
};

export const getChartOverlayIntervals = (marketRows = [], roundRows = []) => {
  const intervals = new Set();
  for (const rows of [marketRows, roundRows]) {
    for (const row of rows) {
      if (row?.intervalSeconds > 0) intervals.add(row.intervalSeconds);
    }
  }
  return [...intervals].sort((left, right) => left - right);
};

const relevanceRank = { primary: 4, supporting: 3, contradicting: 2, alternative: 1 };

// Prefer a formation's pivot path or envelope over its individual edges,
// and a forecast's path over a separate endpoint or objective marker.
const contextKinds = [
  'pattern-anchors',
  'pattern-channel',
  'pattern-footprint',
  'pattern-boundary',
  'trendline',
  'channel',
  'divergence-line',
  'observed-range',
  'pattern-event',
  'swing-marker',
];
const projectionKinds = ['forecast-path', 'forecast-endpoint', 'price-objective'];
const preferredKind = (rows, kinds) => {
  for (const kind of kinds) {
    const row = rows.find((item) => item.kind === kind);
    if (row) return row;
  }
  return rows[0];
};

const getFocusGroup = (row) => {
  if (row.family === 'contextual') return row.id;
  const pane = row.geometry.panel ?? 'price';
  if (pane !== 'price') return pane;
  const group = overlayGroup(row);
  if (row.kind === 'price-zone') {
    return 'zone/' + (row.evidence?.classification ?? row.evidence?.currentRole ?? row.label);
  }
  if (group === 'patterns' && closedStates.has(row.state)) return 'history';
  if (group === 'supertrend') return row.id;
  if (['paths', 'round', 'invalidations', 'ranges', 'regime'].includes(group)) return group;
  return 'context';
};

export const getFocusedChartOverlays = (rankedRows, selectedId) => {
  const groups = new Map();
  for (const row of rankedRows) {
    const group = getFocusGroup(row);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  const focused = new Set([selectedId]);
  for (const [group, rows] of groups) {
    let representative = rows[0];
    if (group === 'context' || group === 'history') {
      // The incoming order ranks formations by relevance and timeframe. Choose
      // the clearest geometry for that formation, without borrowing another's.
      const pattern = rows.find((row) => overlayGroup(row) === 'patterns');
      const candidates = pattern
        ? rows.filter((row) => (row.groupId ?? row.id) === (pattern.groupId ?? pattern.id))
        : rows;
      representative = preferredKind(candidates, contextKinds);
    } else if (group === 'paths') {
      const primary = rows.filter((row) => row.relevance === 'primary');
      representative = preferredKind(primary.length ? primary : rows, projectionKinds);
    } else if (group === 'round' || group === 'regime') {
      representative = rows.reduce((latest, row) =>
        row.detectedAt > latest.detectedAt ? row : latest,
      );
    }
    focused.add(representative.id);
  }
  return rankedRows.filter((row) => focused.has(row.id));
};

// Give distinct evidence its own slot so repeated touches cannot crowd out a
// resistance level, a preserved opening call, or the two sides of a divergence.
const getSlot = (row, group, detail) => {
  // Contextual evidence comes from one frozen opening, already limited to recent legs and tests.
  if (row.family === 'contextual') return [row.id, 1];
  if (group === 'regime' || group === 'supertrend') return [row.id, 1];
  if (group === 'levels') {
    if (row.kind === 'event-marker') return ['zone events', 2];
    if (detail === 'all') return [row.id, 1];
    return [row.evidence?.classification ?? row.evidence?.currentRole ?? row.label, 1];
  }
  if (group === 'round') return [row.kind, row.kind === 'thesis-transition' ? 3 : 1];
  if (group === 'trendlines') return [row.kind + '/' + row.part, 1];
  if (group === 'momentum') return [row.kind + '/' + (row.geometry.panel ?? 'price'), 1];
  if (group === 'structure') return [row.kind, row.kind === 'observed-range' ? 1 : 3];
  const origin = row.links?.origin === 'round-opening' ? 'opening' : 'latest';
  return [origin + '/' + row.kind, row.kind === 'forecast-path' ? 2 : 1];
};

const compareCandidates = (left, right) =>
  right.selected - left.selected ||
  right.relevance - left.relevance ||
  left.frameDistance - right.frameDistance ||
  right.active - left.active ||
  right.confirmedZone - left.confirmedZone ||
  right.zoneStrength - left.zoneStrength ||
  right.geometryAt - left.geometryAt ||
  right.row.availableAt - left.row.availableAt ||
  left.targetDistance - right.targetDistance ||
  left.row.id.localeCompare(right.row.id);

export const getVisibleChartOverlays = ({
  marketRows = [],
  roundRows = [],
  preferences = defaultOverlayPreferences,
  startTime,
  endTime,
  asOf = endTime,
  candleMinutes,
  showRsi,
  showMacd,
  selectedId,
}) => {
  const settings = { ...defaultOverlayPreferences, ...preferences };
  const slots = new Map();
  const formations = new Map();
  const roundEvents = new Map();
  const candleSeconds = candleMinutes * 60;
  const horizon = endTime + (endTime - startTime);
  for (const rows of [marketRows, roundRows]) {
    for (const row of rows) {
      if (!row?.id || row.availableAt > asOf || row.detectedAt > asOf) continue;
      const group = overlayGroup(row);
      const closed = closedStates.has(row.state);
      if (!isChartOverlayEnabled(row, settings)) continue;
      const panel = row.geometry?.panel ?? 'price';
      if (
        panel !== 'price' &&
        (row.intervalSeconds !== candleSeconds ||
          !(panel === 'rsi' ? showRsi : panel === 'macd' && showMacd))
      )
        continue;
      const points = row.geometry?.points;
      if (!points?.length) continue;
      const first = Math.min(points[0].time, row.geometry.pivots?.[0]?.time ?? Infinity);
      const last = points.at(-1).time;
      const reviewedEvent = group === 'round' && rows === roundRows;
      if (
        !reviewedEvent &&
        (last < startTime || first > (row.basis === 'projected' ? horizon : endTime))
      )
        continue;
      const candidate = {
        row,
        selected: Number(row.id === selectedId),
        relevance: relevanceRank[row.relevance] ?? 0,
        frameDistance:
          settings.timeframe === 'auto' && row.intervalSeconds && candleSeconds
            ? Math.abs(Math.log2(row.intervalSeconds / candleSeconds))
            : 0,
        active: Number(!closed),
        confirmedZone: Number(row.evidence?.confirmationStatus === 'confirmed'),
        zoneStrength: row.kind === 'price-zone' ? (row.evidence?.strength?.score ?? 0) : 0,
        geometryAt: Math.min(last, endTime),
        targetDistance: Math.abs(last - endTime),
      };
      if (reviewedEvent && asOf > endTime) {
        roundEvents.set(row.id, candidate);
        continue;
      }
      if (group === 'patterns') {
        const id = row.groupId ?? row.id;
        if (!formations.has(id)) formations.set(id, []);
        formations.get(id).push(candidate);
        continue;
      }
      const [slot, limit] = getSlot(row, group, settings.detail);
      const key = group + '/' + slot;
      const keep = slots.get(key) ?? [];
      if (keep.length === limit && compareCandidates(candidate, keep.at(-1)) >= 0) continue;
      keep.push(candidate);
      keep.sort(compareCandidates);
      if (keep.length > limit) keep.pop();
      slots.set(key, keep);
    }
  }
  const chosen = [...slots.values()].flat().concat([...roundEvents.values()]);
  // Keep each selected formation's anchors, edges and measured objectives together.
  const grouped = [...formations.values()].map((rows) => rows.sort(compareCandidates));
  grouped.sort((left, right) => compareCandidates(left[0], right[0]));
  const liveGroups = grouped.filter((rows) => !closedStates.has(rows[0].row.state));
  const historicalGroups = grouped.filter((rows) => closedStates.has(rows[0].row.state));
  for (const rows of [...liveGroups.slice(0, 2), ...historicalGroups.slice(0, 1)])
    chosen.push(...rows);
  return chosen.sort(compareCandidates).map(({ row }) => row);
};
