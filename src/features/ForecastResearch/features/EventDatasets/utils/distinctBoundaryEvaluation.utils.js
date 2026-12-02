const metric = () => ({
  paired: 0,
  actualPositive: 0,
  primaryPositive: 0,
  primaryCorrect: 0,
  primaryHits: 0,
  flatPositive: 0,
  flatCorrect: 0,
  flatHits: 0,
});
const score = (counts, label, primary, flat) => {
  counts.paired++;
  counts.actualPositive += Number(label);
  counts.primaryPositive += Number(primary);
  counts.primaryCorrect += Number(primary === label);
  counts.primaryHits += Number(primary && label);
  counts.flatPositive += Number(flat);
  counts.flatCorrect += Number(flat === label);
  counts.flatHits += Number(flat && label);
};
const group = () => ({
  resolved: 0,
  touch: metric(),
  supportBounce: metric(),
  resistanceRejection: metric(),
  closingBreak: metric(),
  falseBreak: metric(),
});
const timing = () => ({ pairedTouches: 0, sumErrorMs: 0 });
const timeError = (accumulator, predicted, firstTouch) => {
  if (!Number.isFinite(predicted) || !firstTouch) return;
  accumulator.pairedTouches++;
  // The OHLC label identifies an interval. Error inside that interval has lower bound zero.
  accumulator.sumErrorMs += Math.max(0, firstTouch.fromMs - predicted, predicted - firstTouch.toMs);
};
const summarizeTime = ({ pairedTouches, sumErrorMs }) => ({
  pairedTouches,
  minimumPossibleMaeMs: pairedTouches ? sumErrorMs / pairedTouches : null,
});

// Claim an identity when the first forecast issues, even if its future label is missing.
export const createDistinctBoundaryEvaluation = () => {
  const firstIssues = new Map();
  const scored = new Set();
  const overall = group(),
    byTimeframe = {},
    byStrength = {},
    byKind = {},
    exclusions = {};
  const primaryTiming = timing(),
    flatTiming = timing();
  const sharedPrimaryTiming = timing(),
    sharedFlatTiming = timing();
  let repeated = 0,
    censored = 0;
  const register = (issue, boundary) => {
    if (firstIssues.has(boundary.id)) repeated++;
    else firstIssues.set(boundary.id, issue.id);
  };
  const resolve = (issue, boundary, realized, primary, flat) => {
    if (firstIssues.get(boundary.id) !== issue.id || scored.has(boundary.id)) return;
    scored.add(boundary.id);
    if (realized.status !== 'scored') {
      censored++;
      exclusions[realized.reason] = (exclusions[realized.reason] ?? 0) + 1;
      return;
    }
    const events = realized.events;
    const groups = [
      overall,
      (byTimeframe[boundary.intervalSeconds] ??= group()),
      (byStrength[boundary.strength] ??= group()),
      (byKind[boundary.kind] ??= group()),
    ];
    for (const counts of groups) {
      counts.resolved++;
      score(counts.touch, events.touch, primary.firstTouchMs !== null, flat.firstTouchMs !== null);
      if (events.eligibleCloses > 0) {
        const rejected =
          boundary.role === 'support' ? counts.supportBounce : counts.resistanceRejection;
        score(
          rejected,
          events.rejectionMs !== null,
          primary.rejectionMs !== null,
          flat.rejectionMs !== null,
        );
        score(
          counts.closingBreak,
          events.closingBreak,
          primary.closingBreakMs !== null,
          flat.closingBreakMs !== null,
        );
        score(
          counts.falseBreak,
          events.reclaimMs !== null,
          primary.reclaimMs !== null,
          flat.reclaimMs !== null,
        );
      }
    }
    timeError(primaryTiming, primary.firstTouchMs, events.firstTouch);
    timeError(flatTiming, flat.firstTouchMs, events.firstTouch);
    if (Number.isFinite(primary.firstTouchMs) && Number.isFinite(flat.firstTouchMs)) {
      timeError(sharedPrimaryTiming, primary.firstTouchMs, events.firstTouch);
      timeError(sharedFlatTiming, flat.firstTouchMs, events.firstTouch);
    }
  };
  const finish = () => ({
    distinctBoundaries: firstIssues.size,
    repeatedCalls: repeated,
    censored,
    pending: firstIssues.size - scored.size,
    exclusions,
    overall,
    byTimeframe,
    byStrength,
    byKind,
    firstTouchTiming: {
      primary: summarizeTime(primaryTiming),
      flat: summarizeTime(flatTiming),
      sharedHits: {
        primary: summarizeTime(sharedPrimaryTiming),
        flat: summarizeTime(sharedFlatTiming),
      },
    },
  });
  return { register, resolve, finish };
};
