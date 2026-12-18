import { groupMetrics, hasSide } from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import { confidenceBand } from './featureMonitoring.utils';

const pathEvents = {
  failedContinuation: 'Failed continuation',
  reversal: 'Settlement opposite prior trend',
  breakoutFailure: 'False breakout',
  structuralBreak: 'Structural break',
  changeOfCharacter: 'Structure changed',
  downsideAcceptance: 'Support failure',
  resistanceRejection: 'Resistance rejection',
  trendToExhaustion: 'Trend exhaustion',
  lowToExpansion: 'Volatility expansion',
  nearOpen: 'Settlement within ¼ volatility unit',
  insufficientMovement: 'Insufficient movement to cross target',
  trendToConsolidation: 'Trend to consolidation',
  rangeToBreakout: 'Range to breakout',
  bullishToBearish: 'Bullish to bearish',
  bearishToBullish: 'Bearish to bullish',
};

// Data on the far side of issuance enters only through this outcome join.
// Excursions cover complete observed minutes. A missing path is not a miss.
export const settlementReview = (call, observation, monitoring = [], hit85 = null) => {
  const { outcome, regime, setup, direction, issuedAt, contradictions } = call;
  if (!hasSide(outcome)) return null;
  const up = direction === 'UP';
  const {
    evidence,
    features,
    hypotheses,
    events = {},
    price = observation.anchor?.price,
  } = observation;
  const sameSide = up ? 'bullish' : 'bearish';
  const otherSide = up ? 'bearish' : 'bullish';
  const path = evidence?.paths?.find((item) => item.kind === evidence.primaryPath);
  const scenario = hypotheses?.[sameSide] ?? (path?.direction === sameSide ? path : null);
  const opposite = hypotheses?.[otherSide];
  const bars = observation.pathBars?.filter((bar) => bar.startAt >= issuedAt);
  const complete = bars?.length && observation.pathBars.length === 15 && Number.isFinite(price);
  const high = complete ? Math.max(...bars.map((bar) => bar.high)) : null;
  const low = complete ? Math.min(...bars.map((bar) => bar.low)) : null;
  const maximumUp = observation.maximumUp ?? (complete ? Math.max(0, high - price) : null);
  const maximumDown = observation.maximumDown ?? (complete ? Math.max(0, price - low) : null);
  const favorable = up ? maximumUp : maximumDown;
  const adverse = up ? maximumDown : maximumUp;
  const touched = (level, distance, above) =>
    Number.isFinite(distance) && level > 0 && (above ? level > price : level < price)
      ? distance >= Math.abs(level - price)
      : null;
  const objectiveReached = touched(scenario?.objective, favorable, up);
  const opposing = touched(opposite?.objective, adverse, !up);
  const invalidated = touched(scenario?.invalidation, adverse, !up);
  const labels = new Set(
    Object.keys(pathEvents)
      .filter((key) => events[key] === true)
      .map((key) => pathEvents[key]),
  );
  const following = monitoring.filter((row) => row.observed_at > issuedAt);
  if (regime && following.some((row) => row.regime && row.regime !== regime))
    labels.add('Regime changed');
  if (following.some((row) => row.flow * features.pressure_spot < 0))
    labels.add('Spot pressure reversed');
  if (invalidated) labels.add('Invalidation level touched');
  if (complete) {
    const last = bars.at(-1).close;
    const target = observation.officialTarget ?? observation.target;
    if (target > 0 && last >= target !== (outcome === 'UP'))
      labels.add('Coinbase close and official settlement on different sides');
    if (evidence?.support > 0 && last < evidence.support && price >= evidence.support)
      labels.add('Support failure');
    if (evidence?.resistance > price && high >= evidence.resistance && last < evidence.resistance)
      labels.add('Resistance rejection');
    if (scenario?.kind?.startsWith('trend_') && (last - price) * (up ? 1 : -1) < 0)
      labels.add('Failed continuation');
    if (scenario?.kind === 'breakout' && last <= evidence.resistance && high > evidence.resistance)
      labels.add('False breakout');
    if (scenario?.kind === 'breakdown' && last >= evidence.support && low < evidence.support)
      labels.add('False breakout');
  }
  const difference =
    observation.difference ??
    (Number.isFinite(observation.close) && observation.target > 0
      ? observation.close - observation.target
      : null);
  return {
    outcome,
    difference,
    favorable,
    adverse,
    hit85,
    objectiveReached,
    invalidated,
    expected: objectiveReached,
    opposing,
    regime,
    setup,
    events: [...labels],
    contradictions,
    settlementHash: observation.settlementHash,
  };
};

const performance = (rows) => ({
  scored: rows.length,
  failed: rows.filter((row) => row.outcome !== row.direction).length,
});
const occurrences = (rows, getLabels) => {
  const tagged = rows.flatMap((row) =>
    [...new Set(getLabels(row))].map((label) => ({
      label,
      direction: row.direction,
      outcome: row.outcome,
    })),
  );
  return groupMetrics(tagged, (row) => row.label, performance);
};

export const summarizeFailures = (calls) =>
  Object.entries(
    Object.groupBy(
      calls.filter((row) => row.review),
      (row) => row.modelId,
    ),
  ).map(([modelId, rows]) => ({
    modelId,
    ...performance(rows),
    byRegime: groupMetrics(rows, (row) => row.regime ?? 'Unknown', performance),
    bySetup: groupMetrics(rows, (row) => row.setup ?? 'Unknown', performance),
    byConfidence: groupMetrics(rows, confidenceBand, performance),
    byEvent: occurrences(rows, (row) => row.review.events),
    byContradiction: occurrences(rows, (row) => row.contradictions),
    examples: rows
      .filter((row) => row.outcome !== row.direction)
      .slice(-12)
      .reverse()
      .map((row) => row.id),
  }));
