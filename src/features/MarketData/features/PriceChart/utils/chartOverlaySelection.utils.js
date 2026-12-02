export const chartOverlayGroups = [
  ['levels', 'Support and resistance'],
  ['patterns', 'Chart patterns'],
  ['structure', 'Market structure'],
  ['trendlines', 'Trendlines and channels'],
  ['momentum', 'Momentum divergence'],
  ['paths', 'Forecast paths'],
  ['ranges', 'Forecast ranges'],
  ['trades', 'Entry and exit markers'],
  ['invalidations', 'Invalidation levels'],
  ['history', 'Historical or completed patterns'],
];

export const defaultOverlayPreferences = {
  timeframe: 'auto',
  levels: true,
  patterns: true,
  structure: true,
  trendlines: true,
  momentum: true,
  paths: true,
  ranges: false,
  trades: true,
  invalidations: false,
  history: false,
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
  trendline: 'trendlines',
  channel: 'trendlines',
  'divergence-line': 'momentum',
  'momentum-marker': 'momentum',
  'volume-confirmation': 'momentum',
  'forecast-path': 'paths',
  'forecast-endpoint': 'paths',
  'forecast-interval': 'ranges',
  'invalidation-boundary': 'invalidations',
  'opening-thesis': 'trades',
  'round-opening': 'trades',
  'contract-target': 'trades',
  'thesis-transition': 'trades',
  'exit-recommendation': 'trades',
  'entry-fill': 'trades',
  'exit-fill': 'trades',
  'position-settlement': 'trades',
  'official-settlement': 'trades',
};

const overlayGroup = (row) => {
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

// Give distinct evidence its own slot so repeated touches cannot crowd out a
// resistance level, a preserved opening call, or the two sides of a divergence.
const getSlot = (row, group) => {
  if (group === 'levels') {
    if (row.kind === 'event-marker') return ['zone events', 2];
    return [row.evidence?.currentRole ?? row.part ?? row.label, 1];
  }
  if (group === 'trades') return [row.kind, row.kind === 'thesis-transition' ? 3 : 1];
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
      const first = points[0].time;
      const last = points.at(-1).time;
      const reviewedEvent = group === 'trades' && rows === roundRows;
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
      const [slot, limit] = getSlot(row, group);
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
