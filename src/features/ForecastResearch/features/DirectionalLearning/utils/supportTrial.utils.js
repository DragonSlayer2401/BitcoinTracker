import { getAccuracyScore } from './accuracyScore.utils';
import { getJournalScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';
import {
  INCUMBENT_OPENING_VERSION,
  SETTLEMENT_GRACE_MS,
  SUPPORT_OPENING_VERSION,
  SUPPORT_TRIAL_ROUNDS,
  SUPPORT_TRIAL_START,
} from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

export const getSupportTrialWindow = (block) => {
  const duration = SUPPORT_TRIAL_ROUNDS * openingRoundDurationMs;
  const startAt = SUPPORT_TRIAL_START + (block - 1) * duration;
  return {
    block,
    startAt,
    endAt: startAt + duration,
    evaluateAt: startAt + duration + SETTLEMENT_GRACE_MS,
  };
};

// Exact one-sided paired sign test on the discordant predictions. Each block
// has at most 384 rounds, so 2^-n is representable throughout the recurrence.
const gainProbability = (corrected, spoiled) => {
  const count = corrected + spoiled;
  if (!count) return 1;
  let mass = 2 ** -count;
  let tail = mass;
  for (let i = 1; i <= spoiled; i++) {
    mass *= (count - i + 1) / i;
    tail += mass;
  }
  return Math.min(1, tail);
};

const scoreTrialTarget = (pairs, journal) => {
  const score = (row, side) => {
    if (journal) return getJournalScore(side, row.outcome, row.prices).status;
    if (!row.outcome) return 'pending';
    return row.outcome === side ? 'correct' : 'incorrect';
  };
  const all = pairs.map((row) => ({
    live: score(row, row.live),
    candidate: score(row, row.candidate),
    alwaysUp: score(row, 'UP'),
    alwaysDown: score(row, 'DOWN'),
  }));
  const panel = all.filter((row) => Object.values(row).every((verdict) => verdict !== 'pending'));
  const scored = panel.length;
  const corrected = panel.filter(
    (row) => row.candidate === 'correct' && row.live === 'incorrect',
  ).length;
  const spoiled = panel.filter(
    (row) => row.candidate === 'incorrect' && row.live === 'correct',
  ).length;
  const byMethod = (name) =>
    getAccuracyScore(panel.filter((row) => row[name] === 'correct').length, scored);
  return {
    scored,
    pending: all.length - scored,
    corrected,
    spoiled,
    live: byMethod('live'),
    candidate: byMethod('candidate'),
    alwaysUp: byMethod('alwaysUp'),
    alwaysDown: byMethod('alwaysDown'),
    pValue: scored ? gainProbability(corrected, spoiled) : null,
  };
};

export const summarizeSupportTrial = (rows, block, asOf) => {
  const window = getSupportTrialWindow(block);
  const pairs = rows.filter((row) => row.live && row.candidate);
  const official = scoreTrialTarget(pairs, false);
  const journal85c = scoreTrialTarget(pairs, true);
  const alpha = 0.05 / (block * (block + 1));
  const eligible =
    official.scored === SUPPORT_TRIAL_ROUNDS &&
    rows.every((row) => row.version === INCUMBENT_OPENING_VERSION) &&
    official.candidate.correct >
      Math.max(official.live.correct, official.alwaysUp.correct, official.alwaysDown.correct) &&
    official.pValue <= alpha;
  return {
    candidateVersion: SUPPORT_OPENING_VERSION,
    incumbentVersion: INCUMBENT_OPENING_VERSION,
    description: 'Require rising completed minute closes before following a projected UP path.',
    ...window,
    scheduled: SUPPORT_TRIAL_ROUNDS,
    opened: rows.length,
    missedLive: rows.filter((row) => !row.live).length,
    missedCandidate: rows.filter((row) => !row.candidate).length,
    unresolved: rows.filter((row) => !row.outcome && row.startsAt + openingRoundDurationMs <= asOf)
      .length,
    official,
    journal85c,
    alpha,
    decision: asOf < window.evaluateAt ? 'collecting' : eligible ? 'eligible' : 'inconclusive',
  };
};
