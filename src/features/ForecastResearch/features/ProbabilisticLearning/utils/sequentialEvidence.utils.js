import jStat from 'jstat';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

const slots = 8;
const blockMs = slots * openingRoundDurationMs;
const dayMs = 86_400_000;
const fractions = [0.125, 0.25, 0.5, 0.75, 0.95];
export const validSide = (side) => side === 'UP' || side === 'DOWN';

// Keep the old worst-case fixed-sample power calculation as an administrative
// retirement horizon. Optional stopping is controlled by the test below.
export const evidencePlan = (trial = 1) => {
  if (!Number.isSafeInteger(trial) || trial < 1) throw new TypeError('Invalid prospective trial.');
  const alpha = 0.05 / (trial * (trial + 1));
  const meaningfulGain = 0.03;
  const z = jStat.normal.inv(1 - alpha, 0, 1) + jStat.normal.inv(0.8, 0, 1);
  return {
    policy: 'paired-block-sequential-v1',
    alpha,
    trial,
    meaningfulGain,
    minimumDays: 30,
    planningPower: 0.8,
    designEffect: 2,
    required: Math.ceil(2 * (z / meaningfulGain) ** 2),
  };
};

const block = (at) => Math.floor(at / blockMs);
const endOfBlock = (at) => (block(at) + 1) * blockMs;

// All slots are scheduled in advance. A skipped prediction contributes zero
// to the paired sum, never a smaller normalizing denominator. At the first
// block containing the planning horizon we close this trial.
export const closedCohort = (rows, plan, asOf) => {
  if (asOf != null && (!Number.isSafeInteger(asOf) || asOf <= 0)) return null;
  const ordered = [...rows].sort((a, b) => a.startsAt - b.startsAt);
  if (
    ordered.some(
      (row, i) =>
        !Number.isSafeInteger(row.startsAt) ||
        row.startsAt <= 0 ||
        row.startsAt % openingRoundDurationMs ||
        (i && row.startsAt === ordered[i - 1].startsAt),
    )
  )
    return null;
  const through = ordered.length
    ? Math.min(
        ordered.at(-1).startsAt + openingRoundDurationMs,
        asOf == null ? Infinity : asOf - dayMs,
      )
    : 0;
  const window = [],
    pairs = [];
  let horizon = Infinity;
  for (const row of ordered) {
    if (endOfBlock(row.startsAt) > through || row.startsAt >= horizon) break;
    window.push(row);
    if (validSide(row.direction) && validSide(row.v2Direction)) {
      pairs.push(row);
      if (pairs.length === plan.required) horizon = endOfBlock(row.startsAt);
    }
  }
  return {
    window,
    pairs,
    cutoff: window.length ? endOfBlock(window.at(-1).startsAt) - openingRoundDurationMs : null,
    atHorizon: Number.isFinite(horizon),
  };
};

// Under E[block gain | all earlier blocks] <= 0 the product of these
// predictable nonnegative factors is a test supermartingale. A fixed mixture
// keeps that property and avoids choosing a betting fraction after the fact.
const logEvidence = (blocks) => {
  const logs = fractions.map((fraction) => {
    let sum = 0;
    for (const gain of blocks.values()) sum += Math.log1p((fraction * gain) / slots);
    return sum;
  });
  const max = Math.max(...logs);
  return max + Math.log(logs.reduce((sum, value) => sum + Math.exp(value - max), 0) / logs.length);
};

export const pairedTest = (rows, plan, reverse = false, constant = null) => {
  const totals = new Map(),
    blocks = new Map();
  let corrected = 0,
    spoiled = 0,
    unresolved = 0;
  for (const row of rows) {
    const candidate = reverse ? row.v2Direction : row.direction;
    const reference = constant ?? (reverse ? row.direction : row.v2Direction);
    let gain = 0;
    if (candidate !== reference) {
      if (!validSide(row.outcome)) {
        unresolved++;
        gain = -1;
      } else if (candidate === row.outcome) {
        corrected++;
        gain = 1;
      } else {
        spoiled++;
        gain = -1;
      }
    }
    const key = block(row.startsAt);
    blocks.set(key, (blocks.get(key) ?? 0) + gain);
    const day = Math.floor(row.startsAt / dayMs);
    const total = totals.get(day) ?? { sum: 0, count: 0 };
    total.count++;
    total.sum += gain;
    totals.set(day, total);
  }
  const days = totals.size;
  const gain = rows.length ? (corrected - spoiled - unresolved) / rows.length : null;
  const variance =
    days > 1
      ? ((days / (days - 1)) *
          [...totals.values()].reduce((sum, b) => sum + (b.sum - b.count * gain) ** 2, 0)) /
        rows.length ** 2
      : null;
  // The fixed-look checks are additional vetoes. Their nominal p-values
  // alone never authorize a switch after repeated interim reviews.
  const clusteredP =
    variance > 0
      ? jStat.studentt.cdf(-gain / Math.sqrt(variance), days - 1)
      : gain > 0 && days > 1
        ? 0
        : 1;
  const exactP = corrected ? jStat.ibeta(0.5, corrected, spoiled + unresolved + 1) : 1;
  const logValue = logEvidence(blocks);
  const requiredLogEvidence = -Math.log(plan.alpha);
  const supported =
    days >= plan.minimumDays &&
    gain > 0 &&
    logValue >= requiredLogEvidence &&
    exactP <= plan.alpha &&
    clusteredP <= plan.alpha;
  return {
    corrected,
    spoiled,
    unresolved,
    gain,
    days,
    exactP,
    clusteredP,
    logEvidence: logValue,
    requiredLogEvidence,
    anytimeP: Math.max(Number.MIN_VALUE, Math.exp(-Math.max(0, logValue))),
    supported,
  };
};
