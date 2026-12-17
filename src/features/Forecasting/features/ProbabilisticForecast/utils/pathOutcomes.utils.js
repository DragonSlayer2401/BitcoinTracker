import {
  average,
  positive,
  standardDeviation,
  minimumDistributionRows,
} from './distributionStats.utils';

// Only complete post-open bars can establish intraround extremes. Touch
// times mean the end of the first minute containing the price, not an
// interpolated trade clock. A same-bar hit on both sides is ambiguous.
const availableBars = (row, cutoff) => {
  const bars = row.pathBars;
  if (!Array.isArray(bars) || bars.length !== 15 || row.pathAvailableAt > cutoff) return null;
  return bars.every(
    (bar, index) =>
      bar &&
      bar.startAt === row.startsAt + index * 60000 &&
      bar.endAt === bar.startAt + 60000 &&
      bar.availableAt >= bar.endAt &&
      bar.availableAt <= cutoff &&
      [bar.open, bar.high, bar.low, bar.close].every(positive) &&
      bar.low <= Math.min(bar.open, bar.close) &&
      bar.high >= Math.max(bar.open, bar.close) &&
      bar.isComplete !== false &&
      !bar.isPartial &&
      !bar.isForming,
  )
    ? bars
    : null;
};

// Technical hypotheses can overlap. These are separate event studies,
// never terms of a probability mixture.
const eventOccurred = (kind, bars, path, evidence) => {
  const higher = [
    'breakout',
    'breakout_retest',
    'false_breakout',
    'rejection_up',
    'reversal_after_up',
  ].includes(kind);
  const level = higher ? evidence.resistance : evidence.support;
  const side = higher ? 1 : -1;
  const direction = path.direction === 'bullish' ? 1 : -1;
  const open = bars[0].open;
  const close = bars.at(-1).close;
  if (kind.startsWith('trend_')) return (close - open) * direction > 0;
  if (kind === 'range_reversion')
    return Math.abs(close - path.objective) < Math.abs(open - path.objective);
  if (kind === 'return_to_range')
    return positive(evidence.support) && positive(evidence.resistance)
      ? close >= evidence.support && close <= evidence.resistance
      : null;
  if (kind.startsWith('reversal_after_')) {
    const turning = bars.findIndex((bar) => (bar.close - open) * side > 0);
    return turning >= 0 && (close - open) * side < 0;
  }
  if (!positive(level)) return null;
  const firstBreak = bars.findIndex((bar) => (bar.close - level) * side > 0);
  const touches = (bar) => bar.low <= level && bar.high >= level;
  if (kind.startsWith('rejection_'))
    return firstBreak < 0 && bars.some(touches) && (close - level) * side < 0;
  if (kind.endsWith('_retest'))
    return (
      firstBreak >= 0 &&
      bars.slice(firstBreak + 1).some((bar) => touches(bar) && (bar.close - level) * side > 0)
    );
  if (kind === 'false_breakout' || kind === 'failed_breakdown')
    return firstBreak >= 0 && (close - level) * side < 0;
  if (kind === 'breakout' || kind === 'breakdown')
    return firstBreak >= 0 && (close - level) * side > 0;
  return null;
};

const measurePath = (row, path, bars) => {
  const sign = path.direction === 'bullish' ? 1 : -1;
  const start = bars[0].open;
  const extreme = (bar) => (sign > 0 ? bar.high : bar.low);
  const adverse = (bar) => (sign > 0 ? bar.low : bar.high);
  const touch = (price, getPrice, direction) => {
    if (!positive(price)) return null;
    const first = bars.find((bar) => (getPrice(bar) - price) * direction >= 0);
    return first ? (first.endAt - row.startsAt) / 1000 : null;
  };
  const objective = touch(path.objective, extreme, sign);
  const invalidation = touch(path.invalidation, adverse, -sign);
  return {
    event: eventOccurred(path.kind, bars, path, row.evidence),
    favorable: Math.max(...bars.map((bar) => sign * (extreme(bar) - start))),
    adverse: Math.max(...bars.map((bar) => -sign * (adverse(bar) - start))),
    objective,
    invalidation,
    sameBar: !!objective && objective === invalidation,
  };
};

const summarizeHypothesis = (rows, project) => {
  const values = rows.map(project).filter((value) => value !== null);
  const scored = values.length;
  return { scored, rate: scored >= minimumDistributionRows ? average(values.map(Number)) : null };
};

export const getPathStudies = (rows, input) => {
  const studies = [];
  const paths = input.evidence?.paths ?? [];
  const available = rows.map((row) => ({ row, bars: availableBars(row, input.decisionAt) }));
  for (const { kind, direction } of paths) {
    if (!['bullish', 'bearish'].includes(direction)) continue;
    const paired = [];
    const measured = [];
    for (const { row, bars } of available) {
      const path = row.evidence?.paths?.find(
        (other) => other.kind === kind && other.direction === direction,
      );
      if (!path) continue;
      paired.push(row);
      if (bars) measured.push(measurePath(row, path, bars));
    }
    const agrees = (row) => row.outcome === (direction === 'bullish' ? 'UP' : 'DOWN');
    const sameRegime = paired.filter(
      (row) => input.evidence.regime && row.evidence.regime === input.evidence.regime,
    );
    const returns = paired.map((row) => row.returnValue);
    const sigma = standardDeviation(returns);
    const conditionalTime = (key) =>
      average(measured.map((row) => row[key]).filter(Number.isFinite));
    studies.push({
      kind,
      direction,
      settlement: summarizeHypothesis(paired, agrees),
      byRegime: summarizeHypothesis(sameRegime, agrees),
      expectedReturn: average(returns),
      variance: sigma === null ? null : sigma ** 2,
      event: summarizeHypothesis(measured, (row) => row.event),
      objective: summarizeHypothesis(measured, (row) => row.objective !== null),
      meanSecondsToObjective: conditionalTime('objective'),
      meanSecondsToInvalidation: conditionalTime('invalidation'),
      ambiguousOrder: measured.filter((row) => row.sameBar).length,
      meanFavorableExcursion: average(measured.map((row) => row.favorable)),
      meanAdverseExcursion: average(measured.map((row) => row.adverse)),
    });
  }
  const predicts = rows.filter(
    (row) =>
      input.evidence?.pattern &&
      row.evidence?.pattern === input.evidence.pattern &&
      row.features?.pattern_direction === input.features?.pattern_direction &&
      Math.abs(row.features?.pattern_direction) === 1,
  );
  const correct = (row) => row.outcome === (row.features.pattern_direction === 1 ? 'UP' : 'DOWN');
  return {
    studies,
    pattern: summarizeHypothesis(predicts, correct),
    patternByRegime: summarizeHypothesis(
      predicts.filter(
        (row) => input.evidence?.regime && row.evidence?.regime === input.evidence.regime,
      ),
      correct,
    ),
  };
};
