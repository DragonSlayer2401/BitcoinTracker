import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  groupMetrics,
  measureAgreement,
} from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import {
  mean,
  scoreProbabilities,
} from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { pairedTest } from '../../ProbabilisticLearning/utils/sequentialEvidence.utils';
import { CONTEXT_MODELS, contextCheckpoints } from './contextModels.config';
import { checkpointRows } from './contextRows.utils';
import { readContextCall, scoreContextCalls } from './contextScores.utils';
import { compareEvents } from './contextEvents.utils';

// Count expanded forecasts across the full study while keeping the original
// predeclared sequential comparisons and their error budget unchanged.
const models = ['A', 'B', ...CONTEXT_MODELS, 'expanded'];
const comparisons = [
  'B/A',
  ...['C', 'D', 'E', 'F', 'G', 'H'].flatMap((name) => [name + '/A', name + '/B', name + '/base']),
  'base/B',
  'G/H',
  'pressure/G',
  'analog/G',
  'boosted/G',
];
const familySize = comparisons.length * contextCheckpoints.length + contextCheckpoints.length - 1;
const blockMs = 8 * openingRoundDurationMs;
const epochMs = 40 * 86400000;

// Detailed reports retain only 40 days. Never repeatedly restart the same
// test on an overlapping, moving window. Close a UTC epoch at a time, with
// the original start and a summable error allocation across all epochs.
const comparisonPlan = (rows, asOf) => {
  const starts = new Set(
    rows.filter((row) => row?.provenance === 'prospective').map((row) => row.studyStartsAt),
  );
  const live = starts.size === 1 ? [...starts][0] : null;
  const epochStart =
    Number.isSafeInteger(live) && live > 0 && live <= asOf
      ? Math.floor(live / 86400000) * 86400000
      : null;
  // Reserve a day for the last block to mature and a day to review it.
  const width = epochMs - 2 * 86400000;
  const index =
    epochStart === null
      ? null
      : Math.max(1, Math.floor((asOf - epochStart - 2 * 86400000) / width) + 1);
  const from = index === null ? null : epochStart + (index - 1) * width;
  return {
    familySize,
    minimumDays: 30,
    index,
    from,
    until: from === null ? null : from + width,
    alpha: index === null ? null : 0.05 / (familySize * index * (index + 1)),
  };
};

// Use the incumbent V3 paired test. Freeze treatment of late labels at the
// same 24-hour block deadline on every review. A pending disagreement costs
// one loss for sequential evidence, while descriptive accuracy waits for it.
const sequentialEvidence = (pairs, asOf, plan) => {
  if (plan.from === null) return null;
  const closed = [];
  const versions = new Set();
  for (const row of pairs) {
    if (row.startsAt < plan.from || row.startsAt >= plan.until) continue;
    const deadline = (Math.floor(row.startsAt / blockMs) + 1) * blockMs + 86400000;
    if (deadline > asOf) continue;
    if ([row.candidate.modelVersion, row.reference.modelVersion].includes('unknown')) return null;
    versions.add(row.versions);
    closed.push({ ...row, outcome: row.settledAt <= deadline ? row.outcome : null });
  }
  if (!closed.length || versions.size !== 1) return null;
  return { closed: closed.length, ...pairedTest(closed, plan) };
};

const improvement = (before, after) =>
  Number.isFinite(before) && Number.isFinite(after) ? before - after : null;

const summarizePairs = (pairs) => {
  const { shared, agreement, scored, v3Only, v2Only, v3Accuracy, v2Accuracy } =
    measureAgreement(pairs);
  const candidate = scoreProbabilities(pairs.map((pair) => pair.candidate));
  const reference = scoreProbabilities(pairs.map((pair) => pair.reference));
  return {
    shared,
    agreement,
    paired: scored,
    corrected: v3Only,
    spoiled: v2Only,
    accuracyGain: improvement(v3Accuracy, v2Accuracy),
    brierReduction: improvement(reference.brier, candidate.brier),
    logLossReduction: improvement(reference.logLoss, candidate.logLoss),
  };
};

const compareCalls = (calls, baseline, asOf, plan) => {
  const original = new Map(baseline.map((call) => [call.startsAt, call]));
  const pairs = [];
  for (const candidate of calls) {
    const reference = original.get(candidate.startsAt);
    if (!reference || candidate.outcome !== reference.outcome) continue;
    pairs.push({
      candidate,
      reference,
      startsAt: candidate.startsAt,
      direction: candidate.direction,
      v2Direction: reference.direction,
      outcome: candidate.outcome,
      settledAt: Math.max(candidate.settledAt, reference.settledAt),
      versions: candidate.modelVersion + '/' + reference.modelVersion,
    });
  }
  const differences = (key) =>
    pairs
      .map(({ candidate, reference }) => improvement(candidate[key], reference[key]))
      .filter(Number.isFinite);
  const net = differences('net');
  const prices = differences('entryPrice');
  const hits = differences('hit85');
  return {
    ...summarizePairs(pairs),
    byVersion: groupMetrics(pairs, (row) => row.versions, summarizePairs),
    delayMs: mean(differences('issuedAt')),
    entryDifference: mean(prices),
    entryPairs: prices.length,
    hit85Gain: mean(hits),
    hit85Pairs: hits.length,
    netGain: mean(net),
    netPairs: net.length,
    sequential: sequentialEvidence(pairs, asOf, plan),
  };
};

// No retrospective predictions enter this report. The recorder supplies
// scheduled misses explicitly. Cumulative results describe fixed learning
// policies across prospective refits, with no publication side effects.
export const compareContextModels = (rows, asOf = Date.now()) => {
  if (!Array.isArray(rows) || !Number.isSafeInteger(asOf) || asOf <= 0)
    throw new TypeError('Invalid contextual evaluation window.');
  const checkpoints = {};
  const combined = {};
  const plan = comparisonPlan(rows, asOf);
  for (const [checkpoint, group] of Object.entries(checkpointRows(rows, true))) {
    const calls = Object.fromEntries(
      models.map((name) => [
        name,
        group.map((row) => readContextCall(row, name, asOf)).filter(Boolean),
      ]),
    );
    combined[checkpoint] = calls.G;
    checkpoints[checkpoint] = {
      scheduled: group.length,
      events: compareEvents(group, asOf),
      models: Object.fromEntries(
        models.map((name) => [name, scoreContextCalls(calls[name], group.length)]),
      ),
      comparisons: Object.fromEntries(
        comparisons.map((comparison) => {
          const [name, reference] = comparison.split('/');
          return [comparison, compareCalls(calls[name], calls[reference], asOf, plan)];
        }),
      ),
    };
  }
  const timing = Object.fromEntries(
    contextCheckpoints
      .slice(1)
      .map((name) => [name, compareCalls(combined[name], combined['T-60'], asOf, plan)]),
  );
  return { asOf, checkpoints, timing, testing: plan };
};
