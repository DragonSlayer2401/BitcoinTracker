// @ts-check
import {
  createDirectionalFeatureTracker,
  directionalHorizons,
} from '../../TechnicalForecast/utils/directionalFeatures.utils';
import { forecastBitcoinDirection } from '../../TechnicalForecast/utils/directionalForecast.utils';

const fields = (record, keys) => Object.fromEntries(keys.map((key) => [key, record[key] ?? null]));
const detailLimit = 6;
const indicators = [
  'rsi',
  'emaSpread',
  'histogram',
  'atr',
  'realizedVolatility5',
  'relativeVolume5To30',
];

const summarizeFrame = (forecast, confirmation, structure) => {
  const { intervalSeconds, evidence } = forecast;
  const sameInterval = (item) => item.intervalSeconds === intervalSeconds;
  const frame = structure.find(({ frame }) => sameInterval(frame)).frame;
  const features = confirmation.indicators.find(sameInterval).features;
  const pivots = frame.swings?.pivots ?? [];
  const zones = frame.levels?.zones ?? [];
  const patterns = confirmation.chart.formations
    .filter(sameInterval)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.firstDetectedAt - a.firstDetectedAt);
  const visiblePatterns = patterns.slice(0, detailLimit);
  const ids = new Set(visiblePatterns.map((item) => item.id));
  const hypotheses = confirmation.hypotheses.filter(
    (item) => sameInterval(item) && (item.kind === 'regime' || ids.has(item.id)),
  );
  return {
    ...evidence.timeframe,
    regime: evidence.regime && fields(evidence.regime, ['direction', 'descriptors', 'reason']),
    parent: evidence.parent,
    pivots: pivots
      .slice(-detailLimit)
      .map((pivot) => fields(pivot, ['id', 'kind', 'price', 'status', 'pivotAt', 'confirmedAt'])),
    zones: zones
      .slice(-detailLimit)
      .map((zone) => fields(zone, ['id', 'side', 'lower', 'upper', 'status'])),
    patterns: visiblePatterns.map((item) => ({
      ...fields(item, [
        'id',
        'type',
        'category',
        'state',
        'bias',
        'geometryQuality',
        'firstDetectedAt',
        'updatedAt',
        'expiresAt',
        'objectives',
      ]),
      transitionReason: item.transitions.at(-1)?.reason ?? null,
    })),
    hypotheses: hypotheses.map((item) =>
      fields(item, ['id', 'kind', 'status', 'bias', 'supporters', 'contradictions', 'alignment']),
    ),
    invalidations: forecast.invalidations.filter(
      (item) => item.kind === 'regime' || ids.has(item.hypothesisId),
    ),
    cues: evidence.cues,
    indicators: Object.fromEntries(
      indicators.map((name) => [
        name,
        fields(features[name], ['value', 'unit', 'reason', 'sampleBars', 'warmupBars']),
      ]),
    ),
    pressure: evidence.pressure,
    counts: { pivots: pivots.length, zones: zones.length, patterns: patterns.length },
  };
};

// The live product has no eligible Phase 5 model artifact. This entry point deliberately
// takes only the Phase 1 market snapshot. Neither contract fields nor the incumbent
// settlement estimate can enter a feature row or select the direction/horizon.
export const createPresentationDirection = () => {
  const tracker = createDirectionalFeatureTracker();
  const observe = (market) => {
    let structure;
    const { confirmation, forHorizon } = tracker.observe(market, null, (frames) => {
      structure = frames;
    });
    const frames = new Map();
    const horizons = directionalHorizons.map((seconds) => {
      const forecast = forecastBitcoinDirection(forHorizon(seconds));
      if (!frames.has(forecast.intervalSeconds))
        frames.set(forecast.intervalSeconds, summarizeFrame(forecast, confirmation, structure));
      return fields(forecast, [
        'horizonSeconds',
        'intervalSeconds',
        'status',
        'reasons',
        'direction',
        'sourceId',
        'modelVersion',
        'modelId',
        'modelUsed',
        'estimateStatus',
        'calibrationStatus',
        'probabilityReason',
        'probabilities',
        'meanDisplacement',
        'medianDisplacement',
        'expectedMagnitude',
        'quantiles',
        'uncertainty',
        'sampleSupport',
      ]);
    });
    return {
      frames: [...frames.values()],
      horizons,
      versions: {
        market: market.schemaVersion,
        structure: confirmation.chart.structureVersion,
        patterns: confirmation.chart.schemaVersion,
        confirmation: confirmation.schemaVersion,
        pressure: confirmation.pressure.featureVersion,
        features: forHorizon(directionalHorizons[0]).featureVersion,
        directional: 'directional-forecast-v1',
      },
    };
  };
  return { observe };
};
