// @ts-check
import { parseDecimalUnits } from '../../../../../../utils/fixedPoint.utils.js';
import { compareKalshiSettlementTotal } from '../../../../../MarketData/utils/kalshi/marketSpecification.utils.js';

const onlyKeys = (record, keys) =>
  record &&
  typeof record === 'object' &&
  !Array.isArray(record) &&
  Object.keys(record).every((key) => keys.includes(key));
const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512;
const isTime = (value) => Number.isSafeInteger(value) && value > 0;
const units = (price) => parseDecimalUnits(price, 18);
const positivePrice = (price) => {
  const amount = units(price);
  return amount !== null && amount > 0n;
};
const conditioningKeys = [
  'observedAt',
  'receivedAt',
  'availableAt',
  'revisionId',
  'sourceAmendedAt',
  'value',
];

// The ensemble carries market-only observations used to condition all its scenarios.
// Match the actual revision and first availability. A missing second stays unobserved.
const matchesConditioning = (conditioning, slots, window, cutoff) => {
  if (!Array.isArray(conditioning) || conditioning.length > 1000) return false;
  const byTime = new Map();
  for (const item of conditioning) {
    if (
      !onlyKeys(item, conditioningKeys) ||
      !isTime(item.observedAt) ||
      item.observedAt % 1000 ||
      !isTime(item.receivedAt) ||
      item.receivedAt < item.observedAt ||
      !isTime(item.availableAt) ||
      item.availableAt < item.receivedAt ||
      item.availableAt > cutoff ||
      !(
        item.sourceAmendedAt === null ||
        (isTime(item.sourceAmendedAt) &&
          item.sourceAmendedAt >= item.observedAt &&
          item.sourceAmendedAt <= item.receivedAt)
      ) ||
      !identifier(item.revisionId) ||
      !positivePrice(item.value) ||
      byTime.has(item.observedAt)
    )
      return false;
    byTime.set(item.observedAt, item);
  }
  const windowCount = conditioning.filter(
    (item) => item.observedAt > window.startAt && item.observedAt <= window.endAt,
  ).length;
  return (
    windowCount === slots.knownSlots.length &&
    slots.knownSlots.every((slot) => {
      const item = byTime.get(slot.observedAt);
      return (
        item &&
        item.receivedAt === slot.receivedAt &&
        item.availableAt === slot.availableAt &&
        item.revisionId === slot.revisionId &&
        item.sourceAmendedAt === slot.sourceAmendedAt &&
        units(item.value) === units(slot.value)
      );
    })
  );
};

/** Phase 5 has no validated joint process. Only explicitly synthetic BRTI ensembles
 * are admitted to this arithmetic seam. A new fitted model requires a separate admission
 * policy. A serialized calibration flag cannot authorize historical or live predictions.
 * Prices are absolute decimal USD/BTC on a contiguous one-second grid. Each scenario
 * supplies one coherent trajectory and a positive integer frequency weight.
 */
export const projectSettlementPaths = (forecast, specification, slots) => {
  const law = forecast.jointPath;
  if (forecast.provenance !== 'synthetic-fixture' || law.modelId !== 'synthetic-brti-scenarios-v1')
    return { reason: 'unsupported_joint_path_model' };
  const window = specification.closingWindow;
  if (
    !onlyKeys(law, [
      'status',
      'version',
      'modelId',
      'measure',
      'sourceId',
      'unit',
      'snapshotId',
      'decisionAt',
      'horizonSeconds',
      'anchorId',
      'startAt',
      'conditioning',
      'scenarios',
    ]) ||
    law.version !== 'brti-joint-scenarios-v1' ||
    law.status !== 'available' ||
    law.measure !== 'synthetic-frequency' ||
    law.sourceId !== 'cf-brti' ||
    law.unit !== 'USD/BTC' ||
    law.snapshotId !== forecast.snapshotId ||
    law.decisionAt !== forecast.decisionAt ||
    law.horizonSeconds !== forecast.horizonSeconds ||
    law.anchorId !== forecast.anchor.id ||
    !isTime(law.startAt) ||
    law.startAt % 1000
  )
    return { reason: 'incompatible_joint_path' };
  const endAt = Math.floor((law.decisionAt + 1000 * law.horizonSeconds) / 1000) * 1000;
  const length = (endAt - law.startAt) / 1000 + 1;
  if (
    endAt < window.endAt ||
    length <= 0 ||
    length > 1000 ||
    [...slots.missingTimes, ...slots.futureTimes].some((time) => time < law.startAt)
  )
    return { reason: 'joint_path_grid_incomplete' };
  if (
    !matchesConditioning(law.conditioning, slots, window, forecast.decisionAt) ||
    law.conditioning.some(
      (item) =>
        item.observedAt === forecast.anchor.eventAt && Number(item.value) !== forecast.anchor.price,
    )
  )
    return { reason: 'joint_path_conditioning_mismatch' };
  if (!Array.isArray(law.scenarios) || !law.scenarios.length || law.scenarios.length > 1000)
    return { reason: 'invalid_joint_scenarios' };
  const knownTotal = slots.knownSlots.reduce((sum, slot) => sum + units(slot.value), 0n);
  const unknown = [...slots.missingTimes, ...slots.futureTimes].map(
    (time) => (time - law.startAt) / 1000,
  );
  const ids = new Set();
  const averages = [];
  let mass = 0n;
  let yesMass = 0n;
  let weightedCents = 0n;
  for (const scenario of law.scenarios) {
    if (
      !onlyKeys(scenario, ['id', 'weight', 'prices']) ||
      !identifier(scenario.id) ||
      ids.has(scenario.id) ||
      !Number.isSafeInteger(scenario.weight) ||
      scenario.weight < 1 ||
      !Array.isArray(scenario.prices) ||
      scenario.prices.length !== length ||
      !Array.from(scenario.prices).every(positivePrice)
    )
      return { reason: 'invalid_joint_scenarios' };
    ids.add(scenario.id);
    const priceAt = (time) => scenario.prices[(time - law.startAt) / 1000];
    if (
      law.conditioning.some(
        (item) =>
          item.observedAt >= law.startAt && units(priceAt(item.observedAt)) !== units(item.value),
      ) ||
      (forecast.anchor.eventAt >= law.startAt &&
        Number(priceAt(forecast.anchor.eventAt)) !== forecast.anchor.price)
    )
      return { reason: 'joint_path_conditioning_mismatch' };
    const total = unknown.reduce((sum, index) => sum + units(scenario.prices[index]), knownTotal);
    const comparison = compareKalshiSettlementTotal(
      total,
      specification.target.value,
      specification.rounding.halfway,
    );
    if (comparison.reason) return { reason: comparison.reason };
    const cents = parseDecimalUnits(comparison.roundedAverage, 2);
    const weight = BigInt(scenario.weight);
    averages.push({ cents, weight });
    mass += weight;
    weightedCents += cents * weight;
    if (comparison.localResult === 'YES') yesMass += weight;
  }
  averages.sort((a, b) => (a.cents < b.cents ? -1 : a.cents > b.cents ? 1 : 0));
  const quantile = (tenth) => {
    let cumulative = 0n;
    for (const { cents, weight } of averages) {
      cumulative += weight;
      if (10n * cumulative >= tenth * mass) return Number(cents) / 100;
    }
  };
  return {
    reason: null,
    modelUsed: law.modelId,
    quality: 'synthetic-scenarios',
    probabilityYes: Number(yesMass) / Number(mass),
    probabilityNo: Number(mass - yesMass) / Number(mass),
    expectedSettlement: Number(weightedCents) / Number(mass) / 100,
    settlementInterval: { lower: quantile(1n), upper: quantile(9n), nominalCoverage: 0.8 },
    scenarioCount: averages.length,
  };
};
