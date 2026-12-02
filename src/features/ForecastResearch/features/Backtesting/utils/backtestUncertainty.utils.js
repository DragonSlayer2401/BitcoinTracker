import { backtestProtocol } from './backtestProtocol.utils.js';

const policy = backtestProtocol.uncertainty;
const isTime = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
const comparisonTargets = ['directional', 'settlement', 'settlementSide'];
const isLoss = (value, target) =>
  value === null ||
  (Number.isFinite(value) && value >= 0 && (target === 'directional' || value <= 1));

export const planPairedBlocks = (target) => {
  if (!comparisonTargets.includes(target)) throw new TypeError('Unknown paired comparison target.');
  const { lowerGainMargin, alternativeGain, assumedBlockSd, maximumHalfWidth } =
    backtestProtocol.gates[target];
  const forPower = Math.ceil(
    (((policy.criticalZ + policy.powerZ) * assumedBlockSd) / (alternativeGain - lowerGainMargin)) **
      2,
  );
  const forPrecision = Math.ceil(((policy.criticalZ * assumedBlockSd) / maximumHalfWidth) ** 2);
  return { forPower, forPrecision, minimumEffectiveBlocks: Math.max(forPower, forPrecision) };
};

const makeTimeBlocks = (units, blockMs, originAt) => {
  const blocks = new Map();
  for (const unit of units) {
    const startAt = originAt + Math.floor((unit.startAt - originAt) / blockMs) * blockMs;
    const block = blocks.get(startAt) ?? { startAt, count: 0, gain: 0 };
    block.count++;
    block.gain += unit.baselineLoss - unit.candidateLoss;
    blocks.set(startAt, block);
  }
  return [...blocks.values()];
};

// Ratio of summed gains to summed paired counts estimates the same unit-weighted
// gain in each draw even when outages or abstentions change daily sample sizes.
const estimateBlockInterval = (units, blockMs, originAt) => {
  const blocks = makeTimeBlocks(units, blockMs, originAt);
  const sizes = blocks.map((block) => block.count);
  const squaredWeights = sizes.reduce((sum, size) => sum + size * size, 0);
  const effectiveBlocks = squaredWeights ? units.length ** 2 / squaredWeights : 0;
  const gain = units.length
    ? blocks.reduce((sum, block) => sum + block.gain, 0) / units.length
    : null;
  const summary = {
    blockMs,
    blocks: blocks.length,
    effectiveBlocks,
    blockSizes: sizes,
    blockStartsAt: blocks.map((block) => block.startAt),
    gain,
    interval: null,
    halfWidth: null,
  };
  if (effectiveBlocks < policy.minimumForDescriptiveInterval)
    return { ...summary, reason: 'insufficient-effective-time-blocks' };
  const firstMean = blocks[0].gain / blocks[0].count;
  if (blocks.every((block) => block.gain / block.count === firstMean))
    return { ...summary, reason: 'no-observed-between-block-variation' };

  let seed = policy.seed;
  const samples = [];
  for (let replicate = 0; replicate < policy.replicates; replicate++) {
    let sum = 0;
    let count = 0;
    for (let index = 0; index < blocks.length; index++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const block = blocks[Math.floor((seed / 4294967296) * blocks.length)];
      sum += block.gain;
      count += block.count;
    }
    samples.push(sum / count);
  }
  samples.sort((a, b) => a - b);
  const tail = policy.familyAlpha / (2 * policy.comparisons.length);
  const lower = samples[Math.floor(tail * (samples.length - 1))];
  const upper = samples[Math.ceil((1 - tail) * (samples.length - 1))];
  return { ...summary, interval: [lower, upper], halfWidth: (upper - lower) / 2, reason: null };
};

/**
 * One target, horizon/checkpoint and comparator per invocation. Losses for
 * settlement groups are equal-weighted within group before entering here.
 * Include the inclusive directional endpoint inside the half-open time window.
 * Null losses retain unavailable units. Supply the registered UTC window start
 * for a scheduled final test; omitting it yields descriptive inference only.
 * @param {{id:string,startAt:number,endAt:number,candidateLoss:number|null,baselineLoss:number|null}[]} units
 * @param {{target:string,windowStartAt?:number|null}} options
 */
export const estimatePairedGain = (units, { target, windowStartAt = null }) => {
  const plan = planPairedBlocks(target);
  const dayMs = policy.blockMs;
  if (
    !Array.isArray(units) ||
    (windowStartAt !== null && (!isTime(windowStartAt) || windowStartAt % dayMs !== 0))
  )
    throw new TypeError('Expected grouped units and an optional UTC-midnight window start.');
  const endAt =
    windowStartAt === null ? null : windowStartAt + backtestProtocol.folds.finalDays * dayMs;
  const ids = new Set();
  for (const unit of units) {
    if (
      !unit ||
      typeof unit.id !== 'string' ||
      !unit.id.trim() ||
      ids.has(unit.id) ||
      !isTime(unit.startAt) ||
      !isTime(unit.endAt) ||
      unit.startAt >= unit.endAt ||
      !isLoss(unit.candidateLoss, target) ||
      !isLoss(unit.baselineLoss, target)
    )
      throw new TypeError(
        'Expected one uniquely identified unit with a valid time window and paired finite losses or null.',
      );
    if (windowStartAt !== null && (unit.startAt < windowStartAt || unit.startAt >= endAt))
      throw new RangeError('Unit starts outside the registered final window.');
    ids.add(unit.id);
  }
  const ordered = [...units].sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt);
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (
      target === 'directional'
        ? current.startAt === previous.startAt
        : current.startAt < previous.endAt
    )
      throw new Error(
        'Supply one direction decision per cutoff or one intact, nonoverlapping settlement group.',
      );
  }
  const paired = ordered.filter(
    (unit) => unit.candidateLoss !== null && unit.baselineLoss !== null,
  );
  const withinDay = paired.filter(
    (unit) => Math.floor(unit.startAt / dayMs) === Math.floor((unit.endAt - 1) / dayMs),
  );
  // Anchor to a fixed epoch for descriptive reports, never the first scored row.
  const originAt = windowStartAt ?? 0;
  const primary = estimateBlockInterval(withinDay, dayMs, originAt);
  const sensitivity = estimateBlockInterval(withinDay, policy.sensitivityBlockMs, originAt);
  const { lowerGainMargin, maximumHalfWidth } = backtestProtocol.gates[target];
  const tests = {
    effectiveDailyBlocks: primary.effectiveBlocks >= plan.minimumEffectiveBlocks,
    minimumUnits:
      withinDay.length >= backtestProtocol.gates.support.minimumPairedDecisionsOrContractGroups,
    measuredPrecision: primary.halfWidth === null ? null : primary.halfWidth <= maximumHalfWidth,
    lowerBound: primary.interval ? primary.interval[0] > lowerGainMargin : null,
    effectiveTwoDayBlocks: sensitivity.effectiveBlocks >= policy.minimumSensitivityBlocks,
    sensitivityLowerBound: sensitivity.interval ? sensitivity.interval[0] > lowerGainMargin : null,
  };
  return {
    method: policy.method,
    target,
    seed: policy.seed,
    replicates: policy.replicates,
    marginalConfidenceLevel: 1 - policy.familyAlpha / policy.comparisons.length,
    familyConfidenceLevel: 1 - policy.familyAlpha,
    windowStartAt,
    windowEndAt: endAt,
    scheduledUnitsSupplied: units.length,
    pairedUnits: paired.length,
    missingPair: units.length - paired.length,
    crossingDayBoundary: paired.length - withinDay.length,
    inferenceUnits: withinDay.length,
    allPairedGain: paired.length
      ? paired.reduce((sum, unit) => sum + (unit.baselineLoss - unit.candidateLoss), 0) /
        paired.length
      : null,
    primary,
    sensitivity,
    plan,
    tests,
    // This covers loss statistics only. The preregistered schedule, provenance,
    // class support, calibration, coverage, selection and operational gates are separate.
    passesLossGates:
      windowStartAt === null ? null : Object.values(tests).every((value) => value === true),
  };
};
