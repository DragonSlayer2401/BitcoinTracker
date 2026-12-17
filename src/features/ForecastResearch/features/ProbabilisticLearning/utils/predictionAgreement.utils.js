import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils';
import { compareMethod, isProbability, mean, scoreProbabilities } from './probabilityScores.utils';

export const hasSide = (side) => side === 'UP' || side === 'DOWN';
export const groupMetrics = (rows, key, describe) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(rows, key)).map(([label, group]) => [label, describe(group)]),
  );
const count = (rows, condition) => rows.filter(condition).length;
const rate = (n, total) => (total ? n / total : null);

// Pending rounds contribute to the prediction marginals, never to correctness.
export const measureAgreement = (rows) => {
  const paired = rows.filter(
    ({ v2Direction, direction }) => hasSide(v2Direction) && hasSide(direction),
  );
  const shared = paired.length;
  const identical = count(paired, (row) => row.v2Direction === row.direction);
  const v2Up = count(paired, (row) => row.v2Direction === 'UP');
  const v3Up = count(paired, (row) => row.direction === 'UP');
  const expected = rate(v2Up * v3Up + (shared - v2Up) * (shared - v3Up), shared ** 2);
  const verified = paired.filter((row) => hasSide(row.outcome));
  const scored = verified.length;
  const bothCorrect = count(
    verified,
    (row) => row.v2Direction === row.direction && row.direction === row.outcome,
  );
  const bothIncorrect = count(
    verified,
    (row) => row.v2Direction === row.direction && row.direction !== row.outcome,
  );
  const v2Only = count(
    verified,
    (row) => row.v2Direction !== row.direction && row.v2Direction === row.outcome,
  );
  const v3Only = scored - bothCorrect - bothIncorrect - v2Only;
  return {
    shared,
    identical,
    agreement: rate(identical, shared),
    opposing: shared - identical,
    disagreement: rate(shared - identical, shared),
    v2Up,
    v3Up,
    v2UpRate: rate(v2Up, shared),
    v3UpRate: rate(v3Up, shared),
    expected,
    kappa: !shared || expected === 1 ? null : (identical / shared - expected) / (1 - expected),
    scored,
    unscored: shared - scored,
    bothCorrect,
    bothIncorrect,
    v2Only,
    v3Only,
    v2Accuracy: rate(bothCorrect + v2Only, scored),
    v3Accuracy: rate(bothCorrect + v3Only, scored),
  };
};

const confidenceRange = ({ probabilityUp }) => {
  if (!isProbability(probabilityUp)) return 'unknown';
  const confidence = Math.max(probabilityUp, 1 - probabilityUp);
  if (confidence < 0.525) return '[50,52.5)';
  if (confidence < 0.55) return '[52.5,55)';
  return confidence < 0.6 ? '[55,60)' : '[60,100]';
};

export const describeAgreement = (rows) => {
  const pairs = rows.filter((row) => hasSide(row.direction) && hasSide(row.v2Direction));
  const grouped = (key) => groupMetrics(pairs, key, measureAgreement);
  return {
    ...measureAgreement(pairs),
    byIncumbent: grouped((row) => row.v2Version),
    byChartRegime: grouped((row) => row.chartRegime ?? 'unknown'),
    byMarketRegime: grouped((row) => row.regime ?? 'unknown'),
    byV3Confidence: grouped(confidenceRange),
    byMethod: grouped((row) => row.technical?.trend?.method ?? 'unknown'),
    bySide: grouped((row) => row.v2Direction),
    byV3Side: grouped((row) => row.direction),
    pairedGain: compareMethod(
      pairs.map((row) => ({
        ...row,
        predictions: { incumbent: row.v2Direction, candidate: row.direction },
      })),
      'incumbent',
      'candidate',
    ).accuracyGain,
  };
};

export const describeProbabilities = (rows) => {
  const predictions = rows.filter((row) => isProbability(row.probabilityUp));
  const values = predictions.map((row) => row.probabilityUp).sort((a, b) => a - b);
  const quantile = (fraction) => {
    if (!values.length) return null;
    const index = (values.length - 1) * fraction;
    const i = Math.floor(index);
    return values[i] + (index - i) * (values[Math.ceil(index)] - values[i]);
  };
  const { calibration, ...scores } = scoreProbabilities(predictions);
  return {
    issued: values.length,
    up: count(predictions, (row) => row.probabilityUp >= 0.5),
    mean: mean(values),
    meanDistance: mean(values.map((value) => Math.abs(value - 0.5))),
    min: quantile(0),
    p10: quantile(0.1),
    median: quantile(0.5),
    p90: quantile(0.9),
    max: quantile(1),
    ...scores,
    calibration: calibration.filter((bin) => bin.scored),
  };
};

// Within each incumbent side and version, does a higher candidate score actually
// rank an UP settlement above a DOWN? Ties count half. Pairs are not independent.
const rankWithinSides = (eligible) => {
  const strata = groupMetrics(
    eligible,
    (row) => row.v2Version + '/' + row.v2Direction,
    (group) => {
      // Input remains in ascending score order through grouping and block deletion.
      let down = 0;
      let concordant = 0;
      for (let i = 0; i < group.length;) {
        const start = i;
        let tiedDown = 0;
        while (i < group.length && group[i].score === group[start].score) {
          if (group[i].outcome === 'DOWN') tiedDown++;
          i++;
        }
        concordant += (i - start - tiedDown) * (down + tiedDown / 2);
        down += tiedDown;
      }
      const up = group.length - down;
      const pairs = up * down;
      return {
        up,
        down,
        pairs,
        concordant,
        auc: rate(concordant, pairs),
      };
    },
  );
  const total = (key) => Object.values(strata).reduce((sum, group) => sum + group[key], 0);
  return { strata, auc: rate(total('concordant'), total('pairs')) };
};

export const conditionalRanking = (rows, score) => {
  const eligible = rows
    .filter(
      (row) => hasSide(row.v2Direction) && hasSide(row.outcome) && Number.isFinite(score(row)),
    )
    .map((row) => ({
      startsAt: row.startsAt,
      outcome: row.outcome,
      v2Version: row.v2Version,
      v2Direction: row.v2Direction,
      score: score(row),
    }))
    .sort((a, b) => a.score - b.score);
  const ranking = rankWithinSides(eligible);
  // Leave out a whole two-hour block at a time. Recompute pair counts and
  // weights on each deletion instead of treating rank comparisons as trials.
  const blockOf = (row) => Math.floor(row.startsAt / 7_200_000);
  const blocks = [...new Set(eligible.map(blockOf))];
  const estimate = { ...ranking, blocks: blocks.length, jackknifeInterval: null };
  if (ranking.auc === null || blocks.length < 8) return estimate;
  const values = blocks.map(
    (block) => rankWithinSides(eligible.filter((row) => blockOf(row) !== block)).auc,
  );
  if (!values.every(Number.isFinite)) return estimate;
  const center = mean(values);
  const variance = (blocks.length - 1) * mean(values.map((value) => (value - center) ** 2));
  const margin = 1.96 * Math.sqrt(variance);
  estimate.jackknifeInterval = [
    Math.max(0, ranking.auc - margin),
    Math.min(1, ranking.auc + margin),
  ];
  return estimate;
};

export const describeCalls = (rows) => {
  const calls = rows.filter((row) => hasSide(row.direction));
  const settled = calls.filter((row) => hasSide(row.outcome));
  return {
    ...describeAgreement(calls),
    probabilities: describeProbabilities(calls),
    conditionalRanking: conditionalRanking(calls, (row) => row.probabilityUp),
    alwaysUp: getAccuracyScore(
      count(settled, (row) => row.outcome === 'UP'),
      settled.length,
    ),
    v3OnlyIssued: count(calls, (row) => !hasSide(row.v2Direction)),
  };
};
