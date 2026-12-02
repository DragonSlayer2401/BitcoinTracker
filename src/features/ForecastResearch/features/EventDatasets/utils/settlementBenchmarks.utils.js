import {
  KALSHI_CHECKPOINT_GRACE_MS,
  KALSHI_CHECKPOINT_MINUTES,
} from '@/features/Forecasting/features/CheckpointForecasts/utils/fixedPrediction.utils';
import {
  isKalshiContract,
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { parseDecimalUnits, roundDecimalUnits } from '@/utils/fixedPoint.utils';
import { groupOverlappingWindows } from '../../ModelLearning/utils/evaluation.utils';
import { scoreProbabilities } from '../../ModelLearning/utils/statistics.utils';
import { getResearchVariantNames } from '../../../utils/researchVariantConfig.utils';

const names = ['currentSide', 'zeroDrift', 'production'];
const isTime = (value) => Number.isSafeInteger(value) && value > 0;
const isPrice = (value) => Number.isFinite(value) && value > 0 && value <= 1e9;
const isProbability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const isProbabilityPair = (above, below) =>
  isProbability(above) && isProbability(below) && Math.abs(above + below - 1) < 1e-6;
const unavailable = (reason) => ({ available: false, reason, call: null, probability: null });
const asCall = (probability) => (probability === 0.5 ? null : Number(probability > 0.5));
const average = (values) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const frequencies = (values) => {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};

const getCurrentSide = (decision, snapshot) => {
  const reference = decision.kalshi;
  if (reference?.referenceSource !== 'cf-brti') return unavailable('official-reference-missing');
  const price = decision.spot;
  const time = decision.quoteTime;
  const receivedAt = decision.receivedAt;
  const cutoff = decision.featureCutoffAt;
  // The legacy recorder could copy the calculation time into the receipt field. An
  // independently captured batch receipt resolves that ambiguity at equal timestamps.
  if (
    !isPrice(price) ||
    price !== reference.referencePrice ||
    time !== reference.referenceAt ||
    !isTime(time) ||
    time % 1000 !== 0 ||
    !isTime(receivedAt) ||
    receivedAt !== reference.referenceReceivedAt ||
    receivedAt < time ||
    receivedAt > cutoff ||
    (receivedAt === time && snapshot?.benchmarkReceivedAt !== receivedAt)
  )
    return unavailable('reference-receipt-unverified');
  if (cutoff - time > 5000) return unavailable('stale-reference');
  const raw = parseDecimalUnits(String(price), 18);
  const target = parseDecimalUnits(String(decision.target), 2);
  if (raw === null || target === null) return unavailable('unsupported-price-precision');
  const halfway = raw % 10n ** 16n === 5n * 10n ** 15n;
  const specification = decision.kalshiMarket.specification;
  const rule = specification?.rounding;
  const verifiedHalfway =
    specification?.version === 'kalshi-market-spec-v1' &&
    specification.marketTicker === decision.kalshiMarket.ticker &&
    specification.outcomeRulesVerified === true &&
    specification.receivedAt <= cutoff &&
    rule?.mode === 'nearest' &&
    rule.decimalPlaces === 2 &&
    ['half-up', 'half-even'].includes(rule?.halfway) &&
    rule.source?.kind === 'official' &&
    rule.source.id === 'kalshi' &&
    isTime(rule.source.retrievedAt) &&
    rule.source.retrievedAt <= specification.receivedAt;
  if (halfway && !verifiedHalfway) return unavailable('undocumented-halfway-rounding');
  const cents = roundDecimalUnits(String(price), 2, halfway ? rule.halfway : 'half-up');
  return {
    available: true,
    call: Number(cents >= target),
    probability: null,
    referenceSource: 'cf-brti',
    referencePrice: price,
    referenceAt: time,
    receivedAt,
  };
};

const getPriceSummary = (mean, low, high) => ({
  mean: isPrice(mean) ? mean : null,
  low: isPrice(low) && isPrice(high) && low <= high ? low : null,
  high: isPrice(low) && isPrice(high) && low <= high ? high : null,
});

const getZeroDrift = (decision, snapshot) => {
  const experiment = decision.researchExperiment;
  const variant = experiment?.variants?.['settlement-only'];
  if (
    !getResearchVariantNames(experiment?.version).includes('settlement-only') ||
    experiment.capturedAt !== decision.featureCutoffAt ||
    experiment.target !== decision.target ||
    experiment.marketTicker !== decision.kalshiMarket.ticker ||
    experiment.expiresAt !== decision.expiresAt ||
    !variant
  )
    return unavailable('variant-not-recorded');
  if (snapshot?.replayStatus !== 'matched')
    return {
      ...unavailable(snapshot?.replayStatus ?? 'input-snapshot-missing'),
      recordedProbability: isProbability(variant.aboveProbability)
        ? variant.aboveProbability
        : null,
      modelVersion: variant.modelVersion ?? null,
      experimentVersion: experiment.version,
    };
  if (
    variant.available !== true ||
    variant.appliedFutures !== false ||
    variant.appliedSpot !== false ||
    !isProbabilityPair(variant.aboveProbability, variant.belowProbability) ||
    !variant.modelVersion ||
    !['cf-brti', 'coinbase-proxy'].includes(variant.referenceSource)
  )
    return unavailable('zero-drift-variant-unavailable');
  return {
    available: true,
    call: asCall(variant.aboveProbability),
    probability: variant.aboveProbability,
    modelVersion: variant.modelVersion,
    experimentVersion: experiment.version,
    referenceSource: variant.referenceSource,
    priceDynamicsSource: decision.kalshi?.priceDynamicsSource ?? null,
    approximate: decision.kalshi?.approximate ?? null,
    basisLogDeviation: variant.basisLogDeviation ?? null,
    ...getPriceSummary(
      variant.expectedSettlementAverage,
      variant.settlementLowerBound,
      variant.settlementUpperBound,
    ),
  };
};

const getAttribution = (decision, snapshot) => {
  if (decision.learning?.applied === true && decision.learning.modelId)
    return { modelUsed: true, status: 'learned-model-applied' };
  if (Array.isArray(snapshot?.activeArtifactIds))
    return {
      modelUsed: false,
      status: snapshot.activeArtifactIds.length
        ? 'incumbent-fallback'
        : 'incumbent-no-active-artifact',
    };
  const knownBaseline =
    decision.learning?.applied === false ||
    decision.researchExperiment?.production?.modelId === null;
  return { modelUsed: knownBaseline ? false : null, status: 'activation-status-unknown' };
};

const getProduction = (decision, snapshot) => {
  if (
    !isProbabilityPair(decision.aboveProbability, decision.belowProbability) ||
    !decision.modelVersion ||
    decision.capturedAt !== decision.featureCutoffAt
  )
    return unavailable('production-not-issued');
  const probability = decision.aboveProbability;
  const modelId = decision.learning?.modelId ?? null;
  const { modelUsed, status } = getAttribution(decision, snapshot);
  const frozen = decision.researchExperiment?.production;
  return {
    available: true,
    probability,
    call: asCall(probability),
    modelVersion: decision.modelVersion,
    modelId,
    modelUsed,
    status,
    referenceSource: decision.kalshi?.referenceSource ?? null,
    appliedSpot: decision.pressure?.applied ?? null,
    appliedFutures: decision.derivatives?.applied ?? null,
    archivedExperimentAgrees: frozen
      ? frozen.aboveProbability === probability &&
        frozen.belowProbability === decision.belowProbability &&
        frozen.modelVersion === decision.modelVersion &&
        frozen.modelId === modelId
      : null,
    ...getPriceSummary(
      modelUsed ? null : decision.kalshi?.expectedSettlementAverage,
      decision.intervalCoverage === 0.8 ? decision.intervalLow : null,
      decision.intervalCoverage === 0.8 ? decision.intervalHigh : null,
    ),
  };
};

const getDecisionsAndLabels = (events, asOf) => {
  const contracts = new Map();
  const decisions = new Map();
  const conflicts = new Set();
  const labels = new Map();
  let invalidEvents = 0;
  for (const event of events) {
    if (!isTime(event?.recordedAt) || event.recordedAt > asOf) continue;
    const market = event.kalshiMarket;
    if (
      !isKalshiContract(market) ||
      market.target !== event.target ||
      market.expiresAt !== event.expiresAt ||
      market.startsAt !== event.windowStartAt ||
      market.outcomeDefinition !== event.outcomeDefinition
    ) {
      invalidEvents++;
      continue;
    }
    const ticker = market.ticker;
    const existing = contracts.get(ticker);
    if (existing && !isSameKalshiContract(existing, market)) conflicts.add(ticker);
    else if (!existing) contracts.set(ticker, market);
    if (event.event === 'decision' && KALSHI_CHECKPOINT_MINUTES.includes(event.checkpointMinutes)) {
      const key = ticker + '@' + event.checkpointMinutes;
      if (!decisions.has(key)) decisions.set(key, []);
      decisions.get(key).push(event);
    }
    if (
      event.event !== 'outcome' ||
      !isVerifiedKalshiOutcome(event.kalshiOutcome, market, event.recordedAt)
    )
      continue;
    const official = event.kalshiOutcome;
    if (
      event.outcome !== official.outcome ||
      event.observedPrice !== official.observedPrice ||
      event.observedAt !== official.observedAt ||
      event.confirmedThrough !== official.confirmedThrough ||
      event.outcomeStatus !== 'observed'
    )
      continue;
    const previous = labels.get(ticker);
    if (
      previous &&
      (previous.price !== official.observedPrice ||
        previous.side !== Number(official.result === 'yes'))
    )
      previous.conflicting = true;
    else if (!previous || (!previous.conflicting && event.recordedAt < previous.recordedAt))
      labels.set(ticker, {
        side: Number(official.result === 'yes'),
        price: official.observedPrice,
        confirmedThrough: official.confirmedThrough,
        recordedAt: event.recordedAt,
        eventId: event.eventId,
        contentHash: event.archiveHash ?? null,
      });
  }
  return { contracts, decisions, labels, conflicts, invalidEvents };
};

const getCaptureExclusion = (decision, events, contractConflict) => {
  if (contractConflict) return 'conflicting-contract';
  if (!decision) return events.length ? 'outside-checkpoint-grace' : 'checkpoint-not-recorded';
  const cutoff = decision.featureCutoffAt;
  if (
    events.some(
      (event) =>
        event !== decision &&
        event.forecastId === decision.forecastId &&
        (event.aboveProbability !== decision.aboveProbability ||
          event.featureCutoffAt !== cutoff ||
          event.modelVersion !== decision.modelVersion),
    )
  )
    return 'conflicting-issued-decision';
  if (
    !isTime(cutoff) ||
    decision.inputStatus !== 'captured' ||
    decision.inputObservedAt !== cutoff ||
    decision.decisionAt !== cutoff ||
    decision.recordedAt < cutoff
  )
    return 'contemporaneous-inputs-unavailable';
  return null;
};

const makeCheckpoint = (market, minutes, events, label, contractConflict, snapshots) => {
  const requestedAt = market.expiresAt - minutes * 60000;
  const candidates = events
    .filter((event) => {
      const at = event.featureCutoffAt ?? event.recordedAt;
      return at >= requestedAt && at <= requestedAt + KALSHI_CHECKPOINT_GRACE_MS;
    })
    .sort(
      (left, right) =>
        (left.featureCutoffAt ?? left.recordedAt) - (right.featureCutoffAt ?? right.recordedAt) ||
        left.recordedAt - right.recordedAt ||
        left.eventId.localeCompare(right.eventId),
    );
  const decision = candidates[0];
  const cutoff = decision?.featureCutoffAt;
  const snapshot = snapshots.get(decision?.eventId);
  const reason = getCaptureExclusion(decision, events, contractConflict);
  const predictions = reason
    ? Object.fromEntries(names.map((name) => [name, unavailable(reason)]))
    : {
        currentSide: getCurrentSide(decision, snapshot),
        zeroDrift: getZeroDrift(decision, snapshot),
        production: getProduction(decision, snapshot),
      };
  let outcomeReason = null;
  if (contractConflict) outcomeReason = 'conflicting-contract';
  else if (!label) outcomeReason = 'official-outcome-missing';
  else if (label.conflicting) outcomeReason = 'conflicting-official-outcomes';
  return {
    ticker: market.ticker,
    windowStartAt: market.startsAt,
    expiresAt: market.expiresAt,
    target: market.target,
    ruleVersion: market.outcomeDefinition,
    checkpointMinutes: minutes,
    requestedAt,
    cutoffAt: cutoff ?? null,
    issueAt: predictions.production.available ? decision.capturedAt : null,
    recordedAt: decision?.recordedAt ?? null,
    latencyMs: isTime(cutoff) ? cutoff - requestedAt : null,
    decisionRecords: events.length,
    inWindowRecords: candidates.length,
    withheldRecords: events.filter((event) => event.decision === 'withheld').length,
    eventId: decision?.eventId ?? null,
    forecastId: decision?.forecastId ?? null,
    eventContentHash: decision?.archiveHash ?? null,
    snapshotHash: snapshot?.contentHash ?? null,
    replayStatus: snapshot?.replayStatus ?? 'input-snapshot-missing',
    reason,
    predictions,
    outcome: outcomeReason ? null : label,
    outcomeReason,
  };
};

const metricNames = [
  'accuracy',
  'brier',
  'logLoss',
  'meanAbsoluteErrorUsd',
  'central80Coverage',
  'central80WidthUsd',
];
const score = (rows, name) => {
  const eligible = rows.filter((row) => row.predictions[name].available);
  const scored = eligible.filter((row) => row.outcome);
  const grouped = new Map();
  for (const row of scored) {
    if (!grouped.has(row.group)) grouped.set(row.group, []);
    grouped.get(row.group).push(row);
  }
  const metricValues = (row) => {
    const { probability, call, mean, low, high } = row.predictions[name];
    const { side, price } = row.outcome;
    const p = Math.min(1 - 1e-6, Math.max(1e-6, probability));
    return {
      accuracy: call === null ? null : Number(call === side),
      brier: probability === null ? null : (probability - side) ** 2,
      logLoss: probability === null ? null : -Math.log(side ? p : 1 - p),
      meanAbsoluteErrorUsd: isPrice(mean) ? Math.abs(mean - price) : null,
      central80Coverage: isPrice(low) ? Number(price >= low && price <= high) : null,
      central80WidthUsd: isPrice(low) ? high - low : null,
    };
  };
  const values = [...grouped.values()].map((group) => group.map(metricValues));
  const metrics = {};
  for (const metric of metricNames) {
    const supported = values
      .map((group) => group.map((row) => row[metric]).filter(Number.isFinite))
      .filter((group) => group.length);
    const observations = supported.flat();
    metrics[metric] = {
      count: observations.length,
      groups: supported.length,
      value: average(observations),
      groupWeighted: average(supported.map(average)),
    };
  }
  const probabilityRows = scored
    .filter((row) => isProbability(row.predictions[name].probability))
    .map((row) => ({
      probability: row.predictions[name].probability,
      outcome: row.outcome.side,
      windowStart: row.windowStartAt,
    }));
  const calibration = probabilityRows.length ? scoreProbabilities(probabilityRows) : null;
  return {
    scheduled: rows.length,
    available: eligible.length,
    scored: scored.length,
    groups: grouped.size,
    unavailability: frequencies(
      rows
        .filter((row) => !row.predictions[name].available)
        .map((row) => row.predictions[name].reason),
    ),
    metrics,
    calibrationBins: calibration?.calibrationBins ?? [],
    expectedCalibrationError: calibration?.expectedCalibrationError ?? null,
  };
};
const scoreAll = (rows) => Object.fromEntries(names.map((name) => [name, score(rows, name)]));
const scoreByFields = (rows, name, fields) => {
  const cohorts = new Map();
  for (const row of rows) {
    const prediction = row.predictions[name];
    if (!prediction.available) continue;
    const identifiers = Object.fromEntries(fields.map((key) => [key, prediction[key] ?? null]));
    const key = JSON.stringify(identifiers);
    if (!cohorts.has(key)) cohorts.set(key, { identifiers, rows: [] });
    cohorts.get(key).rows.push(row);
  }
  return [...cohorts.values()].map((cohort) => ({
    ...cohort.identifiers,
    ...score(cohort.rows, name),
  }));
};

/** Original issued checkpoints and separately verified official labels. No training or activation. */
export const buildSettlementBenchmarks = (
  events,
  { asOf, startAt = 1, endAt = asOf, snapshots = new Map() },
) => {
  if (
    !Array.isArray(events) ||
    !isTime(asOf) ||
    !isTime(startAt) ||
    !isTime(endAt) ||
    startAt > endAt ||
    endAt > asOf
  )
    throw new TypeError(
      'Choose an ordered UTC benchmark window ending at or before the label cutoff.',
    );
  const { contracts, decisions, labels, conflicts, invalidEvents } = getDecisionsAndLabels(
    events,
    asOf,
  );
  const rows = [];
  for (const market of [...contracts.values()].sort(
    (a, b) => a.startsAt - b.startsAt || a.ticker.localeCompare(b.ticker),
  )) {
    for (const minutes of KALSHI_CHECKPOINT_MINUTES) {
      const requestedAt = market.expiresAt - minutes * 60000;
      if (requestedAt < startAt || requestedAt > endAt) continue;
      rows.push(
        makeCheckpoint(
          market,
          minutes,
          decisions.get(market.ticker + '@' + minutes) ?? [],
          labels.get(market.ticker),
          conflicts.has(market.ticker),
          snapshots,
        ),
      );
    }
  }
  const groups = groupOverlappingWindows(rows);
  for (const [index, group] of groups.entries()) {
    for (const row of group.rows) row.group = index;
  }
  const byCheckpoint = KALSHI_CHECKPOINT_MINUTES.map((minutes) => ({
    minutes,
    baselines: scoreAll(rows.filter((row) => row.checkpointMinutes === minutes)),
  }));
  const equalCheckpoint = Object.fromEntries(
    names.map((name) => [
      name,
      Object.fromEntries(
        metricNames.map((metric) => {
          const values = byCheckpoint
            .map((entry) => entry.baselines[name].metrics[metric].groupWeighted)
            .filter(Number.isFinite);
          return [
            metric,
            {
              supportedCheckpoints: values.length,
              mean: values.length === byCheckpoint.length ? average(values) : null,
            },
          ];
        }),
      ),
    ]),
  );
  const paired = [];
  for (const [left, right] of [
    ['currentSide', 'production'],
    ['currentSide', 'zeroDrift'],
    ['zeroDrift', 'production'],
  ]) {
    const common = rows.filter(
      (row) => row.outcome && row.predictions[left].available && row.predictions[right].available,
    );
    const calls = common.filter(
      (row) => row.predictions[left].call !== null && row.predictions[right].call !== null,
    );
    paired.push({
      left,
      right,
      scoredRows: common.length,
      matchedCalls: calls.length,
      leftAccuracy: score(calls, left).metrics.accuracy,
      rightAccuracy: score(calls, right).metrics.accuracy,
      leftMetrics: score(common, left).metrics,
      rightMetrics: score(common, right).metrics,
    });
  }
  const statuses = [
    'learned-model-applied',
    'incumbent-fallback',
    'incumbent-no-active-artifact',
    'activation-status-unknown',
  ];
  return {
    version: 'settlement-checkpoint-benchmarks-v1',
    asOf,
    startAt,
    endAt,
    policy: {
      selection:
        'First logged attempt within the original 0–5000 ms checkpoint grace. All paired predictions use its actual input cutoff.',
      universe:
        'Five scheduled checkpoints per contract identity discovered in archived evidence, filtered by the requested time range.',
      weighting:
        'One weight per overlapping contract group, shared by its scorable rows for each metric. Consecutive groups can remain statistically dependent.',
      probability:
        'Issued YES probability. Exact 0.5 is a directional abstention. Log loss clips to [0.000001,0.999999].',
      reference:
        'Fresh official BRTI at most 5000 ms old with a verified receipt, nearest-cent comparison and YES on equality.',
      interval:
        'Central 80% settlement-average interval coverage and width in USD. Calibration bins are row-weighted.',
    },
    counts: {
      observedContracts: new Set(rows.map((row) => row.ticker)).size,
      scheduled: rows.length,
      captured: rows.filter((row) => !row.reason).length,
      issued: rows.filter((row) => row.predictions.production.available).length,
      labeled: rows.filter((row) => row.outcome).length,
      overlappingContractGroups: groups.length,
      invalidEvents,
      captureExclusions: frequencies(rows.filter((row) => row.reason).map((row) => row.reason)),
      labelExclusions: frequencies(
        rows.filter((row) => row.outcomeReason).map((row) => row.outcomeReason),
      ),
    },
    byCheckpoint,
    equalCheckpoint,
    pooled: scoreAll(rows),
    paired,
    bySourceAndVersion: {
      production: scoreByFields(rows, 'production', ['referenceSource', 'modelVersion', 'status']),
      zeroDrift: scoreByFields(rows, 'zeroDrift', [
        'referenceSource',
        'priceDynamicsSource',
        'modelVersion',
        'experimentVersion',
      ]),
    },
    byProductionStatus: Object.fromEntries(
      statuses.map((status) => [
        status,
        score(
          rows.filter((row) => row.predictions.production.status === status),
          'production',
        ),
      ]),
    ),
    rows,
  };
};
