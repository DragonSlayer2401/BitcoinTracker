import { isCoinbaseMinuteSeries } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { freezeEvidence } from './chartPatterns.utils.js';
import { ZONE_PREDICTION } from '../zoneDetection.config.js';
import { getPricePathEvidence } from './pricePathEvidence.utils.js';

const version = 'technical-price-paths-v1';
const horizonsMs = [30_000, 60_000, 180_000, 300_000, 600_000, 900_000];
const durationMs = horizonsMs.at(-1);
const directionOf = (sign) => (sign > 0 ? 'bullish' : sign < 0 ? 'bearish' : 'neutral');
const signOf = (direction) => (direction === 'bullish' ? 1 : direction === 'bearish' ? -1 : 0);
const positive = (value) => Number.isFinite(value) && value > 0;

// A compact content fingerprint distinguishes independent observers that saw
// different evidence at the same wall-clock time. It is an identity, not a seal.
const fingerprint = (values) => {
  let hash = 0xcbf29ce484222325n;
  const text = JSON.stringify(values);
  for (let i = 0; i < text.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
};

// Consume a single cumulative absolute log-distance budget along the route.
// Far-away levels remain unreached when its fifteen-minute budget runs out.
// Prefixes share the same knots for every downstream horizon and contract.
const buildPoints = (anchor, goals, budget) => {
  if (!positive(budget) || !goals.every(positive)) return null;
  let prior = anchor;
  let total = 0;
  const legs = [];
  const times = new Set([0, ...horizonsMs]);
  for (const goal of goals) {
    if (goal === prior) continue;
    const delta = Math.log(goal / prior);
    if (!Number.isFinite(delta)) return null;
    if (delta === 0) continue;
    const length = Math.abs(delta);
    legs.push({ from: prior, to: goal, start: total, length, direction: Math.sign(delta) });
    total += length;
    // Record reversals and retests even when they occur between standard horizons.
    const time = Math.round(durationMs * (total / budget) ** 2);
    if (time > 0 && time < durationMs) times.add(time);
    prior = goal;
  }
  const points = [...times]
    .sort((a, b) => a - b)
    .map((elapsedMs) => {
      if (!elapsedMs) return { elapsedMs, price: anchor };
      const distance = budget * Math.sqrt(elapsedMs / durationMs);
      const leg = legs.find((part) => distance < part.start + part.length);
      let price = goals.at(-1) ?? anchor;
      if (leg) {
        price = leg.from * Math.exp(leg.direction * (distance - leg.start));
        // At an integer-ms knot preserve the actual tested price exactly.
        if (Math.round(durationMs * ((leg.start + leg.length) / budget) ** 2) === elapsedMs)
          price = leg.to;
        else if (Math.round(durationMs * (leg.start / budget) ** 2) === elapsedMs) price = leg.from;
      }
      return { elapsedMs, price };
    });
  if (!points.every((point) => positive(point.price))) return null;
  const objectiveElapsedMs =
    total > budget
      ? null
      : total === 0
        ? 0
        : Math.max(1, Math.round(durationMs * (total / budget) ** 2));
  return { points, objectiveElapsedMs };
};

/** Linear interpolation of one frozen scenario. No extrapolation beyond its knots. */
export const samplePricePath = (path, elapsedMs) => {
  const points = path?.points;
  if (
    !Number.isFinite(elapsedMs) ||
    !points?.length ||
    elapsedMs < points[0].elapsedMs ||
    elapsedMs > points.at(-1).elapsedMs
  )
    return null;
  const end = points.findIndex((point) => point.elapsedMs >= elapsedMs);
  const right = points[end];
  if (right.elapsedMs === elapsedMs) return right.price;
  const left = points[end - 1];
  return (
    left.price +
    (right.price - left.price) * ((elapsedMs - left.elapsedMs) / (right.elapsedMs - left.elapsedMs))
  );
};

const buildScenarios = (anchor, evidence) => {
  const {
    observedRange: range,
    formation,
    boundaries,
    scale,
    frameIntervalSeconds,
    regime,
    descriptors,
  } = evidence;
  const barLogScale = Math.log1p(scale / anchor);
  const budget = barLogScale * Math.sqrt(durationMs / (frameIntervalSeconds * 1000));
  const center = range.lower / 2 + range.upper / 2;
  const paths = [];
  const add = (kind, side, goals, invalidation, refs = [], pace = 1) => {
    const route = buildPoints(anchor, goals, budget * pace);
    if (!route) return;
    paths.push({
      id: kind,
      kind,
      direction: directionOf(side),
      ...route,
      objective: goals.at(-1),
      invalidation,
      evidenceIds: refs,
      objectiveReached: route.objectiveElapsedMs !== null,
      probability: null,
    });
  };
  const insideRange = anchor >= range.lower && anchor <= range.upper;
  const rangeKind = insideRange ? 'range_reversion' : 'return_to_range';
  add(rangeKind, Math.sign(center - anchor), [center], null);
  for (const side of [-1, 1]) {
    const up = side === 1;
    const boundary = boundaries[up ? 1 : 0];
    const opposite = boundaries[up ? 0 : 1];
    const near = up ? boundary.lower : boundary.upper;
    const far = up ? boundary.upper : boundary.lower;
    const protectedPrice = up ? opposite.lower : opposite.upper;
    const oppositeRangeEdge = up ? range.lower : range.upper;
    const direction = directionOf(side);
    const suffix = up ? 'up' : 'down';
    const objective = formation?.direction === direction ? formation.objective : null;
    const trendTarget = objective ?? anchor * Math.exp(side * budget);
    add('trend_' + suffix, side, [trendTarget], protectedPrice, objective ? [formation.id] : []);
    if ((far - anchor) * side < 0) continue;
    const outside = far * Math.exp(side * barLogScale);
    const restored = near * Math.exp(-side * barLogScale);
    const pullback = (far + near) / 2;
    const extension =
      objective && (objective - outside) * side > 0 ? objective : outside * Math.exp(side * budget);
    const refs = [boundary.id];
    if (extension === objective) refs.push(formation.id);
    // A measured weakening boundary or aligned compression can release faster
    // than an established rejection. This tempo is a heuristic assumption.
    const pace =
      boundary.strength === 'deteriorating'
        ? 1 + 0.25 * (boundary.relevance ?? 0)
        : 1 - 0.2 * (boundary.relevance ?? 0);
    const contact = (near - anchor) * side > 0 ? near : anchor;
    const retreat = (contact - center) * side > 0 ? center : oppositeRangeEdge;
    add('rejection_' + suffix, -side, [contact, retreat], outside, [boundary.id]);
    add(up ? 'breakout' : 'breakdown', side, [outside, extension], near, refs, pace);
    add(
      up ? 'breakout_retest' : 'breakdown_retest',
      side,
      [outside, pullback, extension],
      restored,
      refs,
      pace,
    );
    add(
      up ? 'false_breakout' : 'failed_breakdown',
      -side,
      [outside, restored, retreat],
      outside,
      [boundary.id],
      pace,
    );
    if (signOf(regime) === side || descriptors.includes('exhaustion')) {
      add('reversal_after_' + suffix, -side, [contact, oppositeRangeEdge], outside, [
        boundary.id,
        opposite.id,
      ]);
    }
  }
  return { paths, rangeKind, barLogScale, budget };
};

const choosePrimary = (evidence, paths, rangeKind, price) => {
  const { formation, regime, outlook, descriptors, confirmation, projectionStrength, boundaries } =
    evidence;
  const chartSide = signOf(outlook);
  const regimeSide = signOf(regime);
  if (
    evidence.contestedLevelNearby ||
    formation?.competing ||
    confirmation === 'contradicted' ||
    (formation?.state === 'confirmed' && chartSide && signOf(formation.direction) !== chartSide)
  )
    return null;
  const side =
    formation?.state === 'confirmed'
      ? signOf(formation.direction)
      : chartSide || regimeSide || signOf(formation?.direction);
  if (regimeSide && chartSide && regimeSide !== chartSide && !formation) return null;
  if (!side) return regime === 'neutral' || outlook === 'neutral' ? rangeKind : null;
  const up = side > 0;
  const boundary = boundaries[up ? 1 : 0];
  const edge = up ? boundary.lower : boundary.upper;
  const near = Math.abs(edge - price) <= evidence.scale;
  const suffix = up ? 'up' : 'down';
  const exists = (id) => paths.some((path) => path.id === id);
  const reversal = 'reversal_after_' + suffix;
  if (
    near &&
    descriptors.includes('possible-reversal') &&
    descriptors.includes('exhaustion') &&
    exists(reversal)
  )
    return reversal;
  if (
    near &&
    ['rejection', 'repeated-rejection', 'failed-breakout', 'failed-breakdown', 'retest'].includes(
      boundary.reaction,
    ) &&
    boundary.confirmationStatus === 'confirmed' &&
    boundary.relevance >= ZONE_PREDICTION.minimumReversalWeight &&
    projectionStrength !== 'supported' &&
    exists('rejection_' + suffix)
  )
    return 'rejection_' + suffix;
  if (
    projectionStrength === 'contested' &&
    (outlook === 'uncertain' || signOf(evidence.parentRegime) === -side)
  )
    return null;
  const breakout = up ? 'breakout' : 'breakdown';
  if (
    near &&
    (descriptors.includes(breakout) ||
      (descriptors.includes('compression') &&
        chartSide === side &&
        confirmation === 'supported')) &&
    exists(breakout)
  )
    return breakout;
  return 'trend_' + suffix;
};

export const getPricePathHorizon = (forecast, elapsedMs) => {
  const invalid = !Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > durationMs;
  const reason = invalid
    ? 'horizon_outside_path_domain'
    : forecast?.status !== 'available'
      ? (forecast?.reason ?? 'unavailable_paths')
      : elapsedMs > 0 && elapsedMs < forecast.resolutionMs
        ? 'horizon_below_observed_resolution'
        : null;
  const horizon = {
    elapsedMs,
    horizonSeconds: invalid ? null : elapsedMs / 1000,
    status: 'unavailable',
    reason,
    primaryPathId: forecast?.primaryPathId ?? null,
    expectedPrice: null,
    expectedDisplacement: null,
    outlook: 'uncertain',
    method: 'heuristic',
    objective: null,
    invalidation: null,
    objectiveElapsedMs: null,
    range: null,
    terminalRange: null,
    scenarios: [],
    probability: null,
  };
  if (reason) return horizon;
  const scenarios = forecast.paths.map((path) => ({
    id: path.id,
    price: samplePricePath(path, elapsedMs),
  }));
  const prices = scenarios.map((entry) => entry.price);
  const visited = forecast.paths.flatMap((path) =>
    path.points.filter((p) => p.elapsedMs < elapsedMs).map((p) => p.price),
  );
  const primary = forecast.paths.find((path) => path.id === forecast.primaryPathId);
  const expectedPrice =
    elapsedMs === 0
      ? forecast.anchor.price
      : (scenarios.find((scenario) => scenario.id === forecast.primaryPathId)?.price ?? null);
  return {
    ...horizon,
    status: expectedPrice === null ? 'uncertain' : 'issued',
    reason: expectedPrice === null ? 'conflicting_or_unresolved_direction' : null,
    expectedPrice,
    expectedDisplacement: expectedPrice === null ? null : expectedPrice - forecast.anchor.price,
    objective: primary?.objective ?? null,
    invalidation: primary?.invalidation ?? null,
    objectiveElapsedMs:
      primary?.objectiveElapsedMs != null && primary.objectiveElapsedMs <= elapsedMs
        ? primary.objectiveElapsedMs
        : null,
    outlook:
      expectedPrice === null
        ? 'uncertain'
        : directionOf(Math.sign(expectedPrice - forecast.anchor.price)),
    range: {
      kind: 'scenario_excursion_envelope',
      lower: Math.min(...visited, ...prices),
      upper: Math.max(...visited, ...prices),
      nominalCoverage: null,
    },
    terminalRange: {
      kind: 'scenario_endpoint_envelope',
      lower: Math.min(...prices),
      upper: Math.max(...prices),
      nominalCoverage: null,
    },
    scenarios,
  };
};

/** Build one independent, joint fifteen-minute path issue from receipt-dated price evidence.
 * @param {any} issue @param {any} structure @param {{remainingMs?:number}} [options] */
export const createPricePathForecast = (issue, structure, { remainingMs } = {}) => {
  const evidence = getPricePathEvidence(issue, structure);
  const anchor = ['invalid_price_issue', 'missing_price_anchor', 'stale_price_anchor'].includes(
    evidence.reason,
  )
    ? null
    : issue?.anchor;
  const series = isCoinbaseMinuteSeries(issue?.series) ? issue.series : null;
  const base = {
    schemaVersion: version,
    decisionAt: issue?.decisionAt ?? null,
    provenance: issue?.provenance ?? null,
    series: series
      ? {
          sourceId: series.sourceId,
          instrument: series.instrument,
          currency: series.currency,
          construction: series.construction,
        }
      : null,
    anchor: anchor
      ? { price: anchor.price, eventAt: anchor.eventAt, availableAt: anchor.availableAt }
      : null,
    durationMs,
    method: 'heuristic',
    calibrationStatus: 'unvalidated',
    probability: null,
    paths: [],
    id: null,
    primaryPathId: null,
    boundaries: [],
    observedRange: null,
    resolutionMs: null,
    frameIntervalSeconds: null,
    structureAt: null,
    evidence: null,
    uncertainty: null,
    reason: evidence.reason,
    status: 'unavailable',
  };
  let forecast = { ...base };
  if (!evidence.reason) {
    const { paths, rangeKind, budget, barLogScale } = buildScenarios(anchor.price, evidence);
    if (
      positive(budget) &&
      paths.length >= 2 &&
      paths.some((path) => path.points.some((p) => p.price !== anchor.price))
    ) {
      const primary = choosePrimary(evidence, paths, rangeKind, anchor.price);
      const id =
        version +
        '/' +
        issue.series.sourceId +
        '/' +
        issue.decisionAt +
        '/' +
        fingerprint([base.provenance, base.anchor, structure.decisionAt, evidence, paths, primary]);
      const issuedPaths = paths.map((path) => ({ ...path, id: id + '#' + path.kind }));
      const primaryPathId = issuedPaths.find((path) => path.kind === primary)?.id ?? null;
      forecast = {
        ...base,
        status: 'available',
        reason: null,
        id,
        primaryPathId,
        paths: issuedPaths,
        observedRange: evidence.observedRange,
        boundaries: evidence.boundaries,
        resolutionMs: evidence.resolutionMs,
        frameIntervalSeconds: evidence.frameIntervalSeconds,
        structureAt: structure.decisionAt,
        evidence,
        uncertainty: {
          method: 'unweighted_scenarios',
          nominalCoverage: null,
          barLogScale,
          totalLogDistanceBudget: budget,
          timing: 'piecewise_linear_between_knots',
          movementClock: 'square_root_elapsed_time',
          sampleSupport: null,
          limitation: 'no_validated_joint_path_model',
        },
      };
    } else forecast.reason = 'unrepresentable_movement_scale';
  }
  const durations = [...horizonsMs];
  if (
    Number.isSafeInteger(remainingMs) &&
    remainingMs >= 0 &&
    remainingMs <= durationMs &&
    !durations.includes(remainingMs)
  )
    durations.push(remainingMs);
  const horizons = durations
    .sort((a, b) => a - b)
    .map((duration) => getPricePathHorizon(forecast, duration));
  const remaining =
    remainingMs === undefined
      ? null
      : (horizons.find((item) => item.elapsedMs === remainingMs) ??
        getPricePathHorizon(forecast, remainingMs));
  return freezeEvidence({ ...forecast, horizons, remaining });
};
