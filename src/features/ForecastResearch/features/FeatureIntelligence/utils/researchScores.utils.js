import jStat from 'jstat';
import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils';
import {
  isProbability,
  mean,
  pairedInterval,
  scoreProbabilities,
  squaredError,
} from '../../ProbabilisticLearning/utils/probabilityScores.utils';

const block = (row) => Math.floor(row.startsAt / 7_200_000);
const up = (row) => Number(row.outcome === 'UP');

const summarizeGroups = (rows, field, summarize) => {
  const groups = new Map();
  for (const row of rows) {
    const name = row[field];
    if (name == null) continue;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  return Object.fromEntries([...groups].map(([name, group]) => [name, summarize(group)]));
};

const slices = (rows, summarize) => ({
  periods: summarizeGroups(rows, 'period', summarize),
  regimes: summarizeGroups(rows, 'regime', summarize),
  volatility: summarizeGroups(rows, 'volatility', summarize),
});

// Approximate perfect dependence inside each two-hour UTC block. The
// effective size is Kish's formula applied to the occupied block sizes.
const describeRate = (observed, key, threshold, outcome = up) => {
  const matched = observed.filter((row) => row.features[key] > threshold);
  const count = matched.length;
  const blocks = new Map();
  for (const row of matched) blocks.set(block(row), (blocks.get(block(row)) ?? 0) + 1);
  const sumSquares = [...blocks.values()].reduce((sum, size) => sum + size ** 2, 0);
  const effective = count ? count ** 2 / sumSquares : 0;
  const upRate = mean(matched.map(outcome));
  const baseline = mean(observed.map(outcome));
  return {
    observed: observed.length,
    count,
    blocks: blocks.size,
    effective,
    upRate,
    downRate: count ? 1 - upRate : null,
    baseline,
    difference: count ? upRate - baseline : null,
    interval: count ? getAccuracyScore(upRate * effective, effective).interval : null,
  };
};

export const describeFeature = (rows, key, threshold, event, asOf) => {
  const observed = rows.filter((row) => Number.isFinite(row.features[key]));
  if (!observed.length) return null;
  const summary = (group) => describeRate(group, key, threshold);
  const description = { threshold, ...summary(observed), ...slices(observed, summary) };
  if (event) {
    const known = observed.filter(
      ({ source }) =>
        typeof source?.events?.[event] === 'boolean' &&
        (event !== 'breakoutFailure' || source.breakDirection === 1) &&
        (!event.startsWith('breakout') ||
          (Number.isSafeInteger(source.pathAvailableAt) &&
            source.pathAvailableAt >= source.expiresAt &&
            source.pathAvailableAt <= asOf)),
    );
    const rates = describeRate(known, key, threshold, ({ source }) => Number(source.events[event]));
    description.event = {
      name: event,
      observed: rates.observed,
      count: rates.count,
      rate: rates.upRate,
      effective: rates.effective,
      baseline: rates.baseline,
      difference: rates.difference,
      interval: rates.interval,
    };
  }
  return description;
};

const brierChange = ({ probabilityUp, reference, outcome }) =>
  squaredError(probabilityUp, outcome) - squaredError(reference, outcome);

// Pre-specified, two-sided block sign test. Exact zero changes do not vote.
// Subgroups and descriptive rates never earn a significance designation.
const assess = (pairs, alpha) => {
  const changes = new Map();
  for (const row of pairs) {
    const id = block(row);
    changes.set(id, (changes.get(id) ?? 0) + brierChange(row));
  }
  const better = [...changes.values()].filter((v) => v < 0).length;
  const worse = [...changes.values()].filter((v) => v > 0).length;
  const n = better + worse;
  const p = n
    ? Math.min(1, 2 * jStat.ibeta(0.5, Math.max(better, worse), Math.min(better, worse) + 1))
    : null;
  const change = mean(pairs.map(brierChange));
  const supported = Boolean(alpha && n >= 8 && p <= alpha && change * (better - worse) < 0);
  const assessment =
    changes.size < 8
      ? 'Insufficient held-out blocks'
      : change === 0
        ? 'No observed Brier change'
        : (supported ? 'Block test supports ' : 'Descriptive only · ') +
          (change < 0 ? 'lower Brier loss' : 'higher Brier loss');
  return { better, worse, p, alpha, supported, assessment };
};

export const summarizeScores = (rows) => {
  const { scored, accuracy, brier, logLoss, ece } = scoreProbabilities(rows);
  return { count: scored, accuracy, brier, logLoss, ece };
};

export const summarizeSingle = (pairs, alpha) =>
  pairs.length
    ? {
        ...summarizeScores(pairs),
        brierDelta: mean(pairs.map(brierChange)),
        ...assess(pairs, alpha),
      }
    : null;

const side = (value) => (value >= 0.5 ? 'UP' : 'DOWN');
const comparable = (row) => isProbability(row.reference) && isProbability(row.probabilityUp);
const differences = (rows) => {
  const pairs = rows.filter(comparable);
  const candidate = summarizeScores(pairs);
  const reference = summarizeScores(
    pairs.map((row) => ({
      probabilityUp: row.reference,
      outcome: row.outcome,
    })),
  );
  const count = pairs.length;
  const net = [];
  let corrected = 0,
    spoiled = 0;
  for (const row of pairs) {
    const proposed = side(row.probabilityUp);
    const control = side(row.reference);
    if (proposed !== control) {
      if (proposed === row.outcome) corrected++;
      else spoiled++;
    }
    const proposedNet = row.execution?.[proposed]?.net;
    const controlNet = row.execution?.[control]?.net;
    if (Number.isFinite(proposedNet) && Number.isFinite(controlNet))
      net.push(proposedNet - controlNet);
  }
  const delta = (name) => (count ? candidate[name] - reference[name] : null);
  return {
    opportunities: rows.length,
    count,
    corrected,
    spoiled,
    disagreement: count ? (corrected + spoiled) / count : null,
    coverage: mean(
      rows.map(
        (row) => Number(isProbability(row.probabilityUp)) - Number(isProbability(row.reference)),
      ),
    ),
    accuracy: delta('accuracy'),
    brier: delta('brier'),
    logLoss: delta('logLoss'),
    ece: delta('ece'),
    upRate: mean(
      pairs.map((row) => Number(row.probabilityUp >= 0.5) - Number(row.reference >= 0.5)),
    ),
    net: mean(net),
    netCount: net.length,
  };
};

export const compareResearch = (family, rows, alpha, unavailable) => {
  const pairs = rows.filter(comparable);
  return {
    family,
    ...differences(rows),
    ...assess(pairs, alpha),
    ...(!pairs.length && {
      assessment: rows.length ? 'No paired probabilities' : unavailable,
    }),
    ...slices(rows, differences),
    brierInterval: pairedInterval(pairs, brierChange).interval,
  };
};
