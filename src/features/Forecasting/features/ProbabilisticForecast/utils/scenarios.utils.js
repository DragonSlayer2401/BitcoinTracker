import jStat from 'jstat';
import { estimateBasis } from './basis.utils';
import {
  average,
  historicalPairs,
  minimumDistributionRows,
  positive,
  quantile,
  standardDeviation,
  summarize,
} from './distributionStats.utils';
import { getPathStudies } from './pathOutcomes.utils';
import { evaluateConflicts, evaluateVolatility } from './volatilityEvaluation.utils';

// Nearest historical windows in standardized continuous coordinates plus
// regime. Use a single pooled sample when a feature is unavailable. Pool
// across regimes so a rare label does not create its own small model.
const comparable = (history, input) => {
  const distances = history.map((row) => ({
    row,
    distance:
      input.evidence?.regime && row.evidence?.regime
        ? Number(input.evidence.regime !== row.evidence.regime)
        : 0,
  }));
  for (const feature of [
    'timing_observationHorizon',
    'volatility_realizedVolatility30',
    'efficiency_erSlow',
    'momentum_return15',
  ]) {
    const current = input.features?.[feature];
    if (!Number.isFinite(current)) continue;
    const values = history.map((row) => row.features?.[feature]).filter(Number.isFinite);
    const scale = standardDeviation(values);
    if (!(scale > 0)) continue;
    const center = average(values);
    for (const entry of distances) {
      const value = entry.row.features?.[feature];
      // Expected squared distance when a predictor is missing under
      // the historical empirical distribution of that predictor.
      entry.distance += Number.isFinite(value)
        ? ((current - value) / scale) ** 2
        : 1 + ((current - center) / scale) ** 2;
    }
  }
  const count = Math.max(minimumDistributionRows, Math.ceil(Math.sqrt(history.length)));
  distances.sort((a, b) => a.distance - b.distance);
  // Keep exact ties rather than choosing based on historical outcome/order.
  return distances
    .filter((entry) => entry.distance <= distances[count - 1].distance)
    .map((entry) => entry.row);
};

const groupScenarios = (rows, cut) => {
  const grouped = { up: [], down: [], lowMovement: [] };
  for (const row of rows) {
    const key =
      Math.abs(row.returnValue) <= cut ? 'lowMovement' : row.returnValue > 0 ? 'up' : 'down';
    grouped[key].push(row);
  }
  return Object.entries(grouped)
    .filter(([, members]) => members.length)
    .map(([name, members]) => {
      const returns = members.map((row) => row.returnValue);
      return {
        name,
        count: members.length,
        weight: members.length / rows.length,
        probabilityUp: average(members.map((row) => Number(row.outcome === 'UP'))),
        expectedReturn: average(returns),
        volatility: standardDeviation(returns),
      };
    });
};

// Resample the two official averages TOGETHER relative to each row's
// observed Coinbase price, retaining dependence and historical basis error.
// The discriminator is trained separately on exact official outcomes.
// Never extend the illustrative technical paths to obtain a settlement.
export const estimateDistribution = (rows, input) => {
  const history = historicalPairs(rows, input.decisionAt);
  const basis = estimateBasis(history, input.decisionAt);
  if (!positive(input.anchor?.price) || input.reason || history.length < minimumDistributionRows)
    return { status: 'insufficient_history', count: history.length, basis };
  const pairs = comparable(history, input);
  const price = input.anchor.price;
  const opening = pairs.map((row) => price * row.openingRatio);
  const closing = pairs.map((row) => price * row.closingRatio);
  const difference = closing.map((value, index) => value - opening[index]);
  const returns = pairs.map((row) => row.returnValue);
  const cut = quantile(
    history.map((row) => Math.abs(row.returnValue)).sort((a, b) => a - b),
    1 / 3,
  );
  const scenarios = groupScenarios(pairs, cut);
  const paths = getPathStudies(history, input);
  return {
    status: 'estimated',
    method: 'paired_official_windows',
    calibrationStatus: 'unvalidated',
    count: pairs.length,
    historyCount: history.length,
    expectedReturn: average(returns),
    volatility: standardDeviation(returns),
    opening: summarize(opening),
    closing: summarize(closing),
    difference: summarize(difference),
    covariance: jStat.covariance(opening, closing),
    lowMovementCut: cut,
    scenarios,
    empiricalProbabilityUp: scenarios.reduce(
      (sum, item) => sum + item.weight * item.probabilityUp,
      0,
    ),
    technicalPaths: paths.studies,
    pattern: paths.pattern,
    patternByRegime: paths.patternByRegime,
    basis,
  };
};

export const evaluateDistributions = (rows, cutoff = Number.MAX_SAFE_INTEGER) => {
  const pairs = historicalPairs(rows, cutoff);
  return {
    status: pairs.length < minimumDistributionRows ? 'insufficient_history' : 'descriptive',
    supplied: rows.length,
    eligible: pairs.length,
    basis: estimateBasis(
      pairs,
      cutoff === Number.MAX_SAFE_INTEGER ? pairs.at(-1)?.settledAt : cutoff,
    ),
    volatility: evaluateVolatility(pairs, comparable),
    conflicts: evaluateConflicts(pairs),
  };
};
