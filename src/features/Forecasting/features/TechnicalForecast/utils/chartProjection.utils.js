// @ts-check
// Magnitudes are in the chart's quote currency. Historical moves provide a scale
// for this horizon; they are unconditional on the formation or its outcome.
const measureHorizonMoves = (bars, steps, quantile) => {
  const moves = [];
  if (Number.isInteger(steps) && steps > 0) {
    for (let i = bars.length - 1; i >= steps && moves.length < 30; i -= steps) {
      moves.push(Math.abs(Math.log(bars[i].close) - Math.log(bars[i - steps].close)));
    }
  }
  if (moves.length < 5) return { count: moves.length, typicalMove: null };
  moves.sort((a, b) => a - b);
  const rank = (moves.length - 1) * quantile;
  const lower = Math.floor(rank);
  const typicalMove = moves[lower] + (moves[Math.ceil(rank)] - moves[lower]) * (rank - lower);
  return { count: moves.length, typicalMove };
};

/** Price scenarios conditional on a chart hypothesis. The range has no nominal
 * coverage and the scenarios carry no probability weights. */
export const projectChartMovement = ({ analysis, chart, anchorPrice, horizonSeconds }) => {
  const { frame, bars, indicators } = chart;
  const steps = horizonSeconds / frame.intervalSeconds;
  const { atr, realizedVolatility5, realizedVolatility30 } = indicators.features;
  const { recent, prior } = frame.regime.measurements;
  const trueRange = atr.value ?? (recent.meanTrueRange + prior.meanTrueRange) / 2;
  const barScale = Math.max(
    Math.log1p(trueRange / anchorPrice),
    realizedVolatility5.value ?? 0,
    realizedVolatility30.value ?? 0,
  );
  const horizonScale = barScale * Math.sqrt(steps);
  if (!Number.isFinite(horizonScale) || horizonScale <= 0) return null;
  const strength = analysis.projectionStrength;
  const quantile = strength === 'supported' ? 0.5 : strength === 'contested' ? 0.1 : 0.25;
  const provisionalFraction = strength === 'supported' ? 1 : strength === 'contested' ? 0.25 : 0.5;
  const observed = measureHorizonMoves(bars, steps, quantile);
  const side = analysis.outlook === 'bullish' ? 1 : analysis.outlook === 'bearish' ? -1 : 0;
  const priceLevels = side > 0 ? analysis.resistance : analysis.support;
  const ahead = [...analysis.objectives, ...priceLevels]
    .filter((price) => (price - anchorPrice) * side > 0)
    .sort((a, b) => (a - b) * side);
  const objective = ahead[0] ?? null;
  const distance =
    objective === null ? Infinity : Math.abs(Math.log(objective) - Math.log(anchorPrice));
  const objectiveScaleSeconds = frame.intervalSeconds * (distance / barScale) ** 2;
  const moveScale = Math.min(
    observed.typicalMove ?? horizonScale * provisionalFraction,
    horizonScale,
  );
  const move = Math.min(distance, moveScale * (analysis.zoneReactionWeight ?? 1));
  const candidatePrice = anchorPrice * Math.exp(side * move);
  const expectedPrice =
    objective === null
      ? candidatePrice
      : side > 0
        ? Math.min(objective, candidatePrice)
        : Math.max(objective, candidatePrice);
  const range = {
    lower: Math.min(anchorPrice, expectedPrice) * Math.exp(-horizonScale),
    upper: Math.max(anchorPrice, expectedPrice) * Math.exp(horizonScale),
  };
  if (
    ![expectedPrice, range.lower, range.upper].every((value) => Number.isFinite(value) && value > 0)
  )
    return null;
  const resolved =
    analysis.outlook !== 'uncertain' && (!side || (expectedPrice - anchorPrice) * side > 0);
  return {
    expectedDisplacement: resolved ? expectedPrice - anchorPrice : null,
    expectedPrice: resolved ? expectedPrice : null,
    range,
    uncertainty: {
      method: 'unvalidated-horizon-range',
      horizonLogScale: horizonScale,
      absoluteMoveSamples: observed.count,
      absoluteMoveQuantile: observed.typicalMove === null ? null : quantile,
      absoluteLogMove: observed.typicalMove,
      fallbackSpanFraction: observed.typicalMove === null ? provisionalFraction : null,
      limitingPriceLevel: objective,
      objectiveWithinHorizonScale: objective === null ? null : distance <= horizonScale,
      objectiveScaleSeconds: Number.isFinite(objectiveScaleSeconds) ? objectiveScaleSeconds : null,
      nominalCoverage: null,
    },
    scenarios: [
      { outcome: 'decline', price: range.lower },
      { outcome: 'unchanged', price: anchorPrice },
      { outcome: 'advance', price: range.upper },
    ],
  };
};
