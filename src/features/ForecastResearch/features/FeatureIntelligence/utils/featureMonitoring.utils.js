import {
  groupMetrics,
  hasSide,
  measureAgreement,
} from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import {
  mean,
  scoreProbabilities,
} from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { summarizeSensitivity } from './predictionExplanation.utils';

const confidence = ({ probabilityUp: p }) => (Number.isFinite(p) ? Math.max(p, 1 - p) : null);
export const confidenceBand = (row) => {
  const p = confidence(row);
  return p === null
    ? 'Unavailable'
    : p < 0.525
      ? '50–52.5%'
      : p < 0.55
        ? '52.5–55%'
        : p < 0.6
          ? '55–60%'
          : '60–100%';
};

export const correlation = (pairs) => {
  const complete = pairs.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const xMean = mean(complete.map(([x]) => x)),
    yMean = mean(complete.map(([, y]) => y));
  let xx = 0,
    yy = 0,
    xy = 0;
  for (const [x, y] of complete) {
    xx += (x - xMean) ** 2;
    yy += (y - yMean) ** 2;
    xy += (x - xMean) * (y - yMean);
  }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
};

const pairMetrics = (rows) => {
  const {
    shared,
    agreement,
    disagreement,
    scored,
    bothIncorrect,
    v2Only,
    v3Only,
    kappa,
    v2UpRate,
    v3UpRate,
  } = measureAgreement(rows);
  return {
    shared,
    agreement,
    disagreement,
    scored,
    bothIncorrect,
    corrected: v3Only,
    spoiled: v2Only,
    kappa,
    correlation: correlation(rows.map((row) => [row.leftProbability, row.probabilityUp])),
    leftUpRate: v2UpRate,
    rightUpRate: v3UpRate,
  };
};
const tripleMetrics = (rows) => {
  const same = (row) => row.direction === row.v2Direction && row.direction === row.third;
  const scored = rows.filter((row) => hasSide(row.outcome));
  return {
    shared: rows.length,
    agreement: mean(rows.map((row) => Number(same(row)))),
    disagreement: mean(rows.map((row) => Number(!same(row)))),
    scored: scored.length,
    bothIncorrect: scored.filter((row) => same(row) && row.direction !== row.outcome).length,
    corrected: null,
    spoiled: null,
    kappa: null,
    correlation: null,
    leftUpRate: null,
    rightUpRate: null,
  };
};

// A checkpoint is a comparison stratum, never an extra independent round.
// Compare every settlement head to the controls at the same scheduled start.
export const comparePredictions = (calls) => {
  const groups = new Map();
  const append = (left, right, third) => {
    const label = third ? [left.label, right.label, third.label].join(' / ') : left.label;
    const other = third ? 'All three' : right.label;
    const key = JSON.stringify([label, other]);
    const group = groups.get(key) ?? {
      left: label,
      right: other,
      rows: [],
      metrics: third ? tripleMetrics : pairMetrics,
    };
    const matched = [left, right, ...(third ? [third] : [])];
    group.rows.push({
      v2Direction: left.direction,
      leftProbability: left.probabilityUp,
      direction: right.direction,
      probabilityUp: right.probabilityUp,
      outcome: matched.every((row) => row.outcome === right.outcome) ? right.outcome : null,
      third: third?.direction,
      regime: right.regime,
      maturity: right.maturity,
      checkpoint: right.checkpoint,
    });
    groups.set(key, group);
  };
  for (const round of Object.values(Object.groupBy(calls, (row) => row.startsAt))) {
    const v2 = round.find((row) => row.kind === 'rules');
    const v3 = round.find((row) => row.kind === 'v3' || row.kind === 'archive');
    if (v2 && v3) append(v2, v3);
    for (const head of round.filter((row) => row.kind === 'context')) {
      if (v2) append(v2, head);
      if (v3) append(v3, head);
      if (v2 && v3) append(v2, head, v3);
    }
  }
  return Array.from(groups.values(), ({ left, right, rows, metrics }) => {
    const grouped = (key) => groupMetrics(rows, key, metrics);
    return {
      left,
      right,
      ...metrics(rows),
      byRegime: grouped((row) => row.regime ?? 'Unknown'),
      byConfidence: grouped(confidenceBand),
      byMaturity: grouped((row) => row.maturity ?? 'Unknown'),
      byCheckpoint: grouped((row) => row.checkpoint ?? 'Opening'),
    };
  });
};

const scorePeriod = (calls) => {
  const scored = calls.filter((row) => hasSide(row.outcome));
  const { ece } = scoreProbabilities(scored);
  const comparison = measureAgreement(calls);
  return {
    first: calls[0]?.startsAt,
    last: calls.at(-1)?.startsAt,
    count: calls.length,
    scored: scored.length,
    confidence: mean(scored.map(confidence).filter(Number.isFinite)),
    accuracy: mean(scored.map((row) => Number(row.direction === row.outcome))),
    ece,
    disagreement: comparison.disagreement,
    byRegime: groupMetrics(
      scored,
      (row) => row.regime ?? 'Unknown',
      (rows) => ({
        scored: rows.length,
        accuracy: mean(rows.map((row) => Number(row.direction === row.outcome))),
      }),
    ),
    sensitivity: summarizeSensitivity(calls),
  };
};

const termHistory = (calls) =>
  calls.map((call) => {
    const effects = new Map();
    for (const term of call.explanation?.terms ?? [])
      effects.set(term.key, (effects.get(term.key) ?? 0) + term.effect);
    return {
      values: call.features,
      effects,
      y: hasSide(call.outcome) ? Number(call.outcome === 'UP') : null,
    };
  });
const distribution = (history, key) => {
  const values = history.map((row) => row.values[key]).filter(Number.isFinite);
  const effects = history.map((row) => row.effects.get(key)).filter(Number.isFinite);
  const average = mean(values);
  return {
    mean: average,
    sd: values.length ? Math.sqrt(mean(values.map((x) => (x - average) ** 2))) : null,
    association: correlation(history.map((row) => [row.values[key], row.y])),
    missing: history.length ? 1 - values.length / history.length : null,
    effect: mean(effects),
    importance: mean(effects.map(Math.abs)),
  };
};

const fittedKeys = (fit) => {
  const keys = new Map();
  const select = (index) => {
    const column = fit.columns[index];
    if (!keys.has(column.key) || !column.missingFlag)
      keys.set(column.key, column.missingFlag ? null : (fit.weights?.[index] ?? null));
  };
  const visit = (node) => {
    if (node.index === undefined) return;
    select(node.index);
    visit(node.left);
    visit(node.right);
  };
  if (fit.algorithm === 'boosted') fit.trees.forEach(visit);
  else fit.columns.forEach((_, i) => select(i));
  return keys;
};

// Warnings are review prompts with descriptive thresholds. No fitting,
// direction changes, rollback or promotion policy reads this report.
export const reviewDrift = (calls, models) => {
  const warnings = [];
  const middle = Math.floor(calls.length / 2);
  const halves = [calls.slice(0, middle), calls.slice(middle)];
  const [before, after] = halves.map(termHistory);
  const periods = halves.map(scorePeriod);
  const [early, late] = periods;
  const fits = models.map(fittedKeys);
  const latest = fits.at(-1);
  const previous = fits.at(-2);
  const keys = new Set([
    ...calls.flatMap((row) => Object.keys(row.features)),
    ...fits.flatMap((fit) => [...fit.keys()]),
  ]);
  const features = Array.from(keys, (key) => {
    const old = distribution(before, key);
    const current = distribution(after, key);
    const selectionRate = mean(fits.map((fit) => Number(fit.has(key))));
    const previousCoefficient = previous?.get(key) ?? null,
      coefficient = latest?.get(key) ?? null;
    if (previousCoefficient * coefficient < 0) warnings.push(key + ' changed coefficient sign.');
    if (previous && previous.has(key) !== latest.has(key))
      warnings.push(key + ' changed selection in the latest fit.');
    if (before.length >= 96 && current.missing - old.missing >= 0.2)
      warnings.push(key + ' missingness increased by at least 20 percentage points.');
    if (before.length >= 96 && old.missing === 1 && current.missing <= 0.5 && selectionRate === 0)
      warnings.push(key + ' became available but has never been selected.');
    if (
      early.scored >= 96 &&
      late.scored >= 96 &&
      old.association * current.association < 0 &&
      Math.min(Math.abs(old.association), Math.abs(current.association)) >= 0.15
    )
      warnings.push(key + ' reversed its observed association with settlement.');
    return {
      key,
      selectionRate,
      previousCoefficient,
      coefficient,
      previousMean: old.mean,
      previousMissing: old.missing,
      previousImportance: old.importance,
      previousEffect: old.effect,
      previousSd: old.sd,
      previousAssociation: old.association,
      ...current,
    };
  });
  if (early.scored >= 96 && late.scored >= 96) {
    if (late.ece - early.ece >= 0.05)
      warnings.push('Calibration error rose by at least five percentage points.');
    if (late.confidence > early.confidence && late.accuracy < early.accuracy)
      warnings.push('Average confidence increased while accuracy fell.');
    for (const group of late.sensitivity)
      if (
        group.family.startsWith('Input · ') &&
        group.count >= 96 &&
        group.dominant >= group.count / 2
      )
        warnings.push(
          group.family +
            ' supplied at least half the absolute contributions in at least half its calls.',
        );
  }
  return { warnings, periods: periods.filter((row) => row.count), features, fits: fits.length };
};
