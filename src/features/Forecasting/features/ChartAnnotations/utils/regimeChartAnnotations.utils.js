import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { buildChartAnnotationSet } from './chartAnnotationContract.utils';

const minute = 60_000;

// The level changes only at a completed minute. Split at flips and gaps instead of
// drawing through prices where the indicator never supplied a level.
const getSupertrendSegments = (levels) => {
  const segments = [];
  for (const { endAt, price, side, availableAt } of levels) {
    if (!['bullish', 'bearish'].includes(side)) continue;
    const previous = segments.at(-1);
    const last = previous?.geometry.points.at(-1);
    const point = { time: endAt, price };
    if (previous?.direction === side && endAt === last.time + minute) {
      const { geometry } = previous;
      geometry.type = 'polyline';
      if (last.price !== price) geometry.points.push({ time: endAt, price: last.price });
      geometry.points.push(point);
      previous.detectedAt = endAt;
      previous.availableAt = Math.max(previous.availableAt, availableAt);
    } else {
      segments.push({
        entityId: `supertrend/${side}/${endAt}`,
        kind: 'supertrend-level',
        label: `Supertrend (300, 2) · ${side}`,
        explanation: `The broader trend was ${side} here. The line follows the volatility-adjusted level where a close can change that reading.`,
        state: 'observed',
        basis: 'observed',
        intervalSeconds: 60,
        direction: side,
        detectedAt: endAt,
        availableAt,
        geometry: { type: 'point', points: [point] },
      });
    }
  }
  return segments;
};

export const createRegimeChartAnnotations = ({ cutoff, transitions = [], levels = [] }) =>
  buildChartAnnotationSet({
    scope: 'market',
    asOf: cutoff,
    series: chartPriceSeries['coinbase-btc-usd'],
    provenance: 'original-recording',
    groups: {
      regime: [
        ...transitions.map(({ endAt, price, from, to, reason, availableAt }) => ({
          entityId: `regime/${endAt}/${from}/${to}`,
          kind: 'regime-transition',
          label: `Regime change · ${from} → ${to}`,
          explanation: reason,
          state: 'confirmed',
          basis: 'observed',
          intervalSeconds: 60,
          detectedAt: endAt,
          availableAt,
          geometry: { type: 'point', points: [{ time: endAt, price }] },
        })),
        ...getSupertrendSegments(
          levels.filter((level) => level.endAt <= level.availableAt && level.availableAt <= cutoff),
        ),
      ],
    },
  });
