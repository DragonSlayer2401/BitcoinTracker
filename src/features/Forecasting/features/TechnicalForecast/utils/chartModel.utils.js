// @ts-check
import {
  chartModelCellKey,
  chartModelCellLimit,
  chartModelPolicy,
  chartModelVersions,
  extractChartModelRow,
  hasChartModelFields,
  isChartModelProvenance,
  isChartModelSource,
  isChartModelTime,
  readChartModelCellKey,
} from './chartModelFeatures.utils.js';
export { chartModelCellKey, chartModelPolicy, chartModelVersions, extractChartModelRow };

const modelFields = [
  'schemaVersion',
  'featureVersion',
  'labelVersion',
  'modelId',
  'datasetId',
  'sourceId',
  'construction',
  'provenance',
  'lookbackMs',
  'trainedThrough',
  'calibratedThrough',
  'validatedThrough',
  'availableAt',
  'cells',
];
const cellFields = [
  'key',
  'count',
  'days',
  'calibrationCount',
  'calibrationDays',
  'validationCount',
  'validationDays',
  'meanReturn',
  'lowerReturn',
  'upperReturn',
  'probabilityCounts',
];
/** @typedef {{down:number,neutral:number,up:number,days:number}} ProbabilityCounts */
/** @typedef {import('./chartModelFeatures.utils.js').ChartModelFeatureRow} FeatureRow */
/** @typedef {{trainedThrough:number,calibratedThrough:number,validatedThrough:number,availableAt:number}} ChartModelVintage */
/** @typedef {{key:string,count:number,days:number,calibrationCount:number,calibrationDays:number,
 * validationCount:number,validationDays:number,meanReturn:number,lowerReturn:number,
 * upperReturn:number,probabilityCounts:ProbabilityCounts|null}} ChartModelCell */
/** @typedef {ChartModelVintage & Pick<FeatureRow,'sourceId'|'construction'|'provenance'|'lookbackMs'> & {
 * schemaVersion:'chart-model-v1',featureVersion:'chart-cohort-v1',labelVersion:'chart-terminal-return-v1',
 * modelId:string,datasetId:string,cells:ChartModelCell[]}} ChartModelArtifact */
/** @typedef {{trainingRows:number,trainingDays:number,calibrationRows:number,calibrationDays:number,
 * validationRows:number,validationDays:number}} ChartModelSupport */
/** @typedef {Omit<ProbabilityCounts,'days'>} DirectionalProbability */
/** @typedef {Pick<FeatureRow,'horizonSeconds'|'intervalSeconds'|'patternCategory'|'patternType'|'patternState'|'projectionStrength'> & {
 * target:'terminal-return-sign',chartOutlook:FeatureRow['outlook'], chartOutlookMatchProbability:number,
 * calibrationCounts:Omit<ProbabilityCounts,'days'>}} ChartPatternReliability */
/** @typedef {ChartModelVintage & {modelId:string,datasetId:string,outlook:FeatureRow['outlook'],
 * chartOutlook:FeatureRow['outlook'],expectedPrice:number,expectedDisplacement:number,range:{lower:number,upper:number},
 * directionalProbability:DirectionalProbability|null,calibrationStatus:'held-out-validated'|'probabilities-unavailable',
 * sampleSupport:ChartModelSupport,rangeEvidence:Omit<ChartModelSupport,'trainingRows'|'trainingDays'> & {
 * method:'calibration-residual-quantiles',lowerQuantile:0.1,upperQuantile:0.9},
 * reliability:ChartPatternReliability|null}} TrainedChartPrediction */
/** @typedef {'chart_model_not_supplied'|'chart_model_not_verified'|'chart_model_not_yet_available'|
 * 'chart_model_source_mismatch'|'chart_model_provenance_mismatch'|'chart_model_lookback_mismatch'|
 * 'chart_model_anchor_stale'|'chart_model_unsupported_chart'|'chart_model_unsupported_horizon'|
 * 'chart_model_unsupported_cell'|'chart_model_price_unrepresentable'} ChartModelUnavailableReason */
/** @type {WeakMap<object, {model:ChartModelArtifact,cells:Map<string,ChartModelCell>,horizons:Set<number>}>} */
const registeredModels = new WeakMap();
const isDigest = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const fraction = (value) => Number.isFinite(value) && value > -1;
const hasSupport = (count, days) =>
  Number.isSafeInteger(count) &&
  count >= chartModelPolicy.minimumRows &&
  Number.isSafeInteger(days) &&
  days >= chartModelPolicy.minimumDays &&
  days <= count;
const chartModelError = (code) => Object.assign(new TypeError(code), { code });

const hasProbabilitySupport = (counts, cell) => {
  if (counts === null) return true;
  if (!hasChartModelFields(counts, ['down', 'neutral', 'up', 'days'])) return false;
  const { down, neutral, up, days } = counts;
  return (
    [down, neutral, up].every(Number.isSafeInteger) &&
    down >= 2 &&
    neutral >= 1 &&
    up >= 2 &&
    down + neutral + up === cell.calibrationCount &&
    days === cell.calibrationDays &&
    cell.calibrationCount >= chartModelPolicy.minimumProbabilityRows &&
    cell.validationCount >= chartModelPolicy.minimumProbabilityRows
  );
};

const isCompatibleCell = (cell, sourceId) =>
  hasChartModelFields(cell, cellFields) &&
  readChartModelCellKey(cell.key, sourceId) !== null &&
  hasSupport(cell.count, cell.days) &&
  hasSupport(cell.calibrationCount, cell.calibrationDays) &&
  hasSupport(cell.validationCount, cell.validationDays) &&
  [cell.meanReturn, cell.lowerReturn, cell.upperReturn].every(fraction) &&
  cell.lowerReturn <= cell.upperReturn &&
  hasProbabilitySupport(cell.probabilityCounts, cell);

/** @param {unknown} model @returns {model is ChartModelArtifact} */
const isCompatibleModel = (model) => {
  if (
    !hasChartModelFields(model, modelFields) ||
    !Object.entries(chartModelVersions).every(([name, version]) => model[name] === version) ||
    !isDigest(model.modelId) ||
    !isDigest(model.datasetId) ||
    !isChartModelTime(model.lookbackMs) ||
    !isChartModelSource(model.sourceId, model.construction) ||
    !isChartModelProvenance(model.provenance) ||
    ![
      model.trainedThrough,
      model.calibratedThrough,
      model.validatedThrough,
      model.availableAt,
    ].every(isChartModelTime) ||
    model.trainedThrough >= model.calibratedThrough ||
    model.calibratedThrough >= model.validatedThrough ||
    model.validatedThrough > model.availableAt
  )
    return false;
  const { cells } = model;
  // Bound the array before traversing the finite catalog of chart conditions.
  if (
    !Array.isArray(cells) ||
    Object.getPrototypeOf(cells) !== Array.prototype ||
    !cells.length ||
    cells.length > chartModelCellLimit ||
    Reflect.ownKeys(cells).length !== cells.length + 1
  )
    return false;
  const keys = new Set();
  for (let index = 0; index < cells.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(cells, index);
    const cell = descriptor?.value;
    if (!descriptor?.enumerable || !isCompatibleCell(cell, model.sourceId) || keys.has(cell.key))
      return false;
    keys.add(cell.key);
  }
  return true;
};

const canonicalJson = (value) => {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
};

/** SHA-256 of the canonical JSON payload excluding its self-reference. */
export const computeChartModelId = async (model) => {
  const { modelId: _modelId, ...payload } = model;
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  if (!globalThis.crypto?.subtle) throw chartModelError('chart_model_digest_unavailable');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const freezeModel = (value) => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeModel);
    Object.freeze(value);
  }
  return value;
};

/** Snapshot the complete artifact before yielding to Web Crypto. Only its verified copy can score.
 * @param {unknown} raw @returns {Promise<Readonly<ChartModelArtifact>>} */
export const loadChartModelArtifact = async (raw) => {
  if (!isCompatibleModel(raw)) throw chartModelError('chart_model_schema_invalid');
  const model = JSON.parse(canonicalJson(raw));
  if (!isCompatibleModel(model)) throw chartModelError('chart_model_schema_invalid');
  if ((await computeChartModelId(model)) !== model.modelId)
    throw chartModelError('chart_model_digest_mismatch');
  freezeModel(model);
  registeredModels.set(model, {
    model,
    cells: new Map(model.cells.map((cell) => [cell.key, cell])),
    horizons: new Set(
      model.cells.map((cell) => readChartModelCellKey(cell.key, model.sourceId)[0]),
    ),
  });
  return model;
};

/** @param {ChartModelUnavailableReason} reason */
const unavailable = (reason) => ({ reason, prediction: null });

/** Score only the exact fitted chart condition at or after the artifact's publication.
 * @param {import('./chartForecast.utils.js').ChartForecastContext} issue
 * @param {import('./chartModelFeatures.utils.js').ChartModelHorizonInput} forecast
 * @param {unknown} suppliedModel
 * @returns {{reason:null,prediction:TrainedChartPrediction}|{reason:ChartModelUnavailableReason,prediction:null}} */
export const applyChartModel = (issue, forecast, suppliedModel) => {
  if (suppliedModel == null) return unavailable('chart_model_not_supplied');
  const registry = typeof suppliedModel === 'object' && registeredModels.get(suppliedModel);
  if (!registry) return unavailable('chart_model_not_verified');
  const { model } = registry;
  if (!isChartModelTime(issue?.decisionAt) || issue.decisionAt < model.availableAt)
    return unavailable('chart_model_not_yet_available');
  if (
    issue.series?.sourceId !== model.sourceId ||
    issue.series?.construction !== model.construction
  )
    return unavailable('chart_model_source_mismatch');
  if (issue.provenance !== model.provenance) return unavailable('chart_model_provenance_mismatch');
  if (issue.lookbackMs !== model.lookbackMs) return unavailable('chart_model_lookback_mismatch');
  if (issue.anchor && issue.decisionAt - issue.anchor.eventAt > chartModelPolicy.maximumAnchorAgeMs)
    return unavailable('chart_model_anchor_stale');
  const row = extractChartModelRow(issue, forecast);
  if (!row) return unavailable('chart_model_unsupported_chart');
  const cell = registry.cells.get(chartModelCellKey(row));
  if (!cell) {
    const hasHorizon = registry.horizons.has(row.horizonSeconds);
    return unavailable(
      hasHorizon ? 'chart_model_unsupported_cell' : 'chart_model_unsupported_horizon',
    );
  }
  const price = (relativeReturn) => row.anchorPrice * (1 + relativeReturn);
  const expectedPrice = price(cell.meanReturn);
  const range = { lower: price(cell.lowerReturn), upper: price(cell.upperReturn) };
  const expectedDisplacement = expectedPrice - row.anchorPrice;
  if (
    ![expectedPrice, range.lower, range.upper].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    Math.sign(expectedDisplacement) !== Math.sign(cell.meanReturn)
  )
    return unavailable('chart_model_price_unrepresentable');
  const counts = cell.probabilityCounts;
  const directionalProbability = counts && {
    down: counts.down / cell.calibrationCount,
    neutral: counts.neutral / cell.calibrationCount,
    up: counts.up / cell.calibrationCount,
  };
  const outcomes = { bullish: 'up', neutral: 'neutral', bearish: 'down' };
  const outlook = cell.meanReturn > 0 ? 'bullish' : cell.meanReturn < 0 ? 'bearish' : 'neutral';
  return {
    reason: null,
    prediction: {
      modelId: model.modelId,
      datasetId: model.datasetId,
      outlook,
      chartOutlook: row.outlook,
      expectedPrice,
      expectedDisplacement,
      range,
      directionalProbability,
      calibrationStatus: directionalProbability
        ? 'held-out-validated'
        : 'probabilities-unavailable',
      sampleSupport: {
        trainingRows: cell.count,
        trainingDays: cell.days,
        calibrationRows: cell.calibrationCount,
        calibrationDays: cell.calibrationDays,
        validationRows: cell.validationCount,
        validationDays: cell.validationDays,
      },
      rangeEvidence: {
        method: 'calibration-residual-quantiles',
        lowerQuantile: 0.1,
        upperQuantile: 0.9,
        calibrationRows: cell.calibrationCount,
        calibrationDays: cell.calibrationDays,
        validationRows: cell.validationCount,
        validationDays: cell.validationDays,
      },
      reliability: directionalProbability && {
        target: 'terminal-return-sign',
        horizonSeconds: row.horizonSeconds,
        intervalSeconds: row.intervalSeconds,
        chartOutlook: row.outlook,
        patternCategory: row.patternCategory,
        patternType: row.patternType,
        patternState: row.patternState,
        projectionStrength: row.projectionStrength,
        chartOutlookMatchProbability: directionalProbability[outcomes[row.outlook]],
        calibrationCounts: { down: counts.down, neutral: counts.neutral, up: counts.up },
      },
      trainedThrough: model.trainedThrough,
      calibratedThrough: model.calibratedThrough,
      validatedThrough: model.validatedThrough,
      availableAt: model.availableAt,
    },
  };
};
