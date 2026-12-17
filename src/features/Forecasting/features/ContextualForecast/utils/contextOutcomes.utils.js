// Future information is kept on the research side of the join. Only full
// UTC minute bars starting at or after the later of issuance/open are usable.
export const contextOutcomes = (row, settled, asOf) => {
  const { pathBars, pathAvailableAt, close, target } = settled;
  const {
    startsAt,
    issuedAt,
    price,
    scale,
    trendDirection,
    regime,
    volatility,
    protectedLevel,
    boundaries,
  } = row;
  const aligned = (close - target) * trendDirection;
  const events = {
    continuation: trendDirection ? aligned > 0 : null,
    reversal: trendDirection ? aligned < 0 : null,
    nearOpen: scale ? Math.abs(close - target) <= scale / 4 : null,
    insufficientMovement:
      row.target > 0 && row.price !== target ? price < target === close < target : null,
  };
  const base = { events, difference: close - target, closingMove: close - price };
  if (
    !scale ||
    !Array.isArray(pathBars) ||
    pathBars.length !== 15 ||
    !(pathAvailableAt <= asOf) ||
    !pathBars.every(
      (bar, i) =>
        bar?.startAt === startsAt + i * 60000 &&
        bar.endAt === bar.startAt + 60000 &&
        bar.availableAt >= bar.endAt &&
        bar.availableAt <= pathAvailableAt &&
        [bar.low, bar.high, bar.open, bar.close].every((x) => Number.isFinite(x) && x > 0) &&
        bar.low <= Math.min(bar.open, bar.close) &&
        bar.high >= Math.max(bar.open, bar.close),
    )
  )
    return base;
  const bars = pathBars.filter((bar) => bar.startAt >= issuedAt);
  if (!bars.length) return base;
  const path = bars.map((bar) => [
    (row.expiresAt - bar.endAt) / 1000,
    (bar.high - price) / scale,
    (bar.low - price) / scale,
  ]);
  const last = bars.at(-1).close;
  const net = last - bars[0].open;
  const variation = bars.reduce(
    (sum, b, i) => sum + Math.abs(b.close - (bars[i - 1]?.close ?? b.open)),
    0,
  );
  const efficiency = variation ? Math.abs(net) / variation : 0;
  const high = Math.max(...bars.map((b) => b.high));
  const low = Math.min(...bars.map((b) => b.low));
  const range = high - low;
  const early = bars.slice(0, -3);
  const pastVolatility = row.sigma;
  const realized = Math.sqrt(
    bars.reduce((sum, b) => sum + Math.log(b.close / b.open) ** 2, 0) / bars.length,
  );
  const trending = efficiency >= 0.5;
  const ranging = efficiency <= 0.2;
  const trend = ['bullish', 'bearish'].includes(regime);
  const structuralBreak =
    trendDirection && protectedLevel > 0
      ? bars.some((b) => trendDirection * (b.close - protectedLevel) < 0)
      : null;
  const { support, resistance } = boundaries;
  const evaluate = (level, side) => {
    if (!(level > 0)) return { accepted: null, failed: null, rejection: null };
    const crossed = row.breakDirection === side || bars.some((b) => side * (b.close - level) > 0);
    const touched = bars.some((b) => side * (side === 1 ? b.high - level : b.low - level) >= 0);
    const held = side * (last - level) > 0;
    return {
      accepted: crossed && held,
      failed: crossed && !held,
      rejection: touched && !crossed && !held,
    };
  };
  const up = evaluate(resistance, 1),
    down = evaluate(support, -1);
  const failed = trendDirection === 1 ? up.failed : trendDirection === -1 ? down.failed : null;
  const attempted = row.breakDirection === 1 ? up : row.breakDirection === -1 ? down : null;
  const directional = trending && Math.sign(net) === trendDirection;
  Object.assign(events, {
    structuralBreak,
    changeOfCharacter:
      structuralBreak == null
        ? null
        : structuralBreak && trendDirection * (last - protectedLevel) < 0,
    failedContinuation: failed,
    breakoutSuccess: attempted?.accepted ?? null,
    breakoutFailure: attempted?.failed ?? null,
    upsideAcceptance: up.accepted,
    downsideAcceptance: down.accepted,
    resistanceRejection: up.rejection,
    supportRejection: down.rejection,
    range: support > 0 && resistance > support ? high <= resistance && low >= support : null,
    contraction: pastVolatility > 0 ? realized < pastVolatility : null,
    lateExpansion:
      early.length >= 3
        ? Math.abs(last - early.at(-1).close) >
          Math.max(...early.map((b) => b.high)) - Math.min(...early.map((b) => b.low))
        : null,
    trendToConsolidation: trend ? ranging : null,
    rangeToBreakout:
      regime === 'ranging' && up.accepted != null && down.accepted != null
        ? up.accepted || down.accepted
        : null,
    bullishToBearish: regime === 'bullish' ? trending && net < 0 : null,
    bearishToBullish: regime === 'bearish' ? trending && net > 0 : null,
    lowToExpansion:
      volatility === 'low' && pastVolatility > 0 ? realized >= 1.45 * pastVolatility : null,
    highToStable:
      ['elevated', 'extreme'].includes(volatility) && pastVolatility > 0
        ? realized < pastVolatility
        : null,
    trendToExhaustion:
      trend && trendDirection && range > 0 ? trendDirection * net <= 0 && !trending : null,
    failedReversalToContinuation: row.maturity === 'failed_reversal' ? directional : null,
    chopToDirection: regime === 'choppy' ? trending : null,
  });
  return {
    ...base,
    path,
    pathAvailableAt,
    maximumUp: Math.max(0, high - price),
    maximumDown: Math.max(0, price - low),
  };
};

// Standardize future excursions by each historical round's *opening*
// volatility budget, then test today's fixed distances in the same units.
export const firstPassage = (prior, hypothesis, side) => {
  const path = prior.path
    ?.filter(([remaining]) => remaining + 60 <= hypothesis.seconds)
    .map(([remaining, high, low]) => [hypothesis.seconds - remaining, high, low]);
  const scale = hypothesis.volatilityBudget;
  if (!path?.length || !scale || !Number.isFinite(hypothesis.distance)) return {};
  const a = hypothesis.distance / scale;
  const b =
    hypothesis.distanceToInvalidation == null ? null : hypothesis.distanceToInvalidation / scale;
  const objective = path.find(([, high, low]) => (side === 1 ? high >= a : low <= -a))?.[0] ?? null;
  const invalidation =
    b == null
      ? null
      : (path.find(([, high, low]) => (side === 1 ? low <= -b : high >= b))?.[0] ?? null);
  const ambiguous = objective !== null && objective === invalidation;
  return {
    reached: objective !== null,
    objective,
    invalidation,
    invalidatedFirst:
      ambiguous || b === null
        ? null
        : invalidation !== null && (objective === null || invalidation < objective),
    ambiguous,
  };
};
