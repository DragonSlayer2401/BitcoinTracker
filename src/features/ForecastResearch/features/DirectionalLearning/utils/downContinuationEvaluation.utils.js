import {
  DOWN_CONTINUATION_VERSION,
  LEGACY_DOWN_CONTINUATION_VERSION,
  NO_OPENING_PATTERN,
} from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import { hasDownContinuationGap } from '@/features/Forecasting/features/RoundForecast/utils/openingSignalEvidence.utils';
import { getJournalTradeScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';
import {
  countBy,
  summarizePairedVerdicts,
  summarizeVerdicts,
} from './nextRoundComparisonEvaluation.utils';

const settlementVerdict = (side, outcome) => {
  if (!outcome) return 'pending';
  return side === outcome ? 'correct' : 'incorrect';
};

const compareTarget = (pairs, score) => {
  const verdicts = pairs.map(({ row, candidate }) => ({
    incumbent: score(row.recordedSide, row),
    candidate: score(candidate, row),
    changed: row.recordedSide !== candidate,
    closed: row.closed,
  }));
  const summary = summarizePairedVerdicts(verdicts);
  const pending = (pair) => pair.incumbent === 'pending' || pair.candidate === 'pending';
  return {
    ...summary,
    changed: summary.rounds
      ? verdicts.filter((pair) => pair.changed && !pending(pair)).length
      : null,
    pendingAfterClose: verdicts.filter((pair) => pair.closed && pending(pair)).length,
  };
};

const compareSides = (rows, variant) => {
  const recorded = rows.filter((row) => row.comparison?.[variant]);
  // A missing confirmation is a research gap, including v1 receipts that
  // selected a fallback when their candles had not arrived.
  const pairs = recorded
    .filter(
      (row) =>
        variant !== 'downContinuation' ||
        !hasDownContinuationGap(row.comparison[variant].confirmation),
    )
    .map((row) => ({ row, candidate: row.comparison[variant].side }));
  return {
    pairedCalls: pairs.length,
    missingPreOpenComparisons: rows.length - recorded.length,
    ...(variant === 'downContinuation' && {
      missingEvidence: recorded.length - pairs.length,
      confirmationReasons: countBy(recorded, (row) => row.comparison[variant].confirmation?.reason),
    }),
    changed: pairs.length
      ? pairs.filter(({ row, candidate }) => row.recordedSide !== candidate).length
      : null,
    official: compareTarget(pairs, (side, row) => settlementVerdict(side, row.outcome)),
    traded85c: compareTarget(pairs, (side, row) => getJournalTradeScore(side, row.prices)),
  };
};

const summarizeTiming = (rows) => {
  const timed = rows.filter((row) => row.readiness);
  // A late first check or a slow database commit is not evidence of a retry.
  const retried = timed.filter(({ readiness }) => readiness.lastReason !== null);
  const waits = retried.map(({ readiness }) => readiness.waitMs);
  return {
    immediateCalls: timed.length - retried.length,
    retriedCalls: retried.length,
    unknownCalls: rows.length - timed.length,
    retryReasons: countBy(retried, ({ readiness }) => readiness.lastReason),
    retryWaitMs: waits.length
      ? {
          min: Math.min(...waits),
          mean: waits.reduce((sum, wait) => sum + wait, 0) / waits.length,
          max: Math.max(...waits),
        }
      : null,
  };
};

const summarizeComparisons = (rows) => {
  return {
    issuedCalls: rows.length,
    timing: summarizeTiming(rows),
    missingTradeEvidenceAfterClose: rows.filter(
      (row) =>
        row.closed &&
        ['UP', 'DOWN'].some((side) => getJournalTradeScore(side, row.prices) === 'pending'),
    ).length,
    tradeEvidenceBySide: Object.fromEntries(
      ['UP', 'DOWN'].map((side) => [
        side,
        summarizeVerdicts(rows.map((row) => getJournalTradeScore(side, row.prices))),
      ]),
    ),
    downContinuation: compareSides(rows, 'downContinuation'),
    midpointOnly: compareSides(rows, 'liveMidpointOnly'),
  };
};

export const evaluateDownContinuation = (rows) => {
  const byVersion = new Map();
  for (const row of rows) {
    if (!byVersion.has(row.liveModelVersion)) byVersion.set(row.liveModelVersion, []);
    byVersion.get(row.liveModelVersion).push(row);
  }
  return {
    overall: summarizeComparisons(rows),
    byLiveModelVersion: Object.fromEntries(
      [...byVersion].map(([version, calls]) => [version, summarizeComparisons(calls)]),
    ),
  };
};

// Select by what was actually recorded, so an outage or a recorder still
// running the older experiment cannot silently enter the fresh comparison.
export const evaluateDownContinuationCohorts = (rows, misses) => {
  const isFresh = (row) =>
    Boolean(row.readiness) ||
    row.comparison?.downContinuation?.modelVersion === DOWN_CONTINUATION_VERSION;
  const summarize = (fresh) => {
    const missed = misses.filter(
      (miss) => miss.reason !== 'no_pre_open_check' && miss.instrumented === fresh,
    );
    const deadlines = missed.filter((miss) => miss.reason !== NO_OPENING_PATTERN);
    return {
      candidateVersion: fresh ? DOWN_CONTINUATION_VERSION : LEGACY_DOWN_CONTINUATION_VERSION,
      noSupportingPattern: missed.length - deadlines.length,
      missedDeadline: deadlines.length,
      missedByReason: countBy(deadlines, (miss) => miss.reason),
      ...evaluateDownContinuation(rows.filter((row) => isFresh(row) === fresh)),
    };
  };
  return {
    fresh: summarize(true),
    legacy: summarize(false),
    // Catch-up can record an outage from before this recorder version existed.
    // A gap with no pre-open observation cannot identify the running version.
    missedWithoutCheck: misses.filter((miss) => miss.reason === 'no_pre_open_check').length,
  };
};
