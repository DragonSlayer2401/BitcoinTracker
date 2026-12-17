import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils.js';

export const isProbability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
export const mean = (values) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

export const squaredError = (probabilityUp, outcome) =>
  (probabilityUp - Number(outcome === 'UP')) ** 2;
export const callsUp = (probabilityUp) => probabilityUp >= 0.5;
const correct = ({ probabilityUp, outcome }) => callsUp(probabilityUp) === (outcome === 'UP');
const loss = ({ probabilityUp, outcome }) =>
  -Math.log(Math.max(1e-15, outcome === 'UP' ? probabilityUp : 1 - probabilityUp));

// Wilson intervals describe the bin sample. Paired model differences below
// use time blocks so adjacent decisions do not count as independent evidence.
export const scoreProbabilities = (rows) => {
  const eligible = rows.filter(
    ({ probabilityUp, outcome }) =>
      isProbability(probabilityUp) && ['UP', 'DOWN'].includes(outcome),
  );
  const calibration = Array.from({ length: 10 }, (_, index) => {
    const group = eligible.filter(
      ({ probabilityUp }) => Math.min(9, Math.floor(probabilityUp * 10)) === index,
    );
    const up = group.filter(({ outcome }) => outcome === 'UP').length;
    const { scored, accuracy: observedUp, interval } = getAccuracyScore(up, group.length);
    return {
      from: index / 10,
      to: (index + 1) / 10,
      scored,
      meanProbability: mean(group.map((row) => row.probabilityUp)),
      observedUp,
      interval,
      accuracy: scored ? group.filter(correct).length / scored : null,
    };
  });
  return {
    ...getAccuracyScore(eligible.filter(correct).length, eligible.length),
    brier: mean(eligible.map(({ probabilityUp, outcome }) => squaredError(probabilityUp, outcome))),
    logLoss: mean(eligible.map(loss)),
    ece: eligible.length
      ? calibration.reduce(
          (sum, bin) =>
            sum + (bin.scored ? bin.scored * Math.abs(bin.observedUp - bin.meanProbability) : 0),
          0,
        ) / eligible.length
      : null,
    calibration,
  };
};

const direction = (value) => (isProbability(value) ? (callsUp(value) ? 'UP' : 'DOWN') : value);
export const scoreMethod = (rows, name) => {
  const available = rows.filter(({ predictions }) =>
    ['UP', 'DOWN'].includes(direction(predictions[name])),
  );
  if (available.some(({ predictions }) => typeof predictions[name] === 'string')) {
    const correct = available.filter(
      ({ predictions, outcome }) => predictions[name] === outcome,
    ).length;
    return {
      ...getAccuracyScore(correct, available.length),
      brier: null,
      logLoss: null,
      ece: null,
      calibration: [],
    };
  }
  return scoreProbabilities(
    available.map(({ predictions, outcome }) => ({ probabilityUp: predictions[name], outcome })),
  );
};

// Paired 95% percentile intervals over whole two-hour UTC blocks. Reproducible
// resampling is confined to diagnostics and never affects the time split or fit.
export const pairedInterval = (rows, difference) => {
  const grouped = new Map();
  for (const row of rows) {
    const block = Math.floor(row.startsAt / 7_200_000);
    const pair = grouped.get(block) ?? { count: 0, total: 0 };
    pair.count++;
    pair.total += difference(row);
    grouped.set(block, pair);
  }
  const blocks = [...grouped.values()];
  const estimate = mean(rows.map(difference));
  if (blocks.length < 8) return { estimate, blocks: blocks.length, interval: null };
  let seed = 1;
  const samples = Array.from({ length: 1000 }, () => {
    let total = 0,
      count = 0;
    for (let i = 0; i < blocks.length; i++) {
      seed = (seed * 16807) % 2147483647;
      const block = blocks[Math.floor((seed / 2147483647) * blocks.length)];
      count += block.count;
      total += block.total;
    }
    return total / count;
  }).sort((a, b) => a - b);
  return { estimate, blocks: blocks.length, interval: [samples[24], samples[974]] };
};

export const compareMethod = (rows, name, candidate = 'selected') => {
  const pairs = rows.filter(({ predictions, outcome }) =>
    [outcome, direction(predictions[candidate]), direction(predictions[name])].every((side) =>
      ['UP', 'DOWN'].includes(side),
    ),
  );
  const accuracyDifference = ({ predictions, outcome }) =>
    Number(direction(predictions[candidate]) === outcome) -
    Number(direction(predictions[name]) === outcome);
  return {
    paired: pairs.length,
    corrected: pairs.filter((row) => accuracyDifference(row) > 0).length,
    spoiled: pairs.filter((row) => accuracyDifference(row) < 0).length,
    accuracyGain: pairedInterval(pairs, accuracyDifference),
    brierReduction:
      pairs.length &&
      pairs.every(
        ({ predictions }) =>
          isProbability(predictions[name]) && isProbability(predictions[candidate]),
      )
        ? pairedInterval(
            pairs,
            ({ predictions, outcome }) =>
              squaredError(predictions[name], outcome) -
              squaredError(predictions[candidate], outcome),
          )
        : null,
  };
};
