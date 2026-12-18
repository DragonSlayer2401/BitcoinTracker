import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { getIndicatorSnapshot } from '@/features/Forecasting/features/TechnicalForecast/utils/structureHistory.utils';
import { prepareStructureFrames } from '@/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils';
import { analyzeTechnicalIndicators } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalIndicators.utils';
import { getIndicatorFeatures } from '@/features/Forecasting/features/ProbabilisticForecast/utils/indicatorFeatures.utils';
import { directionRegimes } from '@/features/Forecasting/features/ProbabilisticForecast/utils/structureFeatures.utils';
import { analyzeMarketRegime } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';
import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import { ratio } from '@/features/Forecasting/features/ContextualForecast/utils/technical/movementQuality.utils';
import { contextFeatureSchemaVersion } from '../../ContextualLearning/utils/contextModels.config';

const definitions = {};
const define = (calculation, history, specs, timeframe = '1m', source = 'Coinbase BTC-USD') => {
  for (const [
    key,
    [category, definition, units = 'ratio', dependencies = [calculation]],
  ] of Object.entries(specs)) {
    definitions[key] = {
      calculation,
      history,
      timeframe,
      source,
      category,
      definition,
      units,
      dependencies,
    };
  }
};
define('rawFeatures', 'Completed candles', {
  rawReturn: ['Raw price movement', 'ln(close / open) on latest bar', 'log return'],
  rawDrift: ['Raw price movement', 'ln(close / open of first of last 15 bars)', 'log return'],
  rawVolatility: ['Volatility', 'RMS log candle return over 15–16 bars', 'log return'],
  rawVolumeChange: ['Volume', 'Last volume / mean of up to 15 previous volumes − 1'],
});
define('modelFamilies', 'Directional trend and contiguous bars', {
  legProgress: ['Impulse analysis', 'Trend sign × latest / average impulse magnitude'],
  trendAge: ['Trend lifecycle', 'Trend sign × ln(1 + duration in minutes)'],
  correctionDepth: [
    'Corrective movement',
    'Opposite trend sign × correction / preceding impulse magnitude',
  ],
  trendEfficiency: ['Trend lifecycle', 'Trend sign × absolute displacement / total travel'],
  structuralRisk: [
    'Structural deterioration',
    'Opposite trend sign × maximum deterioration in retracement, advances, impulses or failures',
  ],
  boundaryResponse: [
    'Boundary interaction',
    'Inward sign × change in rejection distance / range scale at nearest edge',
  ],
  breakAcceptance: [
    'Breakout quality',
    'Latest break direction × (−1 returned, 1 accepted, 0 pending)',
    'direction',
  ],
  opposingVelocity: [
    'Corrective movement',
    'Opposite trend sign × corrective speed / parent impulse speed',
  ],
});
define(
  'relateFrames',
  'At least five bars on each required frame',
  {
    higherPersistence: ['Multi-timeframe relationships', 'Higher direction × higher efficiency'],
    frameTransition: [
      'Multi-timeframe relationships',
      '(Short persistence − higher persistence) × middle vulnerability',
    ],
    shortImpulse: [
      'Impulse analysis',
      'Short persistence × absolute velocity × bar seconds / range scale',
    ],
    frameCompression: [
      'Multi-timeframe relationships',
      'Maximum short and higher recent-to-prior range ratio',
    ],
    context_opposingFrames: [
      'Multi-timeframe relationships',
      'Short and higher direction oppose',
      'flag',
    ],
    context_upperBreachDistance: [
      'Multi-timeframe relationships',
      '(Higher resistance − price) / higher range at an upward short-frame breach',
      'ATR',
    ],
  },
  '5s–1h',
);
define(
  'readPressureResponse',
  'Fresh matched flow and movement window',
  {
    spotResponse: ['Market pressure', 'Move / baseline RMS × absolute spot imbalance'],
    absorptionRisk: [
      'Market pressure',
      '−spot × max(0, 1 − positive aligned normalized displacement)',
    ],
    futuresDivergence: ['Futures pressure', 'Spot − futures imbalance'],
    context_buyAbsorption: [
      'Market pressure',
      'Aggressive buying without 0.5 RMS aligned progress',
      'flag',
    ],
    context_sellAbsorption: [
      'Market pressure',
      'Aggressive selling without 0.5 RMS aligned progress',
      'flag',
    ],
    context_pressureEfficiency: [
      'Market pressure',
      'Normalized movement per absolute unit of imbalance',
    ],
  },
  '15s / 60s',
  'Coinbase and Bybit',
);
define(
  'buildCases',
  'Published reference or observed prefix and positive scale S = price × minute volatility × √remaining minutes',
  {
    objectiveBalance: [
      'Scenario feasibility',
      '(Bearish − bullish objective distance) / S',
      'volatility units',
    ],
    targetDistance: ['Settlement reference', '(Price − known target) / S', 'volatility units'],
    openingOfficialDistance: [
      'Settlement reference',
      '(Price − observed index mean) / S',
      'volatility units',
    ],
    openingProxyDistance: [
      'Settlement reference',
      '(Price − observed Coinbase proxy mean) / S',
      'volatility units',
    ],
    openingOfficialCount: ['Data quality', 'Unique observed opening index samples', 'count'],
    openingProxyCount: ['Data quality', 'Unique observed proxy samples', 'count'],
    invalidationBalance: [
      'Scenario feasibility',
      '(Bullish − bearish invalidation distance) / S',
      'volatility units',
    ],
    velocityBudget: [
      'Scenario feasibility',
      '5m log return × price / S',
      'volatility units',
      ['momentum_return5'],
    ],
    caseConflict: [
      'Scenario feasibility',
      'Observed conflict between frames or between trend and momentum',
      'flag',
    ],
    context_remainingSeconds: ['Forecast horizon', 'Expiry − decision', 'seconds'],
  },
  'Decision to expiry',
  'Coinbase, CF BRTI and Kalshi',
);
const analogHistory = 'At least 40 effective comparable cases for this metric';
define(
  'evaluateCases',
  analogHistory,
  {
    analogUp: [
      'Historical analogs',
      'Weighted frequency of verified UP settlements',
      'probability',
    ],
    analogContinuation: ['Historical analogs', 'Weighted frequency of continuation', 'probability'],
    analogReversal: ['Historical analogs', 'Weighted frequency of reversal', 'probability'],
    context_consolidation: [
      'Consolidation hypothesis',
      'Weighted frequency of remaining inside both boundaries',
      'probability',
    ],
    context_contraction: [
      'Consolidation hypothesis',
      'Weighted frequency of volatility contraction',
      'probability',
    ],
    context_nearOpen: [
      'Consolidation hypothesis',
      'Weighted frequency of settling within S/4 of strike',
      'probability',
    ],
    context_breakProbability: [
      'Historical analogs',
      'Weighted frequency of a close beyond protection',
      'probability',
    ],
    context_patternProbability: [
      'Historical analogs',
      'Weighted UP frequency within same-pattern matches',
      'probability',
    ],
    context_breakoutProbability: [
      'Historical analogs',
      'Weighted frequency of successful breakouts with matching direction',
      'probability',
    ],
  },
  'Same checkpoint',
  'Prior Coinbase paths and Kalshi settlements',
);

for (const side of ['bullish', 'bearish']) {
  const category = side === 'bullish' ? 'Bullish hypothesis' : 'Bearish hypothesis';
  const key = 'context_' + side;
  define(
    'describeCase',
    'Observed directional levels, positive volatility budget',
    {
      [key + 'Objective']: [category, 'Distance to ' + side + ' objective / S', 'volatility units'],
      [key + 'Invalidation']: [
        category,
        'Distance to ' + side + ' invalidation / S',
        'volatility units',
      ],
      [key + 'Velocity']: [
        category,
        'Required movement per minute to ' + side + ' objective',
        'USD/min',
      ],
    },
    'Decision to expiry',
    'Coinbase, path and available Kalshi target',
  );
  define(
    'evaluateCases',
    analogHistory,
    {
      [key + 'Strength']: [
        category,
        'Weighted probability of reaching the ' + side + ' objective by expiry',
        'probability',
      ],
      [key + 'InvalidatedFirst']: [
        category,
        'Weighted frequency of ' + side + ' invalidation before objective',
        'probability',
      ],
    },
    'Same checkpoint',
    'Prior Coinbase paths',
  );
}
define('analyzeLifecycle', 'At least two continuous bars and the indicated legs', {
  context_trendDirection: ['Trend direction', 'Observed sequence bias', 'direction'],
  context_trendFormation: ['Trend lifecycle', 'Stage is formation', 'flag'],
  context_trendMature: [
    'Trend lifecycle',
    'At least two successful continuations, 15 bars or 75th duration percentile',
    'flag',
  ],
  context_trendAcceleration: [
    'Trend lifecycle',
    'Trend-aligned velocity change per second between impulses or windows',
    'USD/s²',
  ],
  context_trendDeceleration: [
    'Trend lifecycle',
    'max(0, −trend acceleration)',
    'USD/s²',
    ['context_trendAcceleration'],
  ],
  context_trendExhausted: ['Trend exhaustion', 'Lifecycle stage is exhausted', 'flag'],
  context_impulseRatio: ['Impulse analysis', 'Latest / previous impulse magnitude'],
  context_correctionChange: [
    'Corrective movement',
    'Latest − previous absolute correction speed',
    'USD/s',
  ],
  context_developingReversal: ['Reversal potential', 'Stage is developing reversal', 'flag'],
  context_failedContinuation: [
    'Structural deterioration',
    'Last confirmed impulse did not extend the prevailing extreme',
    'flag',
  ],
  context_protectedDistance: [
    'Structural deterioration',
    'Trend-aligned price distance from protection / range scale',
    'ATR',
  ],
  context_momentumDeterioration: ['Momentum', 'Slowing impulse or weakening participation', 'flag'],
  context_effortRatio: ['Momentum', 'Latest / previous absolute price change per unit of volume'],
});
define('analyzeBoundary', 'Frozen level and published bars after its availability', {
  context_supportRejection: [
    'Support and resistance',
    'Support reaction is strong rejection',
    'flag',
  ],
  context_resistanceRejection: [
    'Support and resistance',
    'Resistance reaction is strong rejection',
    'flag',
  ],
  context_supportAbsorption: ['Boundary interaction', 'Support state is absorption', 'flag'],
  context_resistanceAbsorption: ['Boundary interaction', 'Resistance state is absorption', 'flag'],
  context_breakoutQuality: [
    'Breakout quality',
    'Latest initial outward close displacement / range scale',
    'ATR',
  ],
  context_breakoutFailure: [
    'Breakout failure',
    'A return through the latest broken level was observed',
    'flag',
  ],
  context_breakoutVolume: ['Breakout quality', 'Break volume / mean of up to ten previous volumes'],
  context_breakoutCompression: [
    'Breakout quality',
    'Pre-break three-bar mean range / earlier mean range',
  ],
});
define('measureTransition', 'Two disjoint windows of two to five bars', {
  context_volatilityRatio: ['Regime transitions', 'Recent / prior mean true range'],
  context_efficiencyChange: ['Regime transitions', 'Recent − prior movement efficiency'],
  context_persistenceChange: ['Regime transitions', 'Recent − prior directional persistence'],
});
define('analyzeMarketRegime', 'At least two classified minutes from the original packet', {
  context_regimeTransition: [
    'Regime transitions',
    'Directional regime changed on the last completed minute',
    'flag',
  ],
});
define('analyzeTechnicalIndicators', 'Two confirmed like-kind pivots with warmed RSI', {
  context_rsiBullishDivergence: [
    'Momentum',
    'Fresh regular or hidden RSI divergence at swing lows',
    'flag',
  ],
  context_rsiBearishDivergence: [
    'Momentum',
    'Fresh regular or hidden RSI divergence at swing highs',
    'flag',
  ],
});
export const contextDefinitions = definitions;
export const researchFeatureVersion = 'context-research-v1';

const finite = Number.isFinite;
const stateIs = (state, value) =>
  state && state !== 'unavailable' ? Number(state === value) : null;

// The original receipt did not include the five-minute spread or signed
// divergence. Rebuild from its own packet only, keeping the same source vintage.
const readPacketInputs = (row, packet) => {
  const cutoff = row.decisionAt;
  const snapshot = packet?.observedPrices?.snapshot;
  const issue = packet?.sample?.issue;
  if (
    !snapshot ||
    !issue ||
    snapshot.provenance !== 'original-recording' ||
    packet.round?.startsAt !== row.startsAt ||
    [
      issue.decisionAt,
      snapshot.decisionAt,
      packet.decisionAt,
      packet.observedPrices.decisionAt,
    ].some((at) => at !== cutoff)
  )
    return {};
  const feeds = getOpeningFeedsAtCutoff(packet.marketData, cutoff);
  const view = getIndicatorSnapshot(
    snapshot,
    feeds,
    packet.historyMinutes ?? 360,
    packet.previousMinutes,
  );
  const { frames } = prepareStructureFrames(view, issue.series, null);
  const minute = frames.find((entry) => entry.frame.intervalSeconds === 60);
  const five = frames.find((entry) => entry.frame.intervalSeconds === 300);
  const last = minute?.bars.at(-1);
  if (
    !last ||
    last.endAt !== issue.anchor?.eventAt ||
    last.close !== issue.anchor.price ||
    last.availableAt > cutoff ||
    cutoff - last.endAt >= 90000
  )
    return {};
  const { divergenceComparisons } = analyzeTechnicalIndicators(minute);
  const divergence = (kind) => {
    const row = divergenceComparisons[kind];
    return row?.available && row.availableAt <= cutoff
      ? Number(row.barsSinceConfirmation <= 2 && row.type !== 'none')
      : null;
  };
  const regime = analyzeMarketRegime({ bars: minute.bars, cutoff, allowPreviousClose: true });
  const changed =
    regime.current?.barCount >= 32 && regime.current.regime === row.regime
      ? Number(
          regime.transitions.some(
            (change) => change.endAt === last.endAt && !change.to.endsWith(' volatility'),
          ),
        )
      : null;
  return {
    ...(five?.bars.length && five.frame.availableAt <= cutoff
      ? getIndicatorFeatures(five, cutoff).features
      : {}),
    context_regimeTransition: changed,
    context_rsiBullishDivergence: divergence('low'),
    context_rsiBearishDivergence: divergence('high'),
  };
};

const readDevelopment = ({ technical, hypotheses, analogs, scale, expiresAt, decisionAt }) => {
  const {
    trend = {},
    structure = {},
    support = {},
    resistance = {},
    relationships = {},
    pressure = {},
    momentum = {},
    transition = {},
    frames = {},
  } = technical;
  const active = [support.breakout, resistance.breakout]
    .filter((item) => finite(item?.at) && item.at <= decisionAt && item.knownAt <= decisionAt)
    .sort((a, b) => b.at - a.at)[0];
  const short = frames[relationships.shortSeconds];
  const measuredPressure = finite(pressure.displacement);
  const projected = {
    context_trendDirection: trend.direction,
    context_trendFormation: stateIs(trend.stage, 'formation'),
    context_trendMature: trend.mature,
    context_trendAcceleration: trend.acceleration,
    context_trendDeceleration: trend.deceleration,
    context_trendExhausted: stateIs(trend.stage, 'exhausted'),
    context_impulseRatio: trend.impulseRatio,
    context_correctionChange: structure.opposingVelocityChange,
    context_developingReversal: stateIs(trend.stage, 'developing_reversal'),
    context_failedContinuation: structure.failedContinuation,
    context_protectedDistance: structure.protectedDistance,
    context_momentumDeterioration: momentum.deterioration,
    context_effortRatio: momentum.effortRatio,
    context_supportRejection: stateIs(support.state, 'strong_rejection'),
    context_resistanceRejection: stateIs(resistance.state, 'strong_rejection'),
    context_supportAbsorption: stateIs(support.state, 'absorption'),
    context_resistanceAbsorption: stateIs(resistance.state, 'absorption'),
    context_breakoutQuality: ratio(active?.displacement, frames[60]?.scale),
    context_breakoutFailure: active
      ? finite(active.returnAt) && active.returnAt <= decisionAt
      : null,
    context_breakoutVolume: active?.relativeVolume,
    context_breakoutCompression: active?.preCompression,
    context_opposingFrames: relationships.conflict,
    context_upperBreachDistance:
      short?.breach === 1 && relationships.shortDirection === 1
        ? relationships.lowerBreakToHigherBoundary
        : null,
    context_buyAbsorption: measuredPressure
      ? stateIs(pressure.state, 'potential_buy_absorption')
      : null,
    context_sellAbsorption: measuredPressure
      ? stateIs(pressure.state, 'potential_sell_absorption')
      : null,
    context_pressureEfficiency: pressure.response,
    context_volatilityRatio: transition.volatilityRatio,
    context_efficiencyChange: transition.efficiencyChange,
    context_persistenceChange: transition.persistenceChange,
    context_remainingSeconds: (expiresAt - decisionAt) / 1000,
    context_consolidation: hypotheses?.consolidation?.probabilityRange,
    context_contraction: hypotheses?.consolidation?.probabilityContraction,
    context_nearOpen: hypotheses?.consolidation?.probabilityNearOpen,
    context_breakProbability: analogs?.probabilityBreak,
    context_patternProbability: analogs?.patternUp,
    context_breakoutProbability: analogs?.probabilityBreakoutSuccess,
  };
  for (const side of ['bullish', 'bearish']) {
    const proposal = hypotheses?.[side],
      key = 'context_' + side;
    projected[key + 'Objective'] = ratio(proposal?.distance, scale);
    projected[key + 'Invalidation'] = ratio(proposal?.distanceToInvalidation, scale);
    projected[key + 'Velocity'] = proposal?.requiredVelocity;
    projected[key + 'Strength'] = proposal?.probabilityReach;
    projected[key + 'InvalidatedFirst'] = proposal?.probabilityInvalidatedFirst;
  }
  return projected;
};

// Supplemental measurements are never written into original receipts. Inputs
// are pre-issuance fields only, even when this is called after the label join.
export const projectContext = (row, packet, keys) => {
  if (
    !row?.features ||
    row.featureSchemaVersion !== contextFeatureSchemaVersion ||
    row.valid === false ||
    !validContextTiming({ ...row, issuedAt: row.issuedAt ?? row.decisionAt }) ||
    row.anchor?.availableAt > row.decisionAt ||
    row.targetAvailableAt > row.decisionAt ||
    Object.values(row.clocks ?? {}).some(
      (clock) => clock?.availableAt > row.decisionAt || clock?.endAt > row.decisionAt,
    )
  )
    return {};
  const inputs = {
    ...row.features,
    ...(row.technical && readDevelopment(row)),
    ...readPacketInputs(row, packet),
  };
  // v1.1 created regime products before merging structure. Correct in this
  // separately versioned research projection while retaining original replay.
  for (const name of directionRegimes) {
    const flag = inputs['regime_' + name];
    if (finite(flag) && finite(inputs.pattern_direction))
      inputs['pattern_' + name + 'Interaction'] = flag * inputs.pattern_direction;
  }
  if (finite(inputs.trend_emaSpread) && finite(inputs.trend_emaSpread5m))
    inputs.conflict_timeframes = Number(inputs.trend_emaSpread * inputs.trend_emaSpread5m < 0);
  return Object.fromEntries(
    keys.map((key) => {
      const value = inputs[key];
      return [key, typeof value === 'boolean' ? Number(value) : finite(value) ? value : null];
    }),
  );
};
