// @ts-check
import jStat from 'jstat';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';

const priceScale = 10n ** 18n;
const cent = priceScale / 100n;
const upperDecileZ = 1.2815515655446004;
const asRatio = (numerator, denominator) => Number(numerator) / Number(denominator);

/** Each scenario uses one terminal BRTI price on an uninterrupted linear path
 * from the current anchor. Its sixty-slot average is affine in that one draw.
 * The expected value is the arithmetic mean before rounding. Contract outcome
 * probabilities and the displayed quantile range reflect nearest-cent rounding.
 * @param {{anchorValue:string,forecast:import('../../../TechnicalForecast/utils/chartForecast.utils').ChartHorizonForecast,
 * cutoff:number,knownTotal:bigint,futureTimes:number[],targetValue:string}} input */
export const projectChartSettlementPath = ({
  anchorValue,
  forecast,
  cutoff,
  knownTotal,
  futureTimes,
  targetValue,
}) => {
  const anchor = parseDecimalUnits(anchorValue, 18);
  const mean = forecast.expectedPrice;
  const center = parseDecimalUnits(String(mean), 18);
  const { lower, upper } = forecast.range;
  if (
    anchor === null ||
    center === null ||
    !(lower > 0 && lower < upper) ||
    !Number.isFinite(upper)
  )
    return { reason: 'insufficient_chart_path_range' };
  const logWidth = Math.log1p((upper - lower) / lower);
  const sigma = logWidth / (2 * (forecast.mode === 'trained' ? upperDecileZ : 1));
  const varianceAdjustment = sigma ** 2 / 2;
  // A positive lognormal endpoint preserves the issued arithmetic mean.
  // Trained width preserves the calibration p90:p10 ratio. The heuristic
  // width is explicitly assumed to span two log standard deviations.
  const terminalAt = (z) => mean * Math.exp(z * sigma - varianceAdjustment);
  const q10 = terminalAt(-upperDecileZ);
  const q90 = terminalAt(upperDecileZ);
  if (!(sigma > 0 && q10 > 0 && q10 < q90 && Number.isFinite(q90)))
    return { reason: 'unrepresentable_chart_path_width' };
  const horizonMs = BigInt(forecast.horizonSeconds * 1000);
  const elapsedMs = futureTimes.reduce((sum, time) => sum + BigInt(time - cutoff), 0n);
  const intercept =
    knownTotal * horizonMs + (BigInt(futureTimes.length) * horizonMs - elapsedMs) * anchor;
  const divisor = 60n * horizonMs;
  const meanTotal = intercept + elapsedMs * center;
  const expectedSettlement = asRatio(meanTotal, divisor * priceScale);
  const targetCents = parseDecimalUnits(targetValue, 2);
  if (targetCents === null) return { reason: 'invalid_settlement_target' };
  // A continuous path draw hits an exact half cent with probability zero.
  // Keep original decimal slots and the official half-cent boundary exact
  // through subtraction before conversion to a probability.
  const required = (targetCents * cent - cent / 2n) * divisor - intercept;
  let probabilityYes = 1;
  if (required > 0n) {
    const meanContribution = elapsedMs * center;
    // Near the mean, the small integer difference preserves tiny margins.
    // Far away, log of the positive ratio avoids cancellation near -1.
    const ratio = asRatio(required, meanContribution);
    const logRatio =
      ratio > 0.5 && ratio < 2
        ? Math.log1p(asRatio(required - meanContribution, meanContribution))
        : Math.log(ratio);
    probabilityYes = jStat.normal.cdf(-(logRatio + varianceAdjustment) / sigma, 0, 1);
  }
  const interceptPrice = asRatio(intercept, divisor * priceScale);
  const slope = asRatio(elapsedMs, divisor);
  const settlementAt = (terminal) => Math.round((interceptPrice + slope * terminal) * 100) / 100;
  return {
    reason: null,
    probabilityYes,
    probabilityNo: 1 - probabilityYes,
    expectedSettlement,
    settlementInterval: {
      lower: settlementAt(q10),
      upper: settlementAt(q90),
      nominalCoverage: null,
    },
  };
};
