// @ts-check
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { prepareStructureFrames } from './marketStructure.utils.js';
import { createTechnicalStructureTracker, sameStructureInput } from './technicalStructure.utils.js';
import { createPatternSession, freezeEvidence } from './chartPatterns.utils.js';
import { analyzeTechnicalIndicators } from './technicalIndicators.utils.js';
import { getIndicatorSnapshot } from './structureHistory.utils.js';
import { createChartPriceInput } from './chartPriceInput.utils.js';
import { analyzeChartHypothesis } from './chartHypothesis.utils.js';
import { projectChartMovement } from './chartProjection.utils.js';
import { applyChartModel } from './chartModel.utils.js';
import { chartForecastVersion, chartForecastHorizons } from './chartModelFeatures.utils.js';

export { chartForecastHorizons };

/** @typedef {import('./chartPriceInput.utils.js').ChartPriceRequest | import('./chartPriceInput.utils.js').RecordedChartSnapshot} ChartForecastInput */
/** @typedef {ReturnType<typeof analyzeChartHypothesis>} ChartAnalysis */
/** @typedef {NonNullable<ReturnType<typeof projectChartMovement>>} ChartProjection */
/** @typedef {{
 * horizonSeconds: number, intervalSeconds: number|null,
 * mode: 'heuristic', calibrationStatus: 'unvalidated', recentMovement?:boolean,
 * status: 'issued'|'uncertain'|'insufficient_evidence',
 * outlook: 'bullish'|'bearish'|'neutral'|'uncertain',
 * expectedPrice: number|null, expectedDisplacement: number|null, directionalProbability: null,
 * range: ChartProjection['range']|null, uncertainty: ChartProjection['uncertainty']|null,
 * scenarios: ChartProjection['scenarios'], marketRegime: string|null, hypothesis: string|null,
 * primaryPattern: ChartAnalysis['primaryPattern']|null, confirmations: ChartAnalysis['confirmations']|null,
 * confirmationStatus: 'contradicted'|'mixed'|'supported'|'unconfirmed'|null,
 * projectionStrength: 'contested'|'supported'|'provisional'|null,
 * support: number[], resistance: number[], objectives: number[], invalidations: number[],
 * supportingEvidence: string[], contradictoryEvidence: string[], limitations: string[]
 * }} HeuristicForecast */
/** @typedef {ReturnType<typeof selectChartModel>} ChartHorizonForecast */

/** @param {number} horizonSeconds @param {string|null} reason @returns {HeuristicForecast} */
const emptyForecast = (horizonSeconds, reason) => ({
  horizonSeconds,
  mode: 'heuristic',
  calibrationStatus: 'unvalidated',
  status: 'insufficient_evidence',
  outlook: 'uncertain',
  intervalSeconds: null,
  expectedDisplacement: null,
  expectedPrice: null,
  range: null,
  directionalProbability: null,
  uncertainty: null,
  hypothesis: null,
  confirmationStatus: null,
  projectionStrength: null,
  confirmations: null,
  marketRegime: null,
  primaryPattern: null,
  support: [],
  resistance: [],
  objectives: [],
  invalidations: [],
  supportingEvidence: [],
  contradictoryEvidence: [],
  scenarios: [],
  limitations: reason ? [reason] : [],
});

const summarizeFormation = (pattern) => ({
  id: pattern.id,
  type: pattern.type,
  state: pattern.state,
  bias: pattern.breakDirection ?? pattern.bias,
  geometryQuality: pattern.geometryQuality,
  firstDetectedAt: pattern.firstDetectedAt,
  updatedAt: pattern.updatedAt,
  expiresAt: pattern.expiresAt,
  objectives: pattern.objectives,
});

// The chart issue keeps compact summaries. The companion retains the exact
// detector evidence from this observation and dates first sight separately from
// the underlying candle/pivot receipts, including a cold start with old prices.
const collectAnnotationEvidence = (issue, charts, prior) =>
  freezeEvidence({
    decisionAt: issue.decisionAt,
    series: issue.series,
    provenance: issue.provenance,
    timeframes: charts.map(
      ({ frame, bars, indicators, formations, signalUses: detectedSignals }) => {
        const signalUses = detectedSignals.map((use) => ({
          ...use,
          mode: issue.forecasts.find((forecast) => forecast.horizonSeconds === use.horizonSeconds)
            ?.mode,
        }));
        const previous = prior?.timeframes.find(
          (entry) => entry.intervalSeconds === frame.intervalSeconds,
        );
        const sameBar = previous && previous.indicators.barEndAt === indicators.barEndAt;
        const signalEvidence = (uses, key) =>
          JSON.stringify(
            (uses ?? []).flatMap(({ horizonSeconds, mode, signals }) =>
              signals
                .filter((signal) => signal.key === key)
                .map((signal) => [horizonSeconds, mode, signal.relevance, signal.description]),
            ),
          );
        const changedUses = (key) =>
          signalEvidence(previous?.signalUses, key) !== signalEvidence(signalUses, key);
        const divergences = indicators.divergences.map((event) => {
          const earlier = previous?.indicators.divergences.find(
            (row) => row.pivotId === event.pivotId && row.previousPivotId === event.previousPivotId,
          );
          const same =
            earlier &&
            ['price', 'previousPrice', 'rsi', 'previousRsi', 'type', 'availableAt'].every(
              (field) => earlier[field] === event[field],
            ) &&
            !changedUses(event.pivotId);
          return {
            ...event,
            detectedAt: earlier?.detectedAt ?? issue.decisionAt,
            issuedAt: same ? earlier.issuedAt : issue.decisionAt,
          };
        });
        const latestClose = bars.at(-1)?.close ?? null;
        const sameOutput =
          sameBar &&
          previous.latestClose === latestClose &&
          previous.indicators.availableAt === indicators.availableAt &&
          ['histogram', 'relativeVolume5To30', 'obv'].every((key) =>
            ['value', 'change', 'crossover'].every(
              (field) =>
                previous.indicators.features[key][field] === indicators.features[key][field],
            ),
          ) &&
          !changedUses('macd') &&
          !changedUses('volume');
        // The bar may already have been visible when a corrected indicator or
        // newly relevant forecast first qualified for a marker on that bar.
        const eventTimes = {};
        const macd = indicators.features.histogram;
        for (const key of ['macd', 'volume']) {
          if (
            key === 'macd' &&
            !['bullish', 'bearish'].includes(macd.crossover) &&
            !['bullish-momentum-fading', 'bearish-momentum-fading'].includes(
              indicators.momentum.histogramExhaustion,
            )
          )
            continue;
          if (!signalUses.some((use) => use.signals.some((signal) => signal.key === key))) continue;
          const old = sameBar ? previous.eventTimes[key] : null;
          const values =
            key === 'macd'
              ? [macd.value, macd.change, macd.crossover, indicators.momentum.histogramExhaustion]
              : [
                  latestClose,
                  indicators.features.obv.change,
                  indicators.features.relativeVolume5To30.value,
                ];
          const version = JSON.stringify([indicators.availableAt, values]);
          eventTimes[key] = {
            detectedAt: old?.detectedAt ?? issue.decisionAt,
            issuedAt:
              old?.version === version && !changedUses(key) ? old.issuedAt : issue.decisionAt,
            version,
          };
        }
        return {
          intervalSeconds: frame.intervalSeconds,
          latestClose,
          barDetectedAt: sameBar ? previous.barDetectedAt : issue.decisionAt,
          barIssuedAt: sameOutput ? previous.barIssuedAt : issue.decisionAt,
          formations,
          signalUses,
          eventTimes,
          indicators: { ...indicators, divergences },
        };
      },
    ),
  });

/** @typedef {{intervalSeconds: number, consecutiveBars: number, endAt: number|null,
 * availableAt: number|null, regime: string|null, reason: string|null,
 * formations: ReturnType<typeof summarizeFormation>[]}} ChartTimeframe */
/** @typedef {import('./chartPriceInput.utils.js').PreparedChartInput} PreparedChartInput */
/** @typedef {{schemaVersion: 'chart-price-forecast-v2', decisionAt: number, lookbackMs: number|null,
 * provenance: string|null,
 * series: PreparedChartInput['series'], anchor: PreparedChartInput['anchor'],
 * timeframes: ChartTimeframe[]}} ChartForecastContext */
/** @typedef {ChartForecastContext & {forecasts: ChartHorizonForecast[]}} ChartForecastIssue */

/** @returns {HeuristicForecast} */
const forecastHorizon = (frames, anchorPrice, horizonSeconds, decisionAt) => {
  const usable = frames.filter(({ frame }) => frame.regime?.measurements);
  const moving = usable.filter(({ frame }) => {
    const { prior, recent } = frame.regime.measurements;
    return prior.meanTrueRange > 0 || recent.meanTrueRange > 0;
  });
  const forHorizon = (candidates) =>
    candidates.findLast(({ frame }) => frame.intervalSeconds * 3 <= horizonSeconds) ??
    candidates.find(({ frame }) => frame.intervalSeconds <= horizonSeconds);
  // As in source selection, an entirely flat seven-bar frame cannot displace
  // a measurable frame for the same horizon. Neutral moving prices still qualify.
  const chart = forHorizon(moving) ?? forHorizon(usable);
  if (!chart) {
    const observed = frames.find(({ bars }) => bars.length);
    const reason =
      observed && observed.frame.intervalSeconds > horizonSeconds
        ? 'horizon_below_observed_resolution'
        : 'insufficient_contiguous_price_history';
    return emptyForecast(horizonSeconds, reason);
  }
  const parents = usable.filter(({ frame }) => frame.intervalSeconds > chart.frame.intervalSeconds);
  const analysis = analyzeChartHypothesis({
    ...chart,
    // Bands need 20 closes even when the hypothesis is drawn on a much
    // shorter recent window. The pattern and price projection keep that window.
    bars: chart.indicatorBars ?? chart.bars,
    observeConfirmation: chart.signalUses
      ? (signals) => chart.signalUses.push({ horizonSeconds, signals })
      : null,
    parents,
    anchorPrice,
    horizonSeconds,
    decisionAt,
  });
  const projection = projectChartMovement({ analysis, chart, anchorPrice, horizonSeconds });
  const status = !projection
    ? 'insufficient_evidence'
    : projection.expectedPrice === null
      ? 'uncertain'
      : 'issued';
  const limitations = ['heuristic_unvalidated'];
  if (!projection) limitations.push('unavailable_movement_scale');
  else if (projection.expectedPrice === null) limitations.push('unresolved_direction');
  if (!parents.length) limitations.push('no_warmed_higher_timeframe');
  if (chart.indicators.features.obv.value === null)
    limitations.push('volume_confirmation_unavailable');
  return {
    ...emptyForecast(horizonSeconds, null),
    ...analysis,
    ...projection,
    outlook: status === 'issued' ? analysis.outlook : 'uncertain',
    intervalSeconds: chart.frame.intervalSeconds,
    recentMovement: moving.includes(chart),
    status,
    limitations,
  };
};

/** @param {ChartForecastContext} issue @param {HeuristicForecast} forecast @param {unknown} model */
const selectChartModel = (issue, forecast, model) => {
  const { reason, prediction } = applyChartModel(issue, forecast, model);
  if (!prediction) {
    return {
      ...forecast,
      modelSelection: {
        status: forecast.status === 'insufficient_evidence' ? 'unavailable' : 'fallback',
        reason,
        modelId: null,
      },
      modelEvidence: null,
    };
  }
  const {
    modelId,
    outlook,
    expectedPrice,
    expectedDisplacement,
    range,
    directionalProbability,
    calibrationStatus,
    ...evidence
  } = prediction;
  const chartAgrees = outlook === forecast.outlook;
  const modelExplanation = `The mean terminal return across ${evidence.sampleSupport.trainingRows} earlier examples of this chart setup gives a ${outlook} outlook.`;
  return {
    ...forecast,
    mode: /** @type {const} */ ('trained'),
    status: /** @type {const} */ ('issued'),
    outlook,
    expectedPrice,
    expectedDisplacement,
    range,
    directionalProbability,
    calibrationStatus,
    supportingEvidence: chartAgrees
      ? [...forecast.supportingEvidence, modelExplanation]
      : [modelExplanation],
    contradictoryEvidence: chartAgrees
      ? forecast.contradictoryEvidence
      : [`The current chart hypothesis is ${forecast.outlook}.`],
    uncertainty: evidence.rangeEvidence,
    scenarios: [
      { outcome: 'lower-quantile', price: range.lower },
      { outcome: 'conditional-mean', price: expectedPrice },
      { outcome: 'upper-quantile', price: range.upper },
    ],
    limitations: forecast.limitations.filter((reason) => reason !== 'heuristic_unvalidated'),
    modelSelection: { status: 'applied', reason: null, modelId },
    modelEvidence: {
      ...evidence,
      modelId,
      chartOutlook: forecast.outlook,
      heuristicExpectedPrice: forecast.expectedPrice,
      chartEvidence: {
        supporting: forecast.supportingEvidence,
        contradicting: forecast.contradictoryEvidence,
      },
    },
  };
};

/** Observe one chronological stream of receipt-dated chart inputs. A switch of
 * source, construction, provenance or lookback starts a fresh pattern session.
 * A model must first pass loadChartModelArtifact. All artifact selection is
 * independent of per-cutoff market input fields.
 * @param {{model?: unknown, lookbackMs?: number, indicatorHistoryMinutes?:number, captureAnnotations?:boolean, captureTrendPrices?:boolean, prepareInput?:ReturnType<typeof createChartPriceInput>, extendPriceInput?:(prices:PreparedChartInput, history?:object)=>PreparedChartInput, observeStructure?: ReturnType<typeof createTechnicalStructureTracker>['observe']}} [options] */
export const createChartForecastTracker = ({
  model = null,
  lookbackMs,
  indicatorHistoryMinutes,
  captureAnnotations = false,
  captureTrendPrices = false,
  prepareInput,
  extendPriceInput,
  observeStructure,
} = {}) => {
  prepareInput ??= createChartPriceInput(
    lookbackMs,
    captureTrendPrices,
    observeStructure?.readSavedPriceHistory,
  );
  const localStructure = createTechnicalStructureTracker();
  let indicatorCache = null;
  let structureEvidence = null;
  /** @type {PreparedChartInput|null} */
  let observedPrices = null;
  let patterns = createPatternSession({ retainAnchors: captureAnnotations });
  let annotationEvidence = null;
  let seriesKey = null;
  /** @type {ChartForecastIssue|null} */
  let previous = null;
  /** An already verified model may become locally available between cutoffs.
   * @param {ChartForecastInput} input @param {unknown} [availableModel] @param {object} [structureHistory] @returns {ChartForecastIssue} */
  const observe = (input, availableModel = model, structureHistory) => {
    const decisionAt =
      input &&
      typeof input === 'object' &&
      ('schemaVersion' in input
        ? input.decisionAt
        : (input.asOf ?? input.now ?? input.snapshot?.decisionAt));
    if (!isMarketTime(decisionAt))
      throw new RangeError('Supply a positive chart cutoff in UTC milliseconds.');
    if (previous && decisionAt < previous.decisionAt)
      throw new RangeError('Chart cutoffs must be chronological.');
    // A retry reads the already issued snapshot. Later receipts can first
    // affect a later cutoff, including corrections to previously observed bars.
    if (previous?.decisionAt === decisionAt) return previous;
    const prices = prepareInput(input, structureHistory);
    const priceInput = extendPriceInput ? extendPriceInput(prices, structureHistory) : prices;
    const { snapshot, series, anchor, reason } = priceInput;
    // A browser or collector may still be restoring its checkpoint. Freeze the
    // evidence available for this issue, including the local observation during startup.
    structureEvidence =
      observeStructure?.(priceInput, structureHistory) ??
      localStructure.observe(priceInput, structureHistory);
    let charts = [];
    if (snapshot && series) {
      const key = JSON.stringify([series, snapshot.provenance, snapshot.lookbackMs]);
      if (key !== seriesKey) {
        patterns = createPatternSession({ retainAnchors: captureAnnotations });
        annotationEvidence = null;
        indicatorCache = null;
      }
      seriesKey = key;
      const structure = prepareStructureFrames(snapshot, series, (interval, bars) => {
        const frame = structureEvidence?.timeframes.find(
          (item) => item.intervalSeconds === interval,
        );
        return frame && frame.endAt === bars.at(-1).endAt
          ? frame.levels
          : { zones: [], zoneEvents: [] };
      });
      const { formations } = patterns.observe(snapshot, structure);
      // Existing model artifacts were fit on the original lookback. Keep
      // those cohorts and the recorder on their registered inputs.
      const warm = indicatorHistoryMinutes && !availableModel;
      if (warm) {
        const extended = getIndicatorSnapshot(
          snapshot,
          { ...input, structureHistory },
          indicatorHistoryMinutes,
          indicatorCache?.snapshot,
        );
        // Reuse recursive calculations only while every bar value, source
        // clock and publication grace boundary agrees with the cached issue.
        if (!sameStructureInput(indicatorCache?.snapshot, extended, Infinity)) {
          indicatorCache = {
            snapshot: extended,
            frames: prepareStructureFrames(extended, series, null).frames,
          };
        }
      }
      const indicatorsFor = (entry) => {
        const context =
          warm &&
          indicatorCache.frames.find(
            ({ frame }) => frame.intervalSeconds === entry.frame.intervalSeconds,
          );
        const aligned =
          context &&
          context.bars.length > entry.bars.length &&
          context.frame.endAt === entry.frame.endAt &&
          entry.bars.every((bar, index) => {
            const warmed = context.bars.at(index - entry.bars.length);
            return ['endAt', 'open', 'high', 'low', 'close', 'volume'].every(
              (field) => bar[field] === warmed[field],
            );
          });
        if (!aligned) return { indicators: analyzeTechnicalIndicators(entry) };
        context.indicators ??= analyzeTechnicalIndicators(context);
        return { indicators: context.indicators, indicatorBars: context.bars };
      };
      charts = structure.frames.map((entry) => ({
        ...entry,
        ...indicatorsFor(entry),
        signalUses: captureAnnotations ? [] : null,
        formations: formations.filter(
          (pattern) => pattern.intervalSeconds === entry.frame.intervalSeconds,
        ),
      }));
    }
    /** @type {ChartForecastContext} */
    const context = {
      schemaVersion: chartForecastVersion,
      decisionAt,
      provenance: snapshot?.provenance ?? null,
      lookbackMs: snapshot?.lookbackMs ?? null,
      series,
      anchor,
      timeframes: charts.map(({ frame, formations }) => ({
        intervalSeconds: frame.intervalSeconds,
        consecutiveBars: frame.consecutiveBars,
        endAt: frame.endAt,
        availableAt: frame.availableAt,
        regime: frame.regime?.direction ?? null,
        reason: frame.reason ?? frame.regime?.reason ?? null,
        formations: formations.map(summarizeFormation),
      })),
    };
    const issue = freezeEvidence({
      ...context,
      forecasts: chartForecastHorizons.map((horizon) => {
        const forecast =
          anchor && snapshot && !reason
            ? forecastHorizon(charts, anchor.price, horizon, decisionAt)
            : emptyForecast(horizon, reason ?? 'missing_price_anchor');
        return selectChartModel(context, forecast, availableModel);
      }),
    });
    previous = issue;
    observedPrices = priceInput;
    annotationEvidence =
      !captureAnnotations || reason || !anchor || !snapshot
        ? null
        : collectAnnotationEvidence(issue, charts, annotationEvidence);
    return issue;
  };
  // Structural tracking uses the same admitted source, bars and receipt cutoff as this issue.
  return {
    observe,
    getObservedPrices: () => observedPrices,
    getStructure: () => structureEvidence,
    getAnnotationEvidence: () => annotationEvidence,
  };
};
