import { compareKalshiSettlementTotal } from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import {
  formatDecimalUnits,
  parseDecimalUnits,
  roundRationalUnits,
} from '@/utils/fixedPoint.utils';

const gcd = (left, right) => {
  while (right) [left, right] = [right, left % right];
  return left;
};

// Preserve the path's issued displacements and the original decimal BRTI anchor.
// Decimal knots and millisecond offsets make interpolation rational. Round only
// after combining all 60 official seconds, including the already observed ones.
export const projectPricePathAverage = (
  path,
  anchorValue,
  knownTotal,
  times,
  targetValue,
  halfway,
) => {
  const anchor = parseDecimalUnits(anchorValue, 18);
  const numericAnchor = parseDecimalUnits(String(path.points[0].price), 18);
  if (anchor === null || numericAnchor === null) return { reason: 'unrepresentable_path_price' };
  const target = parseDecimalUnits(targetValue, 18);
  const numericTarget = Number(targetValue);
  const sideOfStrikeDiffers = (exact, numeric) =>
    exact < target !== numeric < numericTarget || exact > target !== numeric > numericTarget;
  const offset = anchor - numericAnchor;
  let total = knownTotal;
  let denominator = 1n;
  let index = 0;
  let leftPrice = anchor;
  let targetPrecisionLimited = false;
  for (let segment = 1; segment < path.points.length && index < times.length; segment++) {
    const left = path.points[segment - 1];
    const right = path.points[segment];
    const rightUnits = parseDecimalUnits(String(right.price), 18);
    if (rightUnits === null || rightUnits + offset <= 0n)
      return { reason: 'unrepresentable_path_price' };
    const rightPrice = rightUnits + offset;
    if (sideOfStrikeDiffers(leftPrice, left.price) || sideOfStrikeDiffers(rightPrice, right.price))
      targetPrecisionLimited = true;
    const width = BigInt(right.elapsedMs - left.elapsedMs);
    let elapsedTotal = 0n;
    let count = 0n;
    while (index < times.length && times[index] <= right.elapsedMs) {
      elapsedTotal += BigInt(times[index] - left.elapsedMs);
      count++;
      index++;
    }
    if (count) {
      const contribution = leftPrice * width * count + (rightPrice - leftPrice) * elapsedTotal;
      const common = gcd(denominator, width);
      total = total * (width / common) + contribution * (denominator / common);
      denominator *= width / common;
    }
    leftPrice = rightPrice;
  }
  if (index !== times.length) return { reason: 'path_ends_before_settlement' };
  const meanUnits = roundRationalUnits(total, 60n * denominator, 'half-even');
  const comparison = compareKalshiSettlementTotal(total, targetValue, halfway, denominator);
  return {
    reason: comparison.reason,
    // For display only. The YES/NO comparison above used the full rational total.
    projectedAverage: Number(formatDecimalUnits(meanUnits, 18)),
    roundedAverage: comparison.roundedAverage ?? null,
    conditionalResult: comparison.localResult ?? null,
    targetPrecisionLimited,
  };
};
