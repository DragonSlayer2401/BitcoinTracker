import { selectNextRoundCandidate } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundCandidate.utils';
import { regimeCandleCount } from '@/features/Forecasting/features/TechnicalForecast/utils/structureRegimes.utils';
import { getJournalScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';

const hasSide = (side) => side === 'UP' || side === 'DOWN';
const observedRules = new Set([
  'observed_price_trend',
  'recent_price_change',
  'observed_candle_body',
]);

// Isolate the direction rule on the original short-history inputs. A projected call did not
// retain the unused observation prices. Never substitute that projection for the missing fallback.
export const replayArchivedDirection = (technical) => {
  const horizon = technical.chart?.roundHorizon;
  const frame = technical.chart?.timeframes?.find((item) => item.intervalSeconds === 900);
  if (horizon?.horizonSeconds !== 900 || !frame) return null;
  const trend = technical.trend;
  const outlook = horizon.status === 'issued' ? horizon.outlook : 'uncertain';
  if (frame.consecutiveBars >= regimeCandleCount) return null;
  return selectNextRoundCandidate({
    outlook,
    longerTrend: 'uncertain',
    shortTermDirection: null,
    observedFallback: observedRules.has(trend?.method) ? trend : null,
  });
};

export const countBy = (rows, getValue) => {
  const counts = Object.create(null);
  for (const row of rows) {
    const key = getValue(row) ?? 'missing';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

const scoreSide = (row, side, target) => {
  if (target === 'journal85c') return getJournalScore(side, row.outcome, row.prices).status;
  if (!hasSide(row.outcome)) return 'pending';
  return row.outcome === side ? 'correct' : 'incorrect';
};

export const summarizeVerdicts = (verdicts) => {
  const correct = verdicts.filter((verdict) => verdict === 'correct').length;
  const incorrect = verdicts.filter((verdict) => verdict === 'incorrect').length;
  const scored = correct + incorrect;
  return {
    correct,
    incorrect,
    scored,
    pending: verdicts.length - scored,
    accuracy: scored ? correct / scored : null,
  };
};

export const summarizePairedVerdicts = (verdicts) => {
  const compared = verdicts.filter(
    (row) => row.incumbent !== 'pending' && row.candidate !== 'pending',
  );
  return {
    rounds: compared.length,
    pending: verdicts.length - compared.length,
    incumbent: summarizeVerdicts(compared.map((row) => row.incumbent)),
    candidate: summarizeVerdicts(compared.map((row) => row.candidate)),
    corrected: compared.length
      ? compared.filter((row) => row.incumbent === 'incorrect' && row.candidate === 'correct')
          .length
      : null,
    spoiled: compared.length
      ? compared.filter((row) => row.incumbent === 'correct' && row.candidate === 'incorrect')
          .length
      : null,
  };
};

const summarizeTarget = (rows, target, paired) => {
  const verdicts = rows.map((row) => ({
    incumbent: scoreSide(row, row.incumbent, target),
    ...(paired && { candidate: scoreSide(row, row.candidate, target) }),
    alwaysUp: scoreSide(row, 'UP', target),
    alwaysDown: scoreSide(row, 'DOWN', target),
  }));
  const methods = paired
    ? ['incumbent', 'candidate', 'alwaysUp', 'alwaysDown']
    : ['incumbent', 'alwaysUp', 'alwaysDown'];
  const scoreMethods = (panel) =>
    Object.fromEntries(
      methods.map((name) => [name, summarizeVerdicts(panel.map((row) => row[name]))]),
    );
  // One side can touch 85 cents before trade collection stops. The other side can still be
  // unresolved. Keep those known verdicts visible without comparing unequal denominators.
  const allResolved = verdicts.filter((row) => Object.values(row).every((v) => v !== 'pending'));
  return {
    byMethod: scoreMethods(verdicts),
    allMethodsKnown: { rounds: allResolved.length, byMethod: scoreMethods(allResolved) },
    ...(paired && { paired: summarizePairedVerdicts(verdicts) }),
  };
};

const summarizePanel = (rows, paired) => {
  const changed = rows.filter((row) => row.candidate !== row.incumbent).length;
  return {
    rounds: rows.length,
    ...(paired && {
      changed: rows.length ? changed : null,
      changedRate: rows.length ? changed / rows.length : null,
    }),
    official: summarizeTarget(rows, 'official', paired),
    journal85c: summarizeTarget(rows, 'journal85c', paired),
  };
};

export const evaluateNextRoundComparisons = (rows, { diagnostic = false } = {}) => {
  const pairs = rows
    .filter((row) => row.comparison)
    .map((row) => ({
      ...row,
      incumbent: row.comparison.incumbent.side,
      candidate: row.comparison.candidate.side,
    }));
  const recorded = rows.map((row) => ({ ...row, incumbent: row.recordedSide }));
  const warm = pairs.filter(
    (row) => row.comparison.candidate.usableCandleCount >= regimeCandleCount,
  );
  const pathUp = recorded.filter(
    (row) => row.rule === 'primary_path_trend' && row.incumbent === 'UP',
  );
  const replayed = recorded
    .filter((row) => row.archivedDirection)
    .map((row) => ({
      ...row,
      candidate: row.archivedDirection.side,
    }));
  return {
    coverage: {
      issuedCalls: rows.length,
      recordedLookbackMs: countBy(rows, (row) => row.lookbackMs),
      recorded15mCandleCounts: countBy(rows, (row) => row.usableCandleCount),
      fullInputPairs: pairs.length,
      warmedPairs: warm.length,
      coldStartPairs: pairs.length - warm.length,
      missingPairs: rows.length - pairs.length,
      paired15mCandleCounts: countBy(pairs, (row) => row.comparison.candidate.usableCandleCount),
      ...(diagnostic && { archivedRuleOnlyPairs: replayed.length }),
    },
    recordedCalls: summarizePanel(recorded, false),
    fullCandidate: summarizePanel(pairs, true),
    warmedCandidate: summarizePanel(warm, true),
    ...(diagnostic && {
      primaryPathUpOfficial: summarizeVerdicts(
        pathUp.map((row) => scoreSide(row, row.incumbent, 'official')),
      ),
      archivedRuleOnly: summarizePanel(replayed, true),
    }),
  };
};
