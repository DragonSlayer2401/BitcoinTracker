import { getAccuracyScore } from '@/features/ForecastResearch/features/DirectionalLearning/utils/accuracyScore.utils';
import {
  average,
  standardDeviation,
} from '../../ProbabilisticForecast/utils/distributionStats.utils';
import { firstPassage } from './contextOutcomes.utils';

const finite = Number.isFinite;
const total = (rows, project) => rows.reduce((sum, row) => sum + project(row), 0);
const effective = (rows) => {
  const weight = total(rows, (item) => item.weight);
  return weight ? weight ** 2 / total(rows, (item) => item.weight ** 2) : 0;
};
// At least 40 effective cases (worst-case independent standard error ~8pp).
// Distances, not ranks alone, can reject even the nearest available case.
const minimum = 40;
const weightedMean = (items, project) => {
  const usable = items.filter((item) => finite(project(item)));
  if (effective(usable) < minimum) return null;
  return (
    total(usable, (item) => item.weight * project(item)) / total(usable, (item) => item.weight)
  );
};
const rate = (items, project) =>
  weightedMean(items, (item) => {
    const value = project(item);
    return typeof value === 'boolean' ? Number(value) : null;
  });
const percentile = (items, project, p) => {
  const usable = items
    .filter((item) => finite(project(item)))
    .sort((a, b) => project(a) - project(b));
  if (effective(usable) < minimum) return null;
  let remaining = p * total(usable, (item) => item.weight);
  for (const item of usable) if ((remaining -= item.weight) <= 0) return project(item);
  return null;
};

export const analogSignature = (row) => {
  const f = row.features;
  const { price, scale, technical } = row;
  return {
    volatility: f.volatility_atrPercentile,
    logVolatility: row.sigma > 0 ? Math.log(row.sigma) : null,
    duration: finite(technical.trend.durationSeconds)
      ? Math.log1p(technical.trend.durationSeconds)
      : null,
    leg: f.legProgress,
    correction: f.correctionDepth,
    efficiency: f.trendEfficiency,
    structure: f.structuralRisk,
    support:
      scale && technical.support?.currentLevel
        ? (price - technical.support.currentLevel) / scale
        : null,
    resistance:
      scale && technical.resistance?.currentLevel
        ? (technical.resistance.currentLevel - price) / scale
        : null,
    momentum: row.sigma > 0 && finite(f.momentum_return5) ? f.momentum_return5 / row.sigma : null,
    breakout: f.breakAcceptance,
    pattern: f.pattern_maturity,
    frames: f.frameTransition,
    pressure: f.spotResponse,
    target: f.targetDistance,
  };
};
const groups = [
  ['volatility', 'logVolatility', 'target'],
  ['duration', 'leg', 'correction', 'efficiency'],
  ['support', 'resistance', 'structure', 'breakout'],
  ['momentum', 'pattern', 'frames', 'pressure'],
];
const comparable = (row, history) => {
  const byRound = new Map();
  for (const prior of history) {
    if (
      prior.checkpoint !== row.checkpoint ||
      prior.featureSchemaVersion !== row.featureSchemaVersion ||
      !(
        prior.expiresAt <= row.decisionAt &&
        prior.expiresAt === prior.startsAt + 900000 &&
        prior.decisionAt <= prior.issuedAt &&
        prior.issuedAt < prior.expiresAt &&
        prior.settledAt >= prior.expiresAt &&
        prior.settledAt <= row.decisionAt
      ) ||
      !['UP', 'DOWN'].includes(prior.direction) ||
      !prior.signature ||
      !prior.events ||
      prior.trendDirection !== row.trendDirection ||
      prior.regime !== row.regime ||
      !row.scale ||
      !prior.scale ||
      Math.abs(prior.expiresAt - prior.decisionAt - (row.expiresAt - row.decisionAt)) > 30000 ||
      !!prior.target !== !!row.target ||
      (prior.pathAvailableAt != null && prior.pathAvailableAt > row.decisionAt)
    )
      continue;
    byRound.set(prior.startsAt, byRound.has(prior.startsAt) ? null : prior);
  }
  const eligible = [...byRound.values()].filter(Boolean);
  if (!eligible.length) return [];
  const current = row.signature;
  const scales = {};
  for (const key of Object.keys(current)) {
    if (!finite(current[key])) continue;
    const values = eligible.map((item) => item.signature[key]).filter(finite);
    const spread = standardDeviation(values);
    scales[key] = spread > 1e-8 ? spread : null;
  }
  const neighbors = [];
  for (const prior of eligible) {
    const errors = [];
    let shared = 0;
    for (const group of groups) {
      const delta = [];
      for (const key of group) {
        if (!finite(current[key])) continue;
        const other = prior.signature[key];
        if (!finite(other)) {
          delta.push(1);
          continue;
        }
        const difference = Math.abs(current[key] - other);
        const z = scales[key] ? difference / scales[key] : difference > 1e-6 ? 3 : 0;
        delta.push(z * z);
        shared++;
      }
      if (delta.length) errors.push(average(delta));
    }
    const squared = average(errors);
    if (shared < 5 || errors.length < 3 || squared > 1.5 || Math.max(...errors) > 4) continue;
    neighbors.push({ ...prior, weight: Math.exp(-squared / 2), squared });
  }
  neighbors.sort((a, b) => a.squared - b.squared || b.startsAt - a.startsAt);
  const limit = neighbors[127]?.squared ?? Infinity;
  return neighbors.filter((item) => item.squared <= limit);
};

export const evaluateCases = (row, cases, history) => {
  const matches = comparable(row, history);
  const n = effective(matches);
  const probabilityUp = rate(matches, (item) => item.direction === 'UP');
  const keys = new Set(matches.flatMap((item) => Object.keys(item.events)));
  const eventMatches = (key, item) => {
    if (['breakoutSuccess', 'breakoutFailure'].includes(key))
      return !!row.breakDirection && row.breakDirection === item.breakDirection;
    if (key === 'failedReversalToContinuation') return row.maturity === 'failed_reversal';
    if (key === 'lowToExpansion') return row.volatility === 'low';
    if (key === 'highToStable') return ['elevated', 'extreme'].includes(row.volatility);
    return true;
  };
  const outcomes = Object.fromEntries(
    [...keys].map((key) => {
      const usable = matches.filter(
        (item) => typeof item.events[key] === 'boolean' && eventMatches(key, item),
      );
      return [
        key,
        {
          count: usable.length,
          effectiveCount: effective(usable),
          probability: rate(usable, (item) => item.events[key]),
        },
      ];
    }),
  );
  const event = (key) => outcomes[key]?.probability ?? null;
  const closing = (item) =>
    finite(item.closingMove) ? row.price + (item.closingMove * row.scale) / item.scale : null;
  const analogs = {
    count: matches.length,
    effectiveCount: n,
    probabilityUp,
    probabilityDown: probabilityUp === null ? null : 1 - probabilityUp,
    interval: probabilityUp === null ? null : getAccuracyScore(probabilityUp * n, n).interval,
    settlementRange:
      n >= minimum ? [percentile(matches, closing, 0.1), percentile(matches, closing, 0.9)] : null,
    medianDifference: percentile(matches, (item) => item.difference, 0.5),
    expectedMagnitude: weightedMean(matches, (item) => Math.abs(item.difference)),
    maximumUp: weightedMean(matches, (item) => item.maximumUp),
    maximumDown: weightedMean(matches, (item) => item.maximumDown),
    probabilityReversal: event('reversal'),
    probabilityContinuation: event('continuation'),
    probabilityBreak: event('structuralBreak'),
    probabilityBreakoutSuccess: event('breakoutSuccess'),
    outcomes,
    patternCount: row.pattern ? matches.filter((item) => item.pattern === row.pattern).length : 0,
    patternUp: row.pattern
      ? rate(
          matches.filter((item) => item.pattern === row.pattern),
          (item) => item.direction === 'UP',
        )
      : null,
  };
  const evaluate = (candidate, side) => {
    const paths = matches.map((item) => ({
      ...firstPassage(item, candidate, side),
      weight: item.weight,
    }));
    return {
      ...candidate,
      probabilitySettlement: side === 1 ? probabilityUp : analogs.probabilityDown,
      probabilityReach: rate(paths, (item) => item.reached),
      probabilityInvalidatedFirst: rate(paths, (item) => item.invalidatedFirst),
      secondsToObjective: weightedMean(paths, (item) => item.objective),
      secondsToInvalidation: weightedMean(paths, (item) => item.invalidation),
      pathCount: paths.filter((item) => item.reached != null).length,
      ambiguous: paths.filter((item) => item.ambiguous).length,
      favorableExcursion: side === 1 ? analogs.maximumUp : analogs.maximumDown,
      adverseExcursion: side === 1 ? analogs.maximumDown : analogs.maximumUp,
    };
  };
  return {
    analogs,
    hypotheses: {
      bullish: evaluate(cases.bullish, 1),
      bearish: evaluate(cases.bearish, -1),
      consolidation: {
        probabilityRange: event('range'),
        probabilityContraction: event('contraction'),
        probabilityNearOpen: event('nearOpen'),
        probabilityLateExpansion: event('lateExpansion'),
        probabilityInsufficientMovement: event('insufficientMovement'),
      },
    },
  };
};
