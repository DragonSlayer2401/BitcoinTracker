// @ts-check
import {
  isCoinbaseMinuteSeries,
  matchesMarketIdentity,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
// This schema is shared by the offline fit and the browser predictor. Only the
// fields in the cell key condition the fitted distribution.
export const chartModelVersions = Object.freeze({
  schemaVersion: 'chart-model-v1',
  featureVersion: 'chart-cohort-v1',
  labelVersion: 'chart-terminal-return-v1',
});

export const chartModelPolicy = Object.freeze({
  minimumRows: 8,
  minimumDays: 2,
  minimumProbabilityRows: 12,
  maximumAnchorAgeMs: 5000,
});

/** @typedef {'bullish'|'bearish'|'neutral'} ChartModelOutlook */
/** @typedef {'none'|'candlestick'|'continuation'|'consolidation'|'reversal'} ChartPatternCategory */
/** @typedef {'none'|'emerging'|'developing'|'formed'|'confirmed'} ChartPatternState */
/** @typedef {'provisional'|'supported'|'contested'} ChartProjectionStrength */
/** @typedef {{sourceId:'coinbase-btc-usd', construction:'native-minutes',
 * provenance:'original-recording'|'synthetic-fixture', lookbackMs:number, decisionAt:number,
 * anchorPrice:number, anchorEventAt:number, anchorAvailableAt:number, horizonSeconds:number,
 * intervalSeconds:number, outlook:ChartModelOutlook, patternCategory:ChartPatternCategory,
 * patternType:string, patternState:ChartPatternState, projectionStrength:ChartProjectionStrength,
 * heuristicReturn:number}} ChartModelFeatureRow */
/** @typedef {{mode:string, status:string, calibrationStatus:string, directionalProbability:unknown,
 * series?:object, expectedPrice:number|null, intervalSeconds:number|null, horizonSeconds:number, outlook:string,
 * projectionStrength:string|null, primaryPattern:{category:string,type:string,state:string}|null}} ChartModelHorizonInput */

export const chartForecastVersion = 'chart-price-forecast-v2';
export const chartForecastHorizons = Object.freeze([15, 30, 60, 120, 180, 300, 360, 540, 720, 900]);
const intervals = [5, 15, 30, 60, 180, 300, 900];
const provenanceValues = ['synthetic-fixture', 'original-recording'];
const strengths = ['provisional', 'supported', 'contested'];
const outlooks = ['bullish', 'bearish', 'neutral'];
const stages = ['emerging', 'developing', 'formed', 'confirmed'];
const patterns = {
  none: ['none'],
  reversal: [
    'double-top',
    'double-bottom',
    'triple-top',
    'triple-bottom',
    'head-and-shoulders',
    'inverse-head-and-shoulders',
    'rising-wedge',
    'falling-wedge',
    'failed-continuation',
  ],
  consolidation: [
    'rectangle',
    'symmetrical-triangle',
    'narrowing-channel',
    'converging-trendlines',
    'range-compression',
    'volatility-squeeze',
  ],
  continuation: [
    'rectangle-continuation',
    'rising-channel',
    'falling-channel',
    'bull-flag',
    'bear-flag',
    'ascending-triangle',
    'descending-triangle',
    'bullish-pennant',
    'bearish-pennant',
  ],
  candlestick: [
    'doji',
    'hammer',
    'hanging-man',
    'inverted-hammer',
    'shooting-star',
    'bullish-rejection-candle',
    'bearish-rejection-candle',
    'bullish-engulfing',
    'bearish-engulfing',
    'inside-bar',
    'outside-bar',
    'morning-star',
    'evening-star',
  ],
};
export const chartPatternTypes = Object.freeze(Object.values(patterns).flat());
const sourceConstructions = { 'coinbase-btc-usd': 'native-minutes' };
export const chartModelCellLimit =
  chartForecastHorizons.length *
  intervals.length *
  outlooks.length *
  strengths.length *
  (1 +
    Object.entries(patterns)
      .filter(([family]) => family !== 'none')
      .reduce((count, [, types]) => count + types.length * stages.length, 0));
const rowFields = [
  'sourceId',
  'construction',
  'provenance',
  'lookbackMs',
  'decisionAt',
  'anchorPrice',
  'anchorEventAt',
  'anchorAvailableAt',
  'horizonSeconds',
  'intervalSeconds',
  'outlook',
  'patternCategory',
  'patternState',
  'projectionStrength',
  'heuristicReturn',
  'patternType',
];

/** Accept data properties from JSON records. Extra, inherited and accessor fields cannot act as inputs.
 * @param {unknown} record @param {string[]} fields @returns {record is Record<string, any>} */
export const hasChartModelFields = (record, fields) => {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return false;
  const prototype = Object.getPrototypeOf(record);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(record);
  return (
    keys.length === fields.length &&
    fields.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    })
  );
};

export const isChartModelTime = (time) => Number.isSafeInteger(time) && time > 0;
export const isChartModelSource = (source, construction) =>
  typeof source === 'string' &&
  Object.hasOwn(sourceConstructions, source) &&
  construction === sourceConstructions[source];
export const isChartModelProvenance = (value) => provenanceValues.includes(value);

const validCell = (cell, sourceId) => {
  const [horizon, interval, outlook, category, type, stage, strength] = cell;
  return (
    chartForecastHorizons.includes(horizon) &&
    intervals.includes(interval) &&
    interval <= horizon &&
    (sourceId !== 'coinbase-btc-usd' || interval >= 60) &&
    outlooks.includes(outlook) &&
    typeof category === 'string' &&
    Object.hasOwn(patterns, category) &&
    patterns[category].includes(type) &&
    (category === 'none' ? stage === 'none' : stages.includes(stage)) &&
    strengths.includes(strength)
  );
};

export const readChartModelCellKey = (key, sourceId) => {
  if (typeof key !== 'string' || key.length > 128) return null;
  try {
    const cell = JSON.parse(key);
    return Array.isArray(cell) &&
      cell.length === 7 &&
      validCell(cell, sourceId) &&
      JSON.stringify(cell) === key
      ? cell
      : null;
  } catch {
    return null;
  }
};

/** @param {unknown} row @returns {string|null} */
export const chartModelCellKey = (row) => {
  if (
    !hasChartModelFields(row, rowFields) ||
    !isChartModelSource(row.sourceId, row.construction) ||
    !isChartModelProvenance(row.provenance) ||
    !isChartModelTime(row.lookbackMs) ||
    ![row.decisionAt, row.anchorEventAt, row.anchorAvailableAt].every(isChartModelTime) ||
    row.anchorEventAt % 60000 ||
    row.anchorEventAt > row.anchorAvailableAt ||
    row.anchorAvailableAt > row.decisionAt ||
    row.decisionAt - row.anchorEventAt > chartModelPolicy.maximumAnchorAgeMs ||
    !Number.isFinite(row.anchorPrice) ||
    row.anchorPrice <= 0 ||
    !Number.isFinite(row.heuristicReturn) ||
    row.heuristicReturn <= -1
  )
    return null;
  const {
    horizonSeconds,
    intervalSeconds,
    outlook,
    patternCategory,
    patternState,
    projectionStrength,
  } = row;
  const heuristicSign = { bullish: 1, bearish: -1, neutral: 0 }[outlook];
  const impliedPrice = row.anchorPrice * (1 + row.heuristicReturn);
  if (
    Math.sign(row.heuristicReturn) !== heuristicSign ||
    !Number.isFinite(impliedPrice) ||
    impliedPrice <= 0 ||
    Math.sign(impliedPrice - row.anchorPrice) !== heuristicSign
  )
    return null;
  const key = [
    horizonSeconds,
    intervalSeconds,
    outlook,
    patternCategory,
    row.patternType,
    patternState,
    projectionStrength,
  ];
  if (!validCell(key, row.sourceId)) return null;
  return JSON.stringify(key);
};

/** Project a heuristic chart issue before opening any outcome observations.
 * @param {import('./chartForecast.utils.js').ChartForecastContext} issue
 * @param {ChartModelHorizonInput} forecast @returns {Readonly<ChartModelFeatureRow>|null} */
export const extractChartModelRow = (issue, forecast) => {
  if (
    issue?.schemaVersion !== chartForecastVersion ||
    forecast?.mode !== 'heuristic' ||
    forecast.status !== 'issued' ||
    forecast.calibrationStatus !== 'unvalidated' ||
    forecast.directionalProbability !== null ||
    !Number.isFinite(forecast.expectedPrice) ||
    forecast.expectedPrice <= 0 ||
    !issue.anchor ||
    !issue.series
  )
    return null;
  const { sourceId, construction } = issue.series;
  if (
    !isCoinbaseMinuteSeries(issue.series) ||
    !matchesMarketIdentity(issue.anchor, sourceId) ||
    !matchesMarketIdentity(forecast, sourceId) ||
    (forecast.series && !isCoinbaseMinuteSeries(forecast.series))
  )
    return null;
  const { intervalSeconds, horizonSeconds, outlook, primaryPattern, projectionStrength } = forecast;
  const frame = issue.timeframes?.find((entry) => entry.intervalSeconds === intervalSeconds);
  if (
    !matchesMarketIdentity(frame, sourceId) ||
    !Number.isSafeInteger(frame.consecutiveBars) ||
    frame.consecutiveBars < 7 ||
    !isChartModelTime(frame.endAt) ||
    !isChartModelTime(frame.availableAt) ||
    frame.endAt > frame.availableAt ||
    frame.availableAt > issue.decisionAt ||
    issue.decisionAt - frame.endAt >= intervalSeconds * 1000 + chartModelPolicy.maximumAnchorAgeMs
  )
    return null;
  const {
    price: anchorPrice,
    eventAt: anchorEventAt,
    availableAt: anchorAvailableAt,
  } = issue.anchor;
  const row = {
    sourceId,
    construction,
    provenance: issue.provenance,
    lookbackMs: issue.lookbackMs,
    decisionAt: issue.decisionAt,
    anchorPrice,
    anchorEventAt,
    anchorAvailableAt,
    horizonSeconds,
    intervalSeconds,
    outlook,
    patternCategory: primaryPattern?.category ?? 'none',
    patternState: primaryPattern?.state ?? 'none',
    projectionStrength,
    heuristicReturn: forecast.expectedPrice / anchorPrice - 1,
    patternType: primaryPattern?.type ?? 'none',
  };
  return chartModelCellKey(row) ? Object.freeze(/** @type {ChartModelFeatureRow} */ (row)) : null;
};
