import { getZoneScale } from './structureZones.utils.js';

// Sideways closes and at least two separated wick-and-close rejections on EACH edge
// can establish a range without strict five-bar pivots (for example flat-topped tests).
export const discoverRangeBoundaries = (bars, index, states, pivots) => {
  if (index < 11) return [];
  const scale = getZoneScale(bars, index);
  if (!scale) return [];
  const window = bars.slice(index - 11, index + 1);
  const lower = Math.min(...window.map((bar) => bar.low));
  const upper = Math.max(...window.map((bar) => bar.high));
  const band = scale.atr / 4;
  if (upper - lower < scale.atr || Math.abs(window.at(-1).close - window[0].close) > scale.atr)
    return [];
  const candidates = [];
  for (const side of ['support', 'resistance']) {
    const support = side === 'support';
    const kind = support ? 'low' : 'high';
    const edge = support ? lower : upper;
    let touching = false;
    const tests = [];
    for (const bar of window) {
      const contact = Math.abs(bar[kind] - edge) <= band;
      const rejected = support ? bar.close > edge + band : bar.close < edge - band;
      if (contact && !touching) tests.push({ bar, rejected });
      else if (contact && rejected) tests.at(-1).rejected = true;
      touching = contact;
    }
    const episodes = tests.filter((test) => test.rejected);
    if (episodes.length < 2) return [];
    const anchored = states.some(
      ({ zone }) => zone.side === side && edge >= zone.lower && edge <= zone.upper,
    );
    if (
      anchored ||
      pivots.some((pivot) => pivot.kind === kind && Math.abs(edge - pivot.price) <= band)
    )
      continue;
    const first = episodes[0].bar;
    candidates.push({
      id: JSON.stringify([
        'range-boundary-v1',
        first.provenance,
        first.sourceId,
        first.instrument,
        first.currency,
        first.construction,
        first.recordingId,
        first.connectionId,
        first.intervalSeconds,
        kind,
        first.startAt,
      ]),
      kind,
      price: edge,
      pivotAt: window.find((bar) => bar[kind] === edge).startAt,
      confirmedAt: bars[index].availableAt,
      basis: 'consolidation_boundary',
      geometryAnchors: episodes.map(({ bar }) => ({
        time: bar.startAt,
        price: bar[kind],
        availableAt: bar.availableAt,
      })),
    });
  }
  return candidates;
};

export const describeZoneContext = (zone, frame, observedRange, latestBar) => {
  const role = zone.currentRole ?? zone.side;
  const line = frame.swings?.trendlines[role];
  const knownLineTouch =
    line &&
    line.observedAt <= frame.endAt - frame.intervalSeconds * 1000 &&
    line.projectedPrice >= zone.lower &&
    line.projectedPrice <= zone.upper &&
    line.maxAbsoluteError <= zone.atr &&
    latestBar.low <= line.projectedPrice &&
    latestBar.high >= line.projectedPrice &&
    zone.latestInteraction?.barEndAt === frame.endAt;
  const nearBound = role === 'support' ? observedRange?.lower : observedRange?.upper;
  return {
    trendlineInteraction: knownLineTouch
      ? {
          projectedPrice: line.projectedPrice,
          projectedAt: line.projectedAt,
          observedAt: line.observedAt,
          pivotIds: line.pivotIds,
        }
      : null,
    observedRangeBoundary: nearBound != null && nearBound >= zone.lower && nearBound <= zone.upper,
  };
};
