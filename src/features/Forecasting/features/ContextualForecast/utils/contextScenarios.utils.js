const finite = Number.isFinite;
const closest = (price, side, levels) =>
  levels
    .filter((level) => finite(level) && level > 0 && side * (level - price) > 0)
    .sort((a, b) => side * (a - b))[0] ?? null;
const pretty = (state) => state?.replaceAll('_', ' ');
const dollars = (price) => '$' + price.toFixed(2);
const describeCase = (row, side) => {
  const { technical, price, features, expiresAt, decisionAt, evidence, target } = row;
  const { trend, structure, relationships, momentum, pressure, resistance, support } = technical;
  const up = side === 1;
  const toward = up ? 'above' : 'below';
  const noun = up ? 'resistance' : 'support';
  const direction = up ? 'bullish' : 'bearish';
  const sign = up ? 'up' : 'down';
  const opposite = up ? 'below' : 'above';
  const edge = up ? resistance : support;
  const barrier = up ? support : resistance;
  const frameLevels = Object.values(technical.frames ?? {})
    .filter((frame) => frame?.seconds >= 60 && frame.count >= 5)
    .map((frame) => frame[noun]);
  const boundary = closest(price, side, [
    edge?.currentLevel,
    edge?.level,
    evidence[noun],
    ...frameLevels,
  ]);
  const paths = (evidence.paths ?? []).filter((item) => item.direction === direction);
  const objective =
    closest(
      price,
      side,
      paths.map((item) => item.objective),
    ) ??
    boundary ??
    closest(price, side, [target]);
  const invalidation = closest(price, -side, [
    barrier?.currentLevel,
    barrier?.level,
    trend.direction === side ? structure.protectedLevel : null,
    ...paths.map((p) => p.invalidation),
  ]);
  const seconds = (expiresAt - decisionAt) / 1000;
  const distance = objective === null ? null : Math.abs(price - objective);
  const required = distance === null ? null : (distance * 60) / seconds;
  const supporting = [],
    contradicting = [];
  // Describe distinct evidence families. No count of statements enters inference.
  const fact = (observed, text) => {
    if (!observed || !finite(observed)) return;
    (side * observed > 0 ? supporting : contradicting).push(text);
  };
  const label = (value) => (value > 0 ? 'bullish' : 'bearish');
  if (trend.direction) {
    const name = label(trend.direction);
    const reversed = trend.stage === 'confirmed_reversal';
    fact(
      reversed ? -trend.direction : trend.direction,
      reversed
        ? 'Price closed through the level protecting the ' + name + ' trend.'
        : 'The recent sequence of price swings is ' + name + '.',
    );
    if (finite(trend.impulseRatio) && trend.impulseRatio < 1)
      fact(-trend.direction, 'The latest ' + name + ' impulse was smaller than the previous one.');
    if (finite(trend.pullbackRatio) && trend.pullbackRatio > 1)
      fact(-trend.direction, 'The latest pullback exceeded the impulse that preceded it.');
  }
  fact(
    relationships.higherDirection,
    'The larger timeframes show a ' + label(relationships.higherDirection) + ' structure.',
  );
  fact(
    relationships.shortDirection,
    'Immediate price movement is ' + label(relationships.shortDirection) + '.',
  );
  if (momentum.divergence)
    fact(
      -trend.direction,
      'Momentum has diverged from the ' + label(trend.direction) + ' advance.',
    );
  if (['weakening', 'vulnerable', 'developing_failure'].includes(structure.state))
    fact(
      -trend.direction,
      'The ' +
        label(trend.direction) +
        ' structure ' +
        (structure.state === 'developing_failure'
          ? 'is starting to fail.'
          : 'is ' + structure.state + '.'),
    );
  if (
    [
      'effective_buying',
      'effective_selling',
      'potential_buy_absorption',
      'potential_sell_absorption',
      'pressure_exhaustion',
    ].includes(pressure?.state) &&
    finite(features.pressure_spot) &&
    features.pressure_spot !== 0
  ) {
    const ineffective = /absorp|ineffective|exhaust/.test(pressure.state);
    fact(
      Math.sign(features.pressure_spot) * (ineffective ? -1 : 1),
      'Trade flow shows ' + pretty(pressure.state) + '.',
    );
  }
  for (const [level, breakSide, name] of [
    [resistance, 1, 'resistance'],
    [support, -1, 'support'],
  ]) {
    const state = level?.breakout?.state;
    if (['developing', 'accepted', 'retest', 'failed', 'failed_retest'].includes(state))
      fact(
        breakSide * (state.startsWith('failed') ? -1 : 1),
        'The move through ' + name + ' is ' + pretty(state) + '.',
      );
    else if (level?.state?.includes('rejection'))
      fact(-breakSide, 'The response at ' + name + ' shows ' + pretty(level.state) + '.');
  }
  const scenario =
    relationships.higherDirection === -side
      ? 'A ' + direction + ' correction within a larger ' + label(-side) + ' trend.'
      : trend.direction === side
        ? 'Continuation of the ' + direction + ' trend.'
        : trend.direction === -side
          ? 'A reversal toward the ' + (up ? 'upside' : 'downside') + '.'
          : 'A move ' + sign + ' out of the current range.';
  return {
    supporting,
    contradicting,
    scenario,
    objective,
    invalidation,
    boundary,
    condition: invalidation
      ? 'Sustained closes ' +
        opposite +
        ' ' +
        dollars(invalidation) +
        ' would invalidate this case.'
      : 'No confirmed invalidation level is available.',
    requiredBreak:
      boundary && objective && side * (objective - boundary) > 0
        ? 'A close ' + toward + ' ' + dollars(boundary) + ' is needed first.'
        : null,
    distance,
    distanceToBoundary: boundary ? Math.abs(price - boundary) : null,
    distanceToInvalidation: invalidation ? Math.abs(price - invalidation) : null,
    requiredVelocity: required,
    currentVelocity: finite(features.momentum_return5)
      ? (price * (1 - Math.exp(-features.momentum_return5))) / 5
      : null,
    seconds,
    volatilityBudget: row.scale,
    requiredVolatilityUnits: row.scale && finite(distance) ? distance / row.scale : null,
  };
};

export const buildCases = (row) => {
  const bullish = describeCase(row, 1);
  const bearish = describeCase(row, -1);
  const { scale, features, price, target, technical } = row;
  const difference = (a, b) => (scale && finite(a) && finite(b) ? (a - b) / scale : null);
  const conflict =
    technical.trend.direction && finite(technical.momentum.direction)
      ? technical.trend.direction * technical.momentum.direction < 0 ||
        technical.relationships.conflict === true
      : technical.relationships.conflict;
  return {
    bullish,
    bearish,
    features: {
      objectiveBalance: difference(bearish.distance, bullish.distance),
      invalidationBalance: difference(
        bullish.distanceToInvalidation,
        bearish.distanceToInvalidation,
      ),
      targetDistance: difference(price, target),
      velocityBudget:
        scale && finite(features.momentum_return5)
          ? (features.momentum_return5 * price) / scale
          : null,
      caseConflict: conflict == null ? null : Number(conflict),
    },
  };
};
