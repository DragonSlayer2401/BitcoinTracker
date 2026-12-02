// @ts-check
import {
  isMarketTime,
  marketSources,
  projectMarketObservation,
} from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';
import { marketIntervals } from '../../../../MarketData/features/MarketSnapshots/utils/marketBars.utils.js';
import { freezeEvidence } from './chartPatterns.utils.js';
import { createTechnicalConfirmationTracker } from './confirmation.utils.js';
import {
  getDirectionalEventFrame,
  getDirectionalEventOpportunities,
} from './directionalEventTargets.utils.js';
import { isClosedPattern } from './patternLifecycle.utils.js';

export const directionalFeatureVersion = 'directional-features-v1';
export const directionalLabelVersion = 'brti-directional-labels-v1';
export const directionalHorizons = Object.freeze([15, 30, 60, 120, 180, 300, 360, 540, 720, 900]);
export const directionalEventTypes = Object.freeze([
  'continuation',
  'reversal',
  'breakout',
  'breakdown',
  'formationCompletion',
  'geometryFormed',
  'formationInvalidated',
  'formationFailed',
  'formationExpired',
  'objectiveTouch',
  'objectiveHold',
  'invalidationTouch',
  'invalidationHold',
]);
export const directionalFeatureGroups = freezeEvidence({
  structure: ['regimeBias', 'sixBarEfficiency', 'priorLegMove', 'recentLegMove', 'parentBias'],
  pattern: [
    'reversalBias',
    'continuationBias',
    'consolidationBias',
    'candlestickBias',
    'patternAgeSeconds',
  ],
  indicators: ['rsi', 'emaSpread', 'histogram', 'histogramChange', 'atr', 'realizedVolatility5'],
  pressure: [
    'spotFlowImbalance',
    'bookImbalance',
    'absorptionBias',
    'futuresFlowImbalance',
    'crossVenueAgreement',
  ],
});
const emptyFeatures = Object.fromEntries(
  Object.values(directionalFeatureGroups)
    .flat()
    .map((key) => [key, null]),
);
const series = Object.freeze({ sourceId: 'cf-brti', construction: 'index-seconds' });
const finite = (value) => (Number.isFinite(value) ? value : null);
const bias = (direction) => ({ bullish: 1, bearish: -1, neutral: 0 })[direction] ?? null;
const knownProvenance = (value) => ['synthetic-fixture', 'original-recording'].includes(value);
const unavailableAnchor = (anchorReason) => ({ anchor: null, anchorReason });
const exclusionNames = [
  'invalid_observation',
  'conflicting_record_id',
  'conflicting_observations',
  'duplicate_record',
  'repeated_index_value',
];

// Bar and venue readers already select their own fields. Project the outer envelope
// and the open-key exclusion map before handing either to the confirmation tracker.
const confirmationSnapshot = (snapshot) => {
  const exclusions = snapshot.quality?.exclusions;
  const validMap = exclusions && typeof exclusions === 'object' && !Array.isArray(exclusions);
  return {
    schemaVersion: snapshot.schemaVersion,
    decisionAt: snapshot.decisionAt,
    lookbackMs: snapshot.lookbackMs,
    provenance: snapshot.provenance,
    bars: snapshot.bars,
    freshnessMs: snapshot.freshnessMs,
    observations: snapshot.observations,
    receiptOnlyObservations: snapshot.receiptOnlyObservations,
    quality: {
      exclusions: validMap
        ? Object.fromEntries(
            exclusionNames
              .filter((key) => Object.hasOwn(exclusions, key))
              .map((key) => [key, exclusions[key]]),
          )
        : null,
    },
  };
};

/** The Phase 1 reference selection may use an alternative receipt of the same revision.
 * Revalidate its own clocks and identity. Never use the composite spot-fallback anchor.
 * @param {{schemaVersion?:string,decisionAt?:number,provenance?:string,freshnessMs?:number,
 * sources?: Record<string,{available?:boolean,reason?:string,latest?:object}>}} snapshot
 * @param {string} [sourceId] */
export const getDirectionalAnchor = (snapshot, sourceId = series.sourceId) => {
  if (sourceId !== series.sourceId) return unavailableAnchor('unsupported_source');
  if (
    snapshot?.schemaVersion !== 'market-snapshot-v1' ||
    !isMarketTime(snapshot.decisionAt) ||
    !knownProvenance(snapshot.provenance) ||
    !isMarketTime(snapshot.freshnessMs)
  )
    return unavailableAnchor('invalid_market_snapshot');
  const source = snapshot.sources?.[sourceId];
  if (source?.available !== true)
    return unavailableAnchor(
      ['missing_price', 'feed_gap', 'stale_price'].includes(source?.reason)
        ? source.reason
        : 'missing_price',
    );
  const reference = source.latest && projectMarketObservation(source.latest);
  if (
    !reference ||
    reference.kind !== 'reference' ||
    reference.sourceId !== sourceId ||
    reference.repeatOfPreviousValue ||
    reference.provenance !== snapshot.provenance ||
    reference.availableAt > snapshot.decisionAt
  )
    return unavailableAnchor('invalid_index_reference');
  const maximumAge = Math.min(5000, snapshot.freshnessMs);
  if (
    snapshot.decisionAt - reference.eventAt > maximumAge ||
    snapshot.decisionAt - reference.receivedAt > maximumAge
  )
    return unavailableAnchor('stale_price');
  const {
    id,
    recordingId,
    instrument,
    currency,
    provenance,
    eventAt,
    receivedAt,
    availableAt,
    revision,
    amendedAt,
  } = reference;
  return {
    anchor: {
      sourceId,
      instrument,
      currency,
      id,
      recordingId,
      provenance,
      eventAt,
      receivedAt,
      availableAt,
      revision,
      amendedAt,
      price: Number(reference.price),
    },
    anchorReason: null,
  };
};

// Use three or more chart bars within the requested horizon when the smallest
// supported resolution permits. Freeze this choice before seeing coverage or outcomes.
export const getDirectionalInterval = (horizonSeconds) =>
  [5, 15, 30, 60].findLast((interval) => 3 * interval <= horizonSeconds);

const describePatterns = (formations, barCount, decisionAt) => {
  const values = {};
  for (const category of ['reversal', 'continuation', 'consolidation', 'candlestick']) {
    const scores = formations
      .filter((formation) => formation.category === category)
      .map(
        (formation) => bias(formation.breakDirection ?? formation.bias) * formation.geometryQuality,
      );
    const bullish = Math.max(0, ...scores);
    const bearish = Math.min(0, ...scores);
    // Overlapping hypotheses do not accumulate votes. Keep the strongest geometry on
    // each side. Zero is measurable absence only after 60 consecutive closed bars.
    values[category + 'Bias'] = scores.length
      ? Math.sign(bullish + bearish) * Math.max(bullish, -bearish)
      : barCount >= 60
        ? 0
        : null;
  }
  values.patternAgeSeconds = formations.length
    ? (decisionAt - Math.max(...formations.map((formation) => formation.firstDetectedAt))) / 1000
    : null;
  return values;
};

const projectFrame = (confirmation, intervalSeconds) => {
  const atInterval = (entry) => entry.intervalSeconds === intervalSeconds;
  const { regime } = confirmation.regimes.find(atInterval);
  const indicator = confirmation.indicators.find(atInterval);
  const evidence = confirmation.evidence.find(atInterval);
  const timeframe = confirmation.chart.timeframes.find(atInterval);
  const parent = confirmation.context.find(
    ({ lower }) => lower.intervalSeconds === intervalSeconds,
  );
  const formations = confirmation.chart.formations.filter(
    (formation) =>
      atInterval(formation) &&
      !isClosedPattern(formation) &&
      formation.expiresAt > confirmation.decisionAt,
  );
  const activeIds = new Set(formations.map(({ id }) => id));
  const hypotheses = confirmation.hypotheses.filter(
    (item) => atInterval(item) && (item.kind === 'regime' || activeIds.has(item.id)),
  );
  const spot = confirmation.pressure.venues['coinbase-btc-usd'].windows[intervalSeconds];
  const futures = confirmation.pressure.venues['bybit-btcusdt'].windows[intervalSeconds];
  const agreement = confirmation.pressure.crossVenue[intervalSeconds];
  const measurements = regime?.measurements;
  const { features } = indicator;
  const featureValues = {
    regimeBias: measurements ? bias(regime.direction) : null,
    sixBarEfficiency: finite(measurements?.efficiency),
    priorLegMove: finite(measurements?.prior.move),
    recentLegMove: finite(measurements?.recent.move),
    parentBias: bias(parent?.higher.direction),
    ...describePatterns(formations, indicator.barCount, confirmation.decisionAt),
    rsi: features.rsi.value,
    emaSpread: features.emaSpread.value,
    histogram: features.histogram.value,
    histogramChange: features.histogram.change,
    atr: features.atr.value,
    realizedVolatility5: features.realizedVolatility5.value,
    spotFlowImbalance: spot.flow.available ? finite(spot.flow.imbalance) : null,
    bookImbalance: spot.depth.available ? finite(spot.depth.bands[10].imbalance) : null,
    absorptionBias: spot.absorption.available ? (bias(spot.absorption.direction) ?? 0) : null,
    futuresFlowImbalance: futures.flow.available ? finite(futures.flow.imbalance) : null,
    crossVenueAgreement: agreement.available
      ? { aligned: 1, divergent: -1, neutral: 0 }[agreement.flowAgreement]
      : null,
  };
  const conflictReasons = [];
  if (regime?.descriptors.includes('conflicting')) conflictReasons.push('conflicting_regime');
  if (parent?.alignment === 'conflicting') conflictReasons.push('opposing_parent_timeframe');
  const directions = formations.map((formation) =>
    bias(formation.breakDirection ?? formation.bias),
  );
  if (directions.includes(1) && directions.includes(-1))
    conflictReasons.push('opposing_active_patterns');
  if (hypotheses.some((item) => item.status === 'abstained'))
    conflictReasons.push('contradicting_confirmation');
  const objectives = formations.map((formation) => ({
    formationId: formation.id,
    type: formation.type,
    category: formation.category,
    state: formation.state,
    bias: formation.breakDirection ?? formation.bias,
    geometryIssuedAt: formation.geometryIssuedAt,
    firstDetectedAt: formation.firstDetectedAt,
    expiresAt: formation.expiresAt,
    geometryQuality: formation.geometryQuality,
    bullish: formation.objectives.bullish,
    bearish: formation.objectives.bearish,
    objectiveAt: formation.breakEndAt ?? formation.geometryEndAt,
  }));
  return {
    intervalSeconds,
    featureValues,
    conflictReasons,
    objectives,
    invalidations: hypotheses
      .filter((item) => item.invalidation)
      .map((item) => ({
        hypothesisId: item.id,
        kind: item.kind,
        rule: item.invalidation,
      })),
    evidence: {
      timeframe,
      parent: parent ?? null,
      regime: regime
        ? {
            direction: regime.direction,
            descriptors: regime.descriptors,
            reason: regime.reason,
            evidence: regime.evidence,
          }
        : null,
      hypotheses: hypotheses.map(({ id, kind, bias, status, supporters, contradictions }) => ({
        id,
        kind,
        bias,
        status,
        supporters,
        contradictions,
      })),
      cues: evidence.cues,
      indicators: Object.fromEntries(
        ['rsi', 'emaSpread', 'histogram', 'atr', 'realizedVolatility5'].map((key) => [
          key,
          {
            reason: features[key].reason,
            sampleBars: features[key].sampleBars,
            warmupBars: features[key].warmupBars,
            unit: features[key].unit,
          },
        ]),
      ),
      pressure: {
        spotFlow: spot.flow.reason,
        book: spot.depth.reason,
        absorption: spot.absorption.reason,
        futuresFlow: futures.flow.reason,
        futuresQuality: futures.flow.quality ?? null,
        agreement: agreement.reason,
        spotHealth: confirmation.pressure.venues['coinbase-btc-usd'].health,
        futuresHealth: confirmation.pressure.venues['bybit-btcusdt'].health,
      },
    },
  };
};

/** Observe each cutoff once on the market clock, then project any number of horizons.
 * A supplied snapshotId is the independently verified Phase 1 archive digest.
 * @param {import('./marketStructure.utils.js').StructureSeries} [selection] */
export const createDirectionalFeatureTracker = (selection = series) => {
  const sourceId = selection?.sourceId;
  const supported =
    sourceId === series.sourceId &&
    selection.construction === series.construction &&
    selection.recordingId == null &&
    selection.connectionId == null;
  const tracker = supported ? createTechnicalConfirmationTracker(series) : null;
  const metadata = Object.hasOwn(marketSources, sourceId) ? marketSources[sourceId] : null;
  const observe = (snapshot, snapshotId = null, onStructure = undefined) => {
    if (
      snapshotId !== null &&
      (typeof snapshotId !== 'string' || !/^(sha256:)?[a-f0-9]{64}$/.test(snapshotId))
    )
      throw new TypeError('Use the verified SHA-256 of the frozen market snapshot.');
    const anchorResult = getDirectionalAnchor(snapshot, sourceId);
    const valid =
      snapshot?.schemaVersion === 'market-snapshot-v1' &&
      knownProvenance(snapshot.provenance) &&
      isMarketTime(snapshot.decisionAt) &&
      isMarketTime(snapshot.lookbackMs) &&
      marketIntervals.every((n) => Array.isArray(snapshot.bars?.[n]));
    const eventFrames = new Map();
    const confirmation =
      valid && tracker
        ? tracker.observe(confirmationSnapshot(snapshot), (frames) => {
            for (const { frame } of frames)
              eventFrames.set(
                frame.intervalSeconds,
                getDirectionalEventFrame(frame, anchorResult.anchor, snapshot.decisionAt),
              );
            onStructure?.(frames);
          })
        : null;
    const metadataAtIssue = {
      featureVersion: directionalFeatureVersion,
      sourceId: metadata ? sourceId : null,
      construction: supported ? series.construction : null,
      instrument: metadata?.instrument ?? null,
      currency: metadata?.currency ?? null,
      provenance: knownProvenance(snapshot?.provenance) ? snapshot.provenance : null,
      decisionAt: isMarketTime(snapshot?.decisionAt) ? snapshot.decisionAt : null,
      lookbackMs: valid ? snapshot.lookbackMs : null,
      snapshotId,
      ...anchorResult,
    };
    const frames = new Map();
    const forHorizon = (horizonSeconds) => {
      const inputReason = !supported
        ? 'unsupported_source'
        : !directionalHorizons.includes(horizonSeconds)
          ? 'unsupported_horizon'
          : !valid
            ? 'invalid_market_snapshot'
            : null;
      const intervalSeconds = inputReason ? null : getDirectionalInterval(horizonSeconds);
      if (intervalSeconds && !frames.has(intervalSeconds))
        frames.set(intervalSeconds, projectFrame(confirmation, intervalSeconds));
      const frame = frames.get(intervalSeconds) ?? {
        intervalSeconds: null,
        featureValues: { ...emptyFeatures },
        conflictReasons: [],
        objectives: [],
        invalidations: [],
        evidence: null,
      };
      return freezeEvidence({
        ...metadataAtIssue,
        horizonSeconds: finite(horizonSeconds),
        inputReason,
        ...frame,
        eventOpportunities: getDirectionalEventOpportunities(
          eventFrames.get(intervalSeconds),
          confirmation?.chart.formations ?? [],
          anchorResult.anchor,
          metadataAtIssue.decisionAt,
          horizonSeconds,
        ),
      });
    };
    return { confirmation, forHorizon };
  };
  return { observe };
};
