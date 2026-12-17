import { change, mean, measureMovement, ratio } from './movementQuality.utils';

// Directional runs use close changes only. Their endpoints describe geometry.
// A completed run first becomes observable on the opposing close.
const segment = (bars) => {
  const runs = [];
  let from = bars[0].open;
  let knownAt = 0;
  for (const [index, bar] of bars.entries()) {
    knownAt = Math.max(knownAt, bar.availableAt);
    const direction = Math.sign(bar.close - from);
    const prior = runs.at(-1);
    if (direction && direction !== prior?.direction) {
      if (prior) prior.confirmedAt = knownAt;
      runs.push({ direction, first: index, from, confirmedAt: null });
    }
    const leg = runs.at(-1);
    if (leg) Object.assign(leg, { last: index, to: bar.close, observedAt: knownAt });
    from = bar.close;
  }
  return runs;
};

const measureLeg = (bars, leg, direction) => {
  const { first, last, from, to, observedAt, confirmedAt } = leg;
  const run = bars.slice(first, last + 1);
  return {
    kind: leg.direction === direction ? 'impulse' : 'correction',
    startAt: run[0].startAt,
    endAt: run.at(-1).endAt,
    from,
    to,
    observedAt,
    confirmedAt,
    magnitude: Math.abs(to - from),
    ...measureMovement(run, from),
  };
};

// Update protection only when a recovery closes through the previous extreme.
// The first close against protection is a warning. On the second such close
// report the old thesis' failure, then measure the new trend from the turn.
const followStructure = (bars, runs) => {
  const completed = [];
  let origin = 0;
  let extreme = runs[0].from;
  let peakIndex = -1;
  let protectedLevel = extreme;
  let breach = null;
  let reclaimed = null;
  let confirmed = false;
  for (const [index, leg] of runs.entries()) {
    let direction = runs[origin].direction;
    let advanced = false;
    for (let i = leg.first; i <= leg.last; i++) {
      const close = bars[i].close;
      if ((close - protectedLevel) * direction < 0) {
        if (breach === null) breach = i;
        else if (i === bars.length - 1) confirmed = true;
        else {
          completed.push({
            direction,
            duration: (bars[i].endAt - bars[runs[origin].first].startAt) / 1000,
          });
          // If a small bounce remains outside, the turn started one run earlier.
          origin = leg.direction === direction ? index - 1 : index;
          direction = runs[origin].direction;
          protectedLevel = runs[origin].from;
          extreme = runs[origin].to;
          peakIndex = runs[origin].last;
          reclaimed = null;
          breach = null;
          if (origin === index) break;
        }
      } else if (breach !== null) {
        reclaimed = i;
        breach = null;
      }
      if ((close - extreme) * runs[origin].direction > 0) {
        if (!advanced && (leg.from - protectedLevel) * runs[origin].direction > 0)
          protectedLevel = leg.from;
        advanced = true;
        extreme = close;
        peakIndex = i;
      }
    }
  }
  return { origin, protectedLevel, peakIndex, breach, reclaimed, confirmed, completed };
};

const getStage = ({
  direction,
  durationBars,
  state,
  mature,
  slowing,
  exhaustion,
  resumption,
  accelerating,
}) => {
  if (!direction) return 'transitional';
  if (state === 'confirmed_failure') return 'confirmed_reversal';
  if (state === 'failed_breakdown') return 'failed_reversal';
  if (state === 'developing_failure') return 'developing_reversal';
  if (exhaustion) return 'exhausted';
  if (resumption) return 'resumption';
  if (durationBars < 3) return 'formation';
  if (durationBars < 6) return 'early';
  if (slowing) return 'decelerating';
  if (accelerating) return 'accelerating';
  return mature ? 'mature' : 'established';
};

export const analyzeLifecycle = (bars, scale, transition) => {
  const runs = segment(bars);
  if (!runs.length || bars.length < 2)
    return {
      trend: {
        direction: 0,
        stage: 'transitional',
        durationSeconds: null,
        durationPercentile: null,
        legs: [],
        efficiency: 0,
      },
      structure: { state: 'transitional', vulnerability: null, protectedLevel: null },
      momentum: { state: 'indeterminate', divergence: null },
    };
  const { origin, protectedLevel, peakIndex, breach, reclaimed, confirmed, completed } =
    followStructure(bars, runs);
  const { direction, first, from } = runs[origin];
  const history = bars.slice(first);
  const path = measureMovement(history, from);
  const legs = runs.slice(origin).map((run) => measureLeg(bars, run, direction));
  const impulses = legs.filter((leg) => leg.kind === 'impulse');
  const corrections = legs.filter((leg) => leg.kind === 'correction');
  const recent = impulses.at(-1);
  const previous = impulses.at(-2);
  const opposing = corrections.at(-1);
  const priorCorrection = corrections.at(-2);
  const activeCorrection = legs.at(-1) === opposing;
  const pullbackParent = activeCorrection ? recent : previous;
  const impulseRatio = ratio(recent.magnitude, previous?.magnitude);
  const pullbackRatio = ratio(opposing?.magnitude, pullbackParent?.magnitude);
  const opposingVelocity = ratio(Math.abs(opposing?.velocity), Math.abs(pullbackParent?.velocity));
  const acceleration = previous
    ? (direction * (recent.velocity - previous.velocity)) / ((recent.endAt - previous.endAt) / 1000)
    : !activeCorrection && history.length >= 10
      ? transition.acceleration * direction
      : null;
  const failures = [];
  let successful = 0;
  let lastExtreme = impulses[0].to;
  let lastAdvance = impulses[0].endAt;
  let priorAdvance = null;
  let recoverySeconds = null;
  let recoveredAt = null;
  let peak = null;
  let previousPeak = null;
  for (const leg of impulses.slice(1)) {
    const gain = direction * (leg.to - lastExtreme);
    if (gain > 0) {
      previousPeak = peak;
      peak = gain;
      successful++;
      const begin = (leg.startAt - bars[0].startAt) / (bars[0].endAt - bars[0].startAt);
      const end = (leg.endAt - bars[0].startAt) / (bars[0].endAt - bars[0].startAt);
      let crossing = begin;
      while (crossing < end && (bars[crossing].close - lastExtreme) * direction <= 0) crossing++;
      recoveredAt = bars[crossing].endAt;
      recoverySeconds = (recoveredAt - leg.startAt) / 1000;
      priorAdvance = lastAdvance;
      lastAdvance = leg.endAt;
      lastExtreme = leg.to;
    } else if (leg.confirmedAt !== null) failures.push(leg.endAt);
  }
  const latest = bars.at(-1);
  const price = latest.close;
  const retracement = ratio(
    direction * (lastExtreme - price),
    direction * (lastExtreme - protectedLevel),
  );
  const buffer = ratio(direction * (price - protectedLevel), scale);
  const historical = completed.filter((row) => row.direction === direction);
  const durationPercentile =
    historical.length >= 5
      ? historical.filter((row) => row.duration <= path.durationSeconds).length / historical.length
      : null;
  const velocityChange = change(Math.abs(opposing?.velocity), Math.abs(priorCorrection?.velocity));
  const advanceRatio = ratio(peak, previousPeak);
  const extension = previous && (recent.to - previous.to) * direction > 0;
  const divergence = previous
    ? extension && acceleration < 0
    : acceleration !== null
      ? acceleration < 0
      : null;
  const volumeRatio = ratio(recent.volume, previous?.volume);
  const weakParticipation = extension && volumeRatio !== null && volumeRatio < 0.8;
  const effort =
    recent.pricePerVolume === null
      ? null
      : ratio(Math.abs(recent.pricePerVolume), Math.abs(previous?.pricePerVolume));
  const slowing =
    (impulseRatio !== null && impulseRatio < 0.85) ||
    (advanceRatio !== null && advanceRatio < 0.8) ||
    (divergence &&
      (previous
        ? Math.abs(recent.velocity) < Math.abs(previous.velocity) * 0.8
        : Math.abs(transition.recent.velocity) < Math.abs(transition.prior.velocity) * 0.8));
  const accelerating =
    acceleration > 0 &&
    (previous
      ? impulseRatio > 1.15
      : Math.abs(transition.recent.velocity) > Math.abs(transition.prior.velocity) * 1.15);
  const mature = successful >= 2 || history.length >= 15 || durationPercentile >= 0.75;
  const stalling =
    transition.recent &&
    transition.prior &&
    transition.prior.move * direction > 0 &&
    transition.recent.move * direction >= 0 &&
    transition.recent.move * direction <= transition.prior.move * direction * 0.35;
  const exhaustion =
    (successful >= 2 && slowing && impulseRatio !== null && impulseRatio <= 0.6) ||
    (history.length >= 8 && stalling);
  const failed = failures.at(-1) === recent.endAt;
  const pressure =
    activeCorrection && pullbackRatio >= 0.6 && (opposingVelocity >= 1 || retracement >= 0.8);
  const resumption =
    successful > 0 &&
    recoveredAt !== null &&
    recoveredAt > latest.startAt &&
    !activeCorrection &&
    pullbackRatio >= 0.25;
  const reclaimedRecently = reclaimed !== null && bars.length - 1 - reclaimed <= 1;
  const noise = path.efficiency < 0.2 && path.reversalFrequency >= 0.5 && !successful;
  const sign = noise && !confirmed && breach === null ? 0 : direction;
  let state = 'strengthening';
  if (!sign) state = 'transitional';
  else if (confirmed) state = 'confirmed_failure';
  else if (breach !== null || pressure) state = 'developing_failure';
  else if (reclaimedRecently) state = 'failed_breakdown';
  else if (resumption) state = 'recovery';
  else if ((retracement >= 0.5 && (slowing || velocityChange > 0 || failed)) || exhaustion)
    state = 'vulnerable';
  else if (slowing || weakParticipation || failed || velocityChange > 0 || stalling)
    state = 'weakening';
  else if (!accelerating && !successful) state = 'intact';

  const stage = getStage({
    direction: sign,
    durationBars: history.length,
    state,
    mature,
    slowing,
    exhaustion,
    resumption,
    accelerating,
  });
  const gap = change(failures.at(-1), failures.at(-2));
  const priorGap = change(failures.at(-2), failures.at(-3));
  const duration = (latest.endAt - bars[peakIndex].endAt) / 1000;
  const drawdown = direction * (lastExtreme - price);
  const deterioration = Math.max(
    0,
    retracement ?? 0,
    advanceRatio === null ? 0 : 1 - advanceRatio,
    impulseRatio === null ? 0 : 1 - impulseRatio,
    failures.length / impulses.length,
  );
  const lastCorrectionGap = (leg, parent) =>
    leg && parent ? direction * (leg.to - parent.to) : null;
  const legGap = lastCorrectionGap(opposing, priorCorrection);
  const previousGap = lastCorrectionGap(priorCorrection, corrections.at(-3));
  const strength = ratio(recent.magnitude, opposing?.magnitude);
  const currentMomentum = transition.recent ?? path;
  return {
    trend: {
      direction: sign,
      stage,
      mature,
      origin: from,
      originAt: history[0].startAt,
      durationSeconds: path.durationSeconds,
      durationPercentile,
      comparableTrends: historical.length,
      completedLegs: legs.length - 1,
      successfulContinuations: successful,
      failedContinuations: failures.length,
      displacement: path.move,
      normalizedDisplacement: ratio(path.move, scale),
      distanceFromOrigin: Math.abs(path.move),
      averageLegMagnitude: mean(impulses.map((leg) => leg.magnitude)),
      recentLegMagnitude: recent.magnitude,
      legDurationSeconds: recent.durationSeconds,
      legVelocity: recent.velocity,
      acceleration,
      deceleration: acceleration === null ? null : Math.max(0, -acceleration),
      impulseRatio,
      pullbackRatio,
      impulseCorrectionRatio: strength,
      pullbackDepth: opposing?.magnitude ?? null,
      pullbackSeconds: opposing?.durationSeconds ?? null,
      pullbackVelocity: opposing?.velocity ?? null,
      activeCorrection,
      recoveryStrength: activeCorrection ? null : strength,
      recoverySeconds:
        recoveredAt !== null && recoveredAt > recent.startAt ? recoverySeconds : null,
      efficiency: path.efficiency,
      efficiencyChange: transition.efficiencyChange ?? null,
      sinceAdvanceSeconds: duration,
      advanceIntervalSeconds: priorAdvance === null ? null : (lastAdvance - priorAdvance) / 1000,
      legs: legs.slice(-12),
    },
    structure: {
      state,
      protectedLevel: sign ? protectedLevel : null,
      protectedDistance: sign ? buffer : null,
      vulnerability: sign ? deterioration : null,
      peakAdvance: peak,
      advanceRatio,
      retracement,
      opposingVelocity,
      protectiveStep: legGap,
      protectiveStepChange: change(legGap, previousGap),
      retracementVelocity: duration ? drawdown / duration : null,
      opposingVelocityChange: velocityChange,
      failureIntervalSeconds: gap !== null ? gap / 1000 : null,
      failureIntervalChange: gap !== null && priorGap !== null ? (gap - priorGap) / 1000 : null,
      opposingBodyChange: change(opposing?.body, priorCorrection?.body),
      failureAt: breach === null ? null : bars[breach].endAt,
      failedContinuation: failed,
    },
    momentum: {
      state:
        confirmed || state === 'developing_failure'
          ? 'emerging_reversal'
          : exhaustion
            ? 'potential_exhaustion'
            : activeCorrection
              ? 'temporary_correction'
              : effort !== null && effort < 0.6 && volumeRatio > 1
                ? 'ineffective_pressure'
                : slowing || weakParticipation
                  ? 'weakening_participation'
                  : sign
                    ? 'sustained_participation'
                    : 'mixed',
      direction: Math.sign(currentMomentum.move),
      magnitude: Math.abs(currentMomentum.move),
      velocity: currentMomentum.velocity,
      persistence: currentMomentum.persistence,
      acceleration: transition.acceleration ?? null,
      divergence,
      effortRatio: effort,
      volumeRatio,
      failedRecovery: failed && acceleration < 0,
      deterioration: slowing || Boolean(weakParticipation),
    },
  };
};
