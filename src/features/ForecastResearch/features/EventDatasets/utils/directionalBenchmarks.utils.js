import {
  marketSources,
  matchesMarketIdentity,
  matchesObservedPriceSeries,
} from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';

const minute = 60_000;
const momentumSeconds = 180;
const labelWaitMs = 10 * minute;
const isTime = (value) => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;

export const directionalBenchmarkPolicy = Object.freeze({
  version: 'coinbase-minute-grid-baselines-v1',
  sourceId: 'coinbase-btc-usd',
  instrument: 'BTC-USD',
  currency: 'USD',
  gridMs: minute,
  freshnessMs: 5000,
  momentumSeconds,
  labelWaitMs,
  horizons: Object.freeze([15, 30, 60, 120, 180, 300, 360, 540, 720, 900]),
});

// A frozen panel's digest authenticates its bytes; it does not establish the venue of its prices.
export const validateMarketSnapshotSources = (snapshot) => {
  const matches = (row, sourceId = row?.sourceId) =>
    row?.sourceId === sourceId &&
    matchesMarketIdentity(row, sourceId) &&
    (row.provenance === undefined || row.provenance === snapshot.provenance);
  const validBar = (bar) =>
    matches(bar) &&
    (bar.construction === 'executions' ||
      (bar.sourceId === 'coinbase-btc-usd' && bar.construction === 'native-minutes'));
  const sources = Object.entries(snapshot.sources);
  if (
    sources.length !== Object.keys(marketSources).length ||
    !sources.every(
      ([id, source]) =>
        matches(source, id) && (source.latest === null || matches(source.latest, id)),
    ) ||
    (snapshot.anchor !== null && !matches(snapshot.anchor, 'coinbase-btc-usd')) ||
    !snapshot.observations.every((row) => matches(row)) ||
    !snapshot.receiptOnlyObservations.every((row) => matches(row)) ||
    !Object.values(snapshot.bars).every((bars) => bars.every(validBar)) ||
    !Object.values(snapshot.quality.warmup).every((rows) => rows.every(validBar))
  )
    throw new Error('Unsupported price source in market snapshot.');
};

export const validateMarketGrid = ({ startAt, endAt, asOf }) => {
  if (
    ![startAt, endAt, asOf].every(isTime) ||
    startAt % minute !== 0 ||
    endAt % minute !== 0 ||
    endAt < startAt ||
    endAt > asOf ||
    endAt - startAt >= 1440 * minute
  )
    throw new Error(
      'Choose 1–1440 inclusive UTC minute decisions ending at or before the report cutoff.',
    );
};

// Compare only completed native candles ending at the scheduled minute. The replay resolves
// receipt vintages and duplicates; an absent or disputed minute has no observed close.
const exactMinuteClose = (replay, eventAt, cutoff) => {
  if (!isTime(eventAt) || eventAt % minute) return null;
  const rows = replay
    .observationsAsOf(cutoff, {
      sourceId: 'coinbase-btc-usd',
      startAt: eventAt,
      endAt: eventAt,
    })
    .filter(
      (row) =>
        row.sourceId === 'coinbase-btc-usd' &&
        matchesObservedPriceSeries(row, row.sourceId, 'native-minutes', row.provenance) &&
        row.kind === 'candle' &&
        row.instrument === 'BTC-USD' &&
        row.currency === 'USD' &&
        row.startAt === eventAt - minute &&
        row.endAt === eventAt &&
        row.eventAt === eventAt &&
        isTime(row.receivedAt) &&
        isTime(row.availableAt) &&
        eventAt <= row.receivedAt &&
        row.receivedAt <= row.availableAt &&
        row.availableAt <= cutoff &&
        Number.isFinite(row.close) &&
        row.close > 0,
    );
  if (!rows.length || rows.some((row) => row.close !== rows[0].close)) return null;
  return { ...rows[0], price: rows[0].close };
};

const describePrice = (row) =>
  row
    ? {
        sourceId: row.sourceId,
        instrument: row.instrument,
        kind: row.kind,
        currency: row.currency,
        eventAt: row.eventAt,
        receivedAt: row.receivedAt,
        availableAt: row.availableAt,
        price: row.price,
        recordingId: row.recordingId,
        id: row.id,
        provenance: row.provenance,
      }
    : null;

export const labelBenchmarkMovement = ({ replay, anchor, decisionAt, horizonSeconds, asOf }) => {
  const dueAt = decisionAt + horizonSeconds * 1000;
  const revisionCutoff = dueAt + labelWaitMs;
  const endpoint = revisionCutoff <= asOf ? exactMinuteClose(replay, dueAt, revisionCutoff) : null;
  return {
    dueAt,
    effectiveHorizonMs: anchor ? dueAt - anchor.eventAt : null,
    revisionCutoff,
    endpoint: describePrice(endpoint),
    reason:
      dueAt % minute
        ? 'below-native-resolution'
        : revisionCutoff > asOf
          ? 'label-vintage-open'
          : !endpoint
            ? 'exact-endpoint-unavailable'
            : null,
    displacement: anchor && endpoint ? endpoint.price - anchor.price : null,
    logReturn: anchor && endpoint ? Math.log(endpoint.price / anchor.price) : null,
  };
};

/** Build predictions from one immutable as-of snapshot, then join separately matured labels. */
export const benchmarkMarketDecision = ({ replay, snapshot, snapshotId, asOf }) => {
  const decisionAt = snapshot.decisionAt;
  const anchor = exactMinuteClose(replay, decisionAt, decisionAt);
  const earlier =
    anchor && exactMinuteClose(replay, anchor.eventAt - momentumSeconds * 1000, decisionAt);
  const momentum = earlier ? Math.log(anchor.price / earlier.price) : null;
  return directionalBenchmarkPolicy.horizons.map((horizonSeconds) => {
    const supported = horizonSeconds >= 60;
    const projectedChange = earlier
      ? anchor.price * Math.expm1((momentum * horizonSeconds) / momentumSeconds)
      : null;
    const projectedReturn = earlier ? (momentum * horizonSeconds) / momentumSeconds : null;
    const momentumAvailable =
      supported && earlier && Number.isFinite(projectedChange) && Number.isFinite(projectedReturn);
    return {
      decisionAt,
      horizonSeconds,
      snapshotId,
      anchor: describePrice(anchor),
      anchorReason: anchor ? null : 'coinbase-minute-unavailable',
      momentumStart: describePrice(earlier),
      predictions: {
        zeroChange: supported && anchor ? { displacement: 0, logReturn: 0 } : null,
        momentum: momentumAvailable
          ? { displacement: projectedChange, logReturn: projectedReturn }
          : null,
      },
      momentumReason: !supported
        ? 'below-native-resolution'
        : momentumAvailable
          ? null
          : !anchor
            ? 'coinbase-minute-unavailable'
            : !earlier
              ? 'exact-lookback-unavailable'
              : 'projection-out-of-range',
      label: labelBenchmarkMovement({ replay, anchor, decisionAt, horizonSeconds, asOf }),
    };
  });
};

const scoreMovement = (rows, model) => {
  const scored = rows.filter((row) => row.predictions[model] && row.label.displacement !== null);
  const mean = (getValue) =>
    scored.length
      ? scored.reduce((sum, row) => sum + getValue(row.predictions[model], row.label), 0) /
        scored.length
      : null;
  return {
    scheduled: rows.length,
    issued: rows.filter((row) => row.predictions[model]).length,
    scored: scored.length,
    displacementMaeUsd: mean((prediction, label) =>
      Math.abs(prediction.displacement - label.displacement),
    ),
    signedBiasUsd: mean((prediction, label) => prediction.displacement - label.displacement),
    magnitudeMaeUsd: mean((prediction, label) =>
      Math.abs(Math.abs(prediction.displacement) - Math.abs(label.displacement)),
    ),
    logReturnMae: mean((prediction, label) => Math.abs(prediction.logReturn - label.logReturn)),
    directionAccuracy: mean((prediction, label) =>
      Number(Math.sign(prediction.displacement) === Math.sign(label.displacement)),
    ),
  };
};

export const summarizeDirectionalBenchmarks = (rows) =>
  directionalBenchmarkPolicy.horizons.map((horizonSeconds) => {
    const cohort = rows.filter((row) => row.horizonSeconds === horizonSeconds);
    const matched = cohort.filter(
      (row) =>
        row.predictions.momentum && row.predictions.zeroChange && row.label.displacement !== null,
    );
    const reasons = {};
    const actualDirections = { up: 0, unchanged: 0, down: 0 };
    for (const row of cohort) {
      for (const reason of new Set(
        [row.anchorReason, row.momentumReason, row.label.reason].filter(Boolean),
      )) {
        reasons[reason] = (reasons[reason] ?? 0) + 1;
      }
      const change = row.label.displacement;
      if (change !== null)
        actualDirections[change === 0 ? 'unchanged' : change > 0 ? 'up' : 'down']++;
    }
    return {
      horizonSeconds,
      scheduled: cohort.length,
      anchors: cohort.filter((row) => row.anchor).length,
      warm: cohort.filter((row) => row.momentumStart).length,
      endpoints: cohort.filter((row) => row.label.endpoint).length,
      actualDirections,
      reasons,
      zeroChange: scoreMovement(cohort, 'zeroChange'),
      momentum: scoreMovement(cohort, 'momentum'),
      paired: {
        rows: matched.length,
        zeroChange: scoreMovement(matched, 'zeroChange'),
        momentum: scoreMovement(matched, 'momentum'),
      },
    };
  });
