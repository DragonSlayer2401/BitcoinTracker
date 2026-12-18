import { validContextTiming } from './contextTiming.utils';

export const contextWords = (value) => value?.replaceAll('_', ' ') || 'unavailable';

export const directionLabel = (direction) =>
  ({ 1: 'Bullish', '-1': 'Bearish', 0: 'Neutral' })[direction] ?? 'Unavailable';

export const checkpointLabel = (key) =>
  key === 'target' ? 'Target published' : key === 'T' ? 'At open' : key;

const eventLabels = {
  structuralBreak: 'Break of the protected level',
  changeOfCharacter: 'Break held through the final close',
  lateExpansion: 'Late volatility expansion',
  lowToExpansion: 'Low volatility to expansion',
  highToStable: 'High volatility to stabilization',
  chopToDirection: 'Choppy trading to directional movement',
  nearOpen: 'Settlement near the opening reference',
  insufficientMovement: 'Settlement on the initial side of the target',
};

export const eventLabel = (name) => {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return eventLabels[name] ?? words.charAt(0).toUpperCase() + words.slice(1);
};

const contributionLabels = {
  momentum_return1: 'One-minute return',
  momentum_return5: 'Five-minute return',
  momentum_return15: 'Fifteen-minute return',
  volatility_realizedVolatility30: 'Thirty-minute realized volatility',
  trend_emaSpread: 'Gap between moving averages',
  efficiency_erSlow: 'Directional efficiency',
  volume_relativeVolume5To30: 'Five-minute volume relative to the last 30 minutes',
  timing_observationAge: 'Price observation age',
  timing_forecastLead: 'Time before opening',
  legProgress: 'Recent impulse relative to the average',
  correctionDepth: 'Depth of the last pullback',
  trendAge: 'Trend duration',
  structuralRisk: 'Structural vulnerability',
  boundaryResponse: 'Change in rejection strength',
  higherPersistence: 'Persistence on the longer timeframe',
  frameTransition: 'Short-term pressure against the larger trend',
  objectiveBalance: 'Difference in distance to the two objectives',
  targetDistance: 'Distance from the settlement target',
  invalidationBalance: 'Difference in distance to invalidation levels',
};

export const contributionLabel = (feature) => {
  const key = feature.replace(/ \(missing\)$/, '');
  const words = contextWords(key)
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .toLowerCase();
  const label = contributionLabels[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
  return label + (key === feature ? '' : ' (missing)');
};

export const modelLabels = {
  A: 'A · V2',
  B: 'B · V3',
  C: 'C · Trend and impulse',
  D: 'D · Structure and levels',
  E: 'E · Timeframes',
  F: 'F · Competing scenarios',
  G: 'G · Combined context',
  H: 'H · Raw market inputs',
  base: 'Statistical baseline',
  boosted: 'Gradient boosting',
  expanded: 'Expanded research',
  pressure: 'With market pressure',
  analog: 'Historical matches',
};

// The chart and the explanation must use the same receipt, even across a round change.
export const readContextAt = (record, now) => {
  const { round, contextual } = record ?? {};
  if (!round || !contextual) return null;
  return contextual.provenance === 'prospective' &&
    contextual.startsAt === round.startsAt &&
    contextual.expiresAt === round.expiresAt &&
    contextual.issuedAt <= now &&
    validContextTiming(contextual)
    ? contextual
    : null;
};
