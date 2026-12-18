import { chartPatternTypes } from '@/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils';
import { SUPERTREND_WARMUP_BARS } from '@/features/Forecasting/features/MarketRegime/utils/regimeIndicators.config';
import { indicatorDefinitions } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalIndicators.utils';
import { indicatorFamilies } from '@/features/Forecasting/features/ProbabilisticForecast/utils/indicatorFeatures.utils';
import {
  patternCategories,
  directionRegimes,
  volatilityRegimes,
  regimeInteractionInputs,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/structureFeatures.utils';

const indicatorFormulas = {
  ema9: 'ln(close / EMA9)',
  ema21: 'ln(close / EMA21)',
  emaSpread: '(EMA9 − EMA21) / close',
  adx: 'Wilder mean of 100 × |+DI − −DI| / (+DI + −DI)',
  diSpread: '+DI − −DI',
  rsi: '100 − 100 / (1 + Wilder mean gain / mean loss), 14 periods',
  macd: '(EMA12 − EMA26) / close',
  signal: 'EMA9 of unscaled MACD / close',
  histogram: '(MACD − signal) / close, before price scaling',
  awesomeOscillator: '(5-bar − 34-bar mean midpoint) / close',
  kst: 'Sum of smoothed 10, 15, 20 and 30-bar percentage changes weighted 1 to 4',
  kstSignal: '9-bar mean KST',
  kstSpread: 'KST − signal',
  atr: '14-bar Wilder average true range / close',
  bollingerBandwidth: '4 × 20-close population deviation / mean',
  realizedVolatility5: 'Population deviation of 5 log returns',
  realizedVolatility30: 'Population deviation of 30 log returns',
  relativeVolume5To30: '5-bar mean volume / 30-bar mean',
  relativeVolume5To120: '5-bar mean volume / available 61–120 bar mean',
  obv: 'Cumulative volume × sign of each close change, starting at zero',
};

const spot = 'Coinbase BTC-USD';
const definitions = {};
const register = (defaults, specs) => {
  for (const [key, [definition, units, history, category, dependencies]] of Object.entries(specs)) {
    definitions[key] = {
      source: spot,
      timeframe: '1m',
      ...defaults,
      definition,
      units: units ?? defaults.units ?? 'ratio',
      history: history ?? defaults.history,
      category: category ?? defaults.category,
      dependencies: dependencies ?? defaults.dependencies ?? [defaults.calculation],
    };
  }
};

for (const [family, names] of Object.entries(indicatorFamilies)) {
  for (const name of names) {
    const [unit, minimum] = indicatorDefinitions[name];
    const units = unit === 'quote_per_BTC' ? 'ratio' : unit.replaceAll('_', ' ');
    for (const suffix of ['', '5m']) {
      const key = family + '_' + name + suffix;
      const defaults = {
        timeframe: suffix || '1m',
        calculation: 'getIndicatorFeatures',
        category: family === 'trend' ? 'Trend direction' : family,
      };
      const input = [indicatorFormulas[name], units, minimum + ' consecutive bars'];
      register(defaults, { [key]: input });
      register(
        { ...defaults, control: true },
        { ['short_' + key]: [input[0] + ' with only the last hour of history', ...input.slice(1)] },
      );
    }
  }
}
for (const suffix of ['', '5m']) {
  register(
    { calculation: 'getIndicatorFeatures', timeframe: suffix || '1m' },
    {
      ['momentum_divergence' + suffix]: [
        'Any RSI divergence confirmed in the latest three bars',
        'flag',
        'Two confirmed pivots with RSI',
        'Momentum',
      ],
      ['volume_vwap' + suffix]: [
        'ln(close / volume-weighted mean of (high + low + close) / 3)',
        'log ratio',
        '5 bars with positive total volume',
        'Volume',
      ],
    },
  );
}

register(
  { calculation: 'reconstructChart', timeframe: 'Cutoff', archive: true, archiveControl: true },
  {
    chart_anchorAgeSeconds: [
      'Decision time − archived anchor event time',
      'seconds',
      'Verified archive anchor clock',
      'Data quality',
    ],
  },
);
register(
  { calculation: 'assessChartConfirmation', timeframe: '5m', archive: true, archiveControl: true },
  {
    chart_recentMoveInTrueRanges: [
      'Three-bar close change / ATR, falling back to three-bar mean true range',
      'true ranges',
      '7 bars for the structure regime',
      'Raw price movement',
    ],
  },
);

register(
  {
    calculation: 'reconstructChart',
    timeframe: '5m',
    history: 'Original 900s chart with four finite confirmations',
    archive: true,
  },
  {
    chart_ema9Change: ['(EMA9 − prior EMA9) / anchor price', 'ratio', '10 bars', 'Trend direction'],
    chart_ema9Acceleration: [
      'Second difference of EMA9 / anchor price',
      'ratio',
      '11 bars',
      'Momentum',
    ],
    chart_obvChange: ['OBV − prior OBV', 'BTC', '2 bars', 'Volume'],
    chart_vwapDistance: [
      'ln(anchor price / five-bar HLC3 VWAP)',
      'log ratio',
      '5 bars with volume',
      'Volume',
    ],
  },
);

const returns = Object.fromEntries(
  [1, 5, 15, 30, 60].map((n) => [
    'momentum_return' + n,
    ['ln(close / close ' + n + ' bars ago)', 'log return', n + 1 + ' closes'],
  ]),
);
register(
  { calculation: 'getReturnFeatures', category: 'Raw price movement', history: '2 closes' },
  {
    ...returns,
    momentum_acceleration: [
      'Latest 5m return − previous 5m return',
      'log return',
      '11 closes',
      'Momentum',
    ],
    trend_directionalPersistence: [
      'Mean sign of up to 30 consecutive log returns',
      'ratio',
      '2 closes',
      'Trend direction',
    ],
    structure_body: [
      '(close − open) / (high − low)',
      'ratio',
      'One non-flat bar',
      'Candle geometry',
    ],
    structure_upperWick: [
      '(high − max(open, close)) / range',
      'ratio',
      'One non-flat bar',
      'Candle geometry',
    ],
    structure_lowerWick: [
      '(min(open, close) − low) / range',
      'ratio',
      'One non-flat bar',
      'Candle geometry',
    ],
    volatility_ewma: [
      'Weighted log return deviation, 15m half-life, up to 30 changes',
      'log return',
      '3 closes',
      'Volatility',
    ],
  },
);
register(
  {
    calculation: 'extractForecastFeatures',
    timeframe: 'Cutoff',
    history: 'Price receipt and cutoff',
    category: 'Data quality',
    units: 'seconds',
  },
  {
    momentum_sinceClose: [
      'ln(trade price / last published close)',
      'log return',
      'Recent execution after close',
      'Raw price movement',
    ],
    timing_observationAge: ['Decision − anchor event time'],
    timing_publicationDelay: ['Last candle publication − close'],
    timing_forecastLead: ['Scheduled open − decision', 'seconds', null, 'Forecast horizon'],
    timing_observationHorizon: ['Expiry − anchor event time', 'seconds', null, 'Forecast horizon'],
    timing_candleCount: ['Number of consecutive usable closes', 'count'],
    timing_proxySamples: ['Eligible proxy trade slots since candle end', 'count'],
  },
);
register(
  {
    calculation: 'forecastPacket',
    source: 'CF BRTI',
    timeframe: 'Opening minute',
    history: 'Receipt prefix through cutoff',
    category: 'Settlement reference',
  },
  {
    timing_referenceSamples: ['Unique reference seconds observed', 'count'],
    timing_referenceDistance: ['ln(mean observed reference / anchor)', 'log ratio'],
  },
);

register(
  {
    calculation: 'getPressureFeatures',
    category: 'Market pressure',
    timeframe: '15s',
    history: 'Fresh completed flow window',
  },
  {
    pressure_spot: ['(aggressive buy BTC − sell BTC) / total'],
    pressure_age: ['Cutoff − end of last flow window', 'seconds'],
    pressure_persistence: [
      'Mean sign of observed trade imbalances',
      'ratio',
      'At least two valid windows',
    ],
    pressure_acceleration: [
      'Second difference of trade imbalance',
      'ratio',
      '3 consecutive windows',
    ],
    pressure_exhaustion: [
      'Prior absolute imbalance − current absolute imbalance',
      'ratio',
      '2 consecutive windows',
    ],
    pressure_priceOpposition: ['Imbalance × price move < 0, both nonzero', 'flag'],
    pressure_absorption: ['Absolute imbalance / (1 + absolute price move / RMS)'],
    pressure_book: ['(bid BTC − ask BTC) / total inside 10 bp', 'ratio', 'Fresh depth snapshot'],
    pressure_liquidityChange: [
      'Current total depth / previous depth − 1',
      'ratio',
      'Two depth snapshots',
    ],
    pressure_bidChange: [
      'Current bid depth / previous bid depth − 1',
      'ratio',
      'Two depth snapshots',
    ],
    pressure_askChange: [
      'Current ask depth / previous ask depth − 1',
      'ratio',
      'Two depth snapshots',
    ],
  },
);
register(
  {
    calculation: 'getPressureFeatures',
    category: 'Futures pressure',
    timeframe: '60s',
    history: 'Fresh complete derivatives window',
    source: 'Bybit BTCUSDT',
  },
  {
    pressure_futures: ['(buy BTC − sell BTC) / total'],
    pressure_liquidations: [
      '(short − long liquidations) / total',
      'ratio',
      'Nonempty liquidation window',
      'Liquidations',
    ],
    pressure_liquidationAlignment: [
      'Liquidation imbalance × log return',
      'log return',
      'Trade and liquidation windows',
      'Liquidations',
    ],
  },
);
register(
  {
    calculation: 'getPressureFeatures',
    category: 'Futures pressure',
    timeframe: '15s / 60s',
    history: 'Both fresh windows',
    source: 'Coinbase and Bybit',
  },
  {
    pressure_spotFuturesGap: [
      '|spot − futures imbalance| / 2',
      'ratio',
      null,
      null,
      ['pressure_spot', 'pressure_futures'],
    ],
  },
);

const structure = {
  calculation: 'getStructureFeatures',
  category: 'Market structure',
  history: 'Frozen structure and chart at cutoff',
};
register(structure, {
  structure_high: ['Sign of change between confirmed swing highs', 'direction'],
  structure_low: ['Sign of change between confirmed swing lows', 'direction'],
  structure_break: ['Direction of latest confirmed swing break', 'direction'],
  structure_breakAge: ['Cutoff − most recent break close', 'seconds'],
  structure_support: ['ln(support / anchor)', 'log ratio', null, 'Support and resistance'],
  structure_resistance: ['ln(resistance / anchor)', 'log ratio', null, 'Support and resistance'],
  structure_direction: ['Primary structure bias', 'direction'],
  structure_higherTimeframe: [
    'Parent structure bias',
    'direction',
    null,
    'Multi-timeframe relationships',
  ],
  structure_retest: ['Any boundary retest', 'flag', null, 'Boundary interaction'],
  structure_retestStrength: [
    'First retested boundary strength',
    'score',
    null,
    'Boundary interaction',
  ],
  structure_rejection: ['Any boundary rejection', 'flag', null, 'Boundary interaction'],
  structure_breakoutStrength: ['ln(break close / level)', 'log ratio', null, 'Breakout quality'],
});
register(
  { ...structure, category: 'Chart patterns', timeframe: 'Primary formation' },
  {
    pattern_present: ['A primary chart or path formation exists', 'flag'],
    ...Object.fromEntries(
      chartPatternTypes.map((type) => [
        'pattern_type_' + type,
        ['Formation type is ' + type, 'flag'],
      ]),
    ),
    ...Object.fromEntries(
      patternCategories.map((category) => [
        'pattern_category_' + category,
        ['Formation category is ' + category, 'flag'],
      ]),
    ),
    pattern_direction: ['Formation bias', 'direction'],
    pattern_maturity: [
      'Emerging, developing, formed or confirmed in order from 0 to 3',
      'ordinal',
      null,
      'Pattern maturity',
    ],
    pattern_geometry: ['Formation geometry quality', 'score'],
    pattern_confirmed: ['State is confirmed', 'flag', null, 'Pattern maturity'],
    pattern_age: ['Cutoff − first detection', 'seconds', null, 'Pattern maturity'],
    pattern_duration: ['Geometry end − first anchor', 'seconds', null, 'Pattern maturity'],
    pattern_objective: ['ln(pattern objective / anchor)', 'log ratio'],
    pattern_invalidation: ['ln(invalidation / anchor)', 'log ratio'],
    pattern_support: ['Eligible labels aligned with pattern direction', 'count'],
    pattern_opposition: ['Eligible labels opposing pattern direction', 'count'],
    pattern_alignment: [
      'Pattern sign × parent sign',
      'direction',
      null,
      'Multi-timeframe relationships',
    ],
  },
);
register(
  {
    ...structure,
    category: 'Scenario feasibility',
    timeframe: '15m projection',
    units: 'log ratio',
  },
  {
    path_primary: ['ln(primary path endpoint / anchor)'],
    path_chart: ['ln(chart forecast / anchor)'],
    path_objective: ['ln(primary objective / anchor)'],
    path_invalidation: ['ln(invalidation level / anchor)'],
  },
);
register(
  { ...structure, category: 'Reversal potential', units: 'flag' },
  {
    conflict_structureMomentum: ['Structure bias × MACD histogram < 0'],
    conflict_timeframes: [
      '1m × 5m EMA spreads < 0',
      'flag',
      null,
      'Multi-timeframe relationships',
      ['trend_emaSpread', 'trend_emaSpread5m'],
    ],
    conflict_higherTimeframe: [
      'Structure × parent bias < 0',
      'flag',
      null,
      'Multi-timeframe relationships',
    ],
    conflict_projections: ['Log endpoint and chart distances disagree in sign'],
    conflict_projectionDisagreement: [
      'Absolute path − chart gap / expected movement scale',
      'volatility units',
    ],
    conflict_weakVolume: ['max(0, 1 − relative 5-to-30 volume)', 'ratio', null, 'Volume'],
    conflict_breakoutVolume: [
      'Relative volume below one at the latest break',
      'flag',
      null,
      'Breakout quality',
    ],
    conflict_approachingSupport: ['Negative 5m return above or at support'],
    conflict_approachingResistance: ['Positive 5m return below or at resistance'],
  },
);

const regime = {
  calculation: 'getRegimeFeatures',
  category: 'Market regime',
  history: 'At least 31 consecutive minute bars for regime state',
};
for (const name of [...directionRegimes, ...volatilityRegimes]) {
  const key = 'regime_' + name;
  register(regime, { [key]: ['Regime or volatility class is ' + name, 'flag'] });
  if (directionRegimes.includes(name))
    for (const input of regimeInteractionInputs) {
      register(regime, {
        [input.split('_')[0] + '_' + name + 'Interaction']: [
          key + ' × ' + input,
          definitions[input].units,
          null,
          null,
          [key, input],
        ],
      });
    }
}
register(regime, {
  regime_crisis: ['Crisis state active', 'flag'],
  regime_confidence: ['Classifier confidence after hysteresis'],
  regime_sudden: ['Sudden expansion', 'flag'],
  regime_breakout: ['Regime breakout detected', 'flag'],
  conflict_trendExhaustion: [
    'Trend strength and efficiency fading',
    'flag',
    null,
    'Trend exhaustion',
  ],
  volatility_atrExpansion: [
    'Normalized ATR / normalized ATR five minutes earlier',
    'ratio',
    null,
    'Volatility',
  ],
  volatility_atrPercentile: [
    'Normalized ATR rank in prior window',
    'fraction',
    '15 initial closes and 180 historical values',
    'Volatility',
  ],
  volatility_bandwidthPercentile: [
    'Bollinger width rank in prior window',
    'fraction',
    '20 initial closes and 180 historical values',
    'Volatility',
  ],
  trend_supertrend: [
    'Supertrend direction',
    'direction',
    SUPERTREND_WARMUP_BARS + ' consecutive minutes',
    'Trend direction',
  ],
  trend_supertrendDuration: [
    'Consecutive bars on same side',
    'bars',
    SUPERTREND_WARMUP_BARS + ' consecutive minutes',
    'Trend lifecycle',
  ],
  efficiency_erFast: ['Absolute net change / total travel over 8 bars'],
  efficiency_erSlow: ['Absolute net change / total travel over 30 bars'],
  efficiency_chop: ['100 × ln(total true range / price range) / ln(period)', 'points'],
  efficiency_reversalFrequency: ['Frequency of sign reversals'],
  efficiency_autocorrelation: ['Correlation of adjacent log returns'],
});
export const openingDefinitions = definitions;

// These independent consumers never contribute columns to the fitting lists.
// In particular the UI can have a different candle history and interval.
const panels = {
  ema9: '9-bar exponential average',
  ema21: '21-bar exponential average',
  macd: 'EMA12 − EMA26',
  signal: '9-bar exponential average of MACD',
  histogram: 'MACD − signal',
  rsi: indicatorFormulas.rsi,
};
const references = {
  v2Direction: ['Opening rule direction', 'V2 directional control'],
  marketProbability: ['(Best offer + best bid) / 2', 'Market midpoint control'],
  chartDirection: ['Chart price outlook', 'Chart direction'],
  hypothesis: ['Chart thesis label', 'Technical hypothesis'],
  primaryPath: ['Chosen path kind', 'Primary path'],
};
export const referenceRows = (receipt, isContext, decisionAt) => {
  const visual = Object.entries(panels).map(([key, definition]) => ({
    key: 'display_' + key,
    name: 'Chart panel ' + key.toUpperCase(),
    definition,
    category: 'Chart display',
    timeframe: '1m / 3m / 5m / 15m',
    source: spot,
    calculation: 'getChartIndicators',
    history: indicatorDefinitions[key][1] + ' consecutive completed bars',
    models: [],
    featureSchemaVersion: 'Display only',
    dependencies: ['Chart candles'],
    redundancy: [],
    status: 'visualization_only',
    reason: 'Independent chart history and interval. Panel values are never read by the predictor.',
    units: key === 'rsi' ? 'index points' : 'USD',
    dataType: 'Number',
    value: null,
  }));
  if (isContext) return visual;
  return [
    ...visual,
    ...Object.entries(references).map(([key, [definition, name]]) => {
      const control = key === 'v2Direction' || key === 'marketProbability';
      const value =
        receipt?.decisionAt === decisionAt
          ? control
            ? receipt?.[key]
            : receipt?.evidence?.[key]
          : null;
      return {
        key: 'reference_' + key,
        name,
        definition,
        category: control ? 'Research control' : 'Technical explanation',
        timeframe: 'Opening cutoff',
        source: key === 'marketProbability' ? 'Kalshi' : spot,
        calculation: control ? 'forecastPacket' : 'getStructureFeatures',
        history: 'Recorded opening evidence',
        models: [],
        featureSchemaVersion: 'Opening evidence',
        dependencies: ['Opening receipt'],
        redundancy: [],
        status: control ? 'research_only' : 'technical_only',
        reason: control
          ? 'Comparison benchmark outside the training vector.'
          : 'Evidence label retained outside the statistical vector.',
        dataType: key === 'marketProbability' ? 'Number' : 'Label',
        units: key === 'marketProbability' ? 'probability' : 'category',
        value: typeof value === 'string' || Number.isFinite(value) ? value : null,
      };
    }),
  ];
};
