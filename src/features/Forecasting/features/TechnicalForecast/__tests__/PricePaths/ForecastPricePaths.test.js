import { createChartForecastTracker } from '../../utils/chartForecast.utils';
import { createTechnicalStructureTracker } from '../../utils/technicalStructure.utils';
import {
  createPricePathForecast,
  getPricePathHorizon,
  samplePricePath,
} from '../../utils/pricePaths.utils';

const minute = 60_000;
const start = Date.UTC(2026, 0, 1, 12);
const candles = (count, side = 1) =>
  Array.from({ length: count }, (_, i) => {
    const close = 1000 + (side * i) / 4;
    return {
      time: start + i * minute,
      open: close - side / 8,
      high: close + 1,
      low: close - 1,
      close,
      volume: 5,
    };
  });
const observe = (rows, late = 250) => {
  const tracker = createChartForecastTracker();
  const asOf = rows.at(-1).time + minute + late;
  const issue = tracker.observe({
    asOf,
    candles: rows,
    candlesAvailableAt: asOf,
    sourceId: 'coinbase-btc-usd',
  });
  const structure = createTechnicalStructureTracker().observe(tracker.getObservedPrices());
  return { issue, structure };
};

it('derives all durations and both envelopes from the same issued path family, including a partial second', () => {
  const { issue, structure } = observe(candles(120));
  const original = JSON.stringify({ issue, structure });
  const whole = createPricePathForecast(issue, structure);
  const requested = createPricePathForecast(issue, structure, { remainingMs: 603375 });
  expect(requested).toMatchObject({
    id: whole.id,
    paths: whole.paths,
    primaryPathId: whole.primaryPathId,
    status: 'available',
    calibrationStatus: 'unvalidated',
    resolutionMs: minute,
    frameIntervalSeconds: 60,
  });
  expect(requested.remaining).toEqual(getPricePathHorizon(whole, 603375));
  expect(whole.horizons.map((row) => row.horizonSeconds)).toEqual([30, 60, 180, 300, 600, 900]);
  expect(whole.horizons[0]).toMatchObject({
    reason: 'horizon_below_observed_resolution',
    expectedPrice: null,
  });
  expect(requested.remaining.horizonSeconds).toBe(603.375);
  const primary = requested.paths.find((row) => row.id === requested.primaryPathId);
  expect(primary.direction).toBe('bullish');
  for (const horizon of requested.horizons.filter((row) => row.status === 'issued')) {
    expect(horizon.expectedPrice).toBe(samplePricePath(primary, horizon.elapsedMs));
    expect(horizon.expectedDisplacement).toBe(horizon.expectedPrice - issue.anchor.price);
    expect(horizon.scenarios).toHaveLength(whole.paths.length);
    const prefix = whole.paths.flatMap((path) =>
      path.points.filter((p) => p.elapsedMs <= horizon.elapsedMs).map((p) => p.price),
    );
    const endpoints = whole.paths.map((path) => samplePricePath(path, horizon.elapsedMs));
    expect(horizon.terminalRange).toMatchObject({
      lower: Math.min(...endpoints),
      upper: Math.max(...endpoints),
      nominalCoverage: null,
    });
    expect(horizon.range).toMatchObject({
      lower: Math.min(...endpoints, ...prefix),
      upper: Math.max(...endpoints, ...prefix),
      nominalCoverage: null,
    });
  }
  expect(getPricePathHorizon(whole, 900001)).toMatchObject({
    reason: 'horizon_outside_path_domain',
  });
  expect(samplePricePath(primary, -1)).toBeNull();
  expect(samplePricePath(primary, 900001)).toBeNull();
  for (const path of requested.paths) {
    expect(path.points[0]).toEqual({ elapsedMs: 0, price: issue.anchor.price });
    expect(path.points.at(-1).elapsedMs).toBe(900000);
    expect(
      path.points.every(
        (p, i) => p.price > 0 && (!i || p.elapsedMs > path.points[i - 1].elapsedMs),
      ),
    ).toBe(true);
    expect(path.probability).toBeNull();
  }
  expect(Object.isFrozen(requested.paths[0].points[0])).toBe(true);
  expect(JSON.stringify({ issue, structure })).toBe(original);
});

it('mirrors trend direction and binds reachable breakthroughs and failed breaks to observed boundaries', () => {
  for (const side of [1, -1]) {
    const { issue, structure } = observe(candles(120, side));
    const pathIssue = createPricePathForecast(issue, structure);
    const direction = side === 1 ? 'bullish' : 'bearish';
    expect(pathIssue.paths.find((path) => path.id === pathIssue.primaryPathId).direction).toBe(
      direction,
    );
    const role = side === 1 ? 'resistance' : 'support';
    const level = pathIssue.boundaries.find((boundary) => boundary.role === role);
    const scenario = (kind) => pathIssue.paths.find((path) => path.kind === kind);
    const breach = scenario(side === 1 ? 'breakout' : 'breakdown');
    const recover = scenario(side === 1 ? 'false_breakout' : 'failed_breakdown');
    expect(breach.evidenceIds).toContain(level.id);
    expect(recover.evidenceIds).toContain(level.id);
    expect(
      recover.points.some((p) => (side === 1 ? p.price > level.upper : p.price < level.lower)),
    ).toBe(true);
    expect(side * (breach.points.at(-1).price - recover.points.at(-1).price)).toBeGreaterThan(0);
    expect(pathIssue.uncertainty.sampleSupport).toBeNull();
  }
});

it('requires a current reaction before a strong nearby boundary can select a rejection path', () => {
  const { issue, structure } = observe(candles(45));
  const frame = structure.timeframes.find((entry) => entry.intervalSeconds === 60);
  const price = issue.anchor.price;
  const zone = {
    id: 'range-ceiling',
    classification: 'resistance',
    currentRole: 'resistance',
    entityVersion: 1,
    confirmationStatus: 'confirmed',
    source: { ...structure.series, provenance: structure.provenance, intervalSeconds: 60 },
    lower: price + 0.25,
    upper: price + 0.5,
    atr: 2,
    versionIssuedAt: structure.decisionAt,
    latestObservationAt: structure.decisionAt,
    expiresAt: structure.decisionAt + minute,
    strength: {
      assessment: 'repeated_rejection',
      independentTouches: 4,
      score: 85,
      strengthening: [],
      deterioration: [],
    },
  };
  const rejection = {
    type: 'rejection',
    zoneId: zone.id,
    side: zone.currentRole,
    barEndAt: frame.endAt,
    observedAt: frame.availableAt,
  };
  const chart = {
    ...issue,
    forecasts: issue.forecasts.map((row) => ({
      ...row,
      outlook: 'bullish',
      projectionStrength: 'provisional',
      confirmationStatus: 'unconfirmed',
    })),
  };
  const assess = (level, zoneEvents) =>
    createPricePathForecast(chart, {
      ...structure,
      timeframes: [
        {
          ...frame,
          formations: [],
          levels: { ...frame.levels, zones: [level], zoneEvents },
        },
      ],
    });
  const preferred = (forecast) =>
    forecast.paths.find((path) => path.id === forecast.primaryPathId)?.kind;
  expect(preferred(assess(zone, []))).toBe('trend_up');
  expect(preferred(assess(zone, [rejection]))).toBe('rejection_up');
  expect(preferred(assess({ ...zone, confirmationStatus: 'provisional' }, [rejection]))).toBe(
    'trend_up',
  );
  const contested = assess({ ...zone, currentRole: null, classification: 'contested' }, [
    rejection,
  ]);
  expect(contested.primaryPathId).toBeNull();
  expect(contested.boundaries.every((level) => level.kind === 'observed_range_edge')).toBe(true);
  const later = assess(
    {
      ...zone,
      currentRole: null,
      classification: 'contested',
      versionIssuedAt: issue.decisionAt + 1,
    },
    [],
  );
  expect(preferred(later)).toBe('trend_up');
  const invalid = assess({ ...zone, currentRole: null, classification: 'invalidated' }, [
    rejection,
  ]);
  expect(preferred(invalid)).toBe('trend_up');
});

it('rejects unavailable, future and mismatched observations and preserves the original receipt prefix', () => {
  const rows = candles(60);
  const { issue, structure } = observe(rows);
  const initial = createPricePathForecast(issue, structure);
  expect(createPricePathForecast(issue, null)).toMatchObject({ status: 'unavailable', paths: [] });
  expect(
    createPricePathForecast(issue, { ...structure, decisionAt: issue.decisionAt + 1 }),
  ).toMatchObject({ reason: 'missing_compatible_structure' });
  expect(
    createPricePathForecast(issue, { ...structure, provenance: 'synthetic-fixture' }).status,
  ).toBe('unavailable');
  expect(
    createPricePathForecast(issue, {
      ...structure,
      series: { ...structure.series, sourceId: 'other-market' },
    }).status,
  ).toBe('unavailable');
  expect(
    createPricePathForecast(
      { ...issue, anchor: { ...issue.anchor, availableAt: issue.decisionAt + 1 } },
      structure,
    ).anchor,
  ).toBeNull();
  const flat = observe(rows.map((p) => ({ ...p, open: 100, high: 100, low: 100, close: 100 })));
  expect(createPricePathForecast(flat.issue, flat.structure)).toMatchObject({
    reason: 'unavailable_movement_scale',
    paths: [],
  });
  const less = observe(rows.slice(0, 4));
  expect(createPricePathForecast(less.issue, less.structure)).toMatchObject({
    reason: 'insufficient_contiguous_price_history',
  });
  const post = observe([
    ...rows,
    ...candles(61)
      .slice(60)
      .map((p) => ({ ...p, high: 2 * p.high })),
  ]);
  const originalBytes = JSON.stringify(initial);
  expect(createPricePathForecast(post.issue, post.structure).id).not.toBe(initial.id);
  expect(JSON.stringify(createPricePathForecast(issue, structure))).toBe(originalBytes);
});

it('keeps the path independent of contract terms, order flow and separately trained terminal prices', () => {
  const { issue, structure } = observe(candles(120));
  const original = createPricePathForecast(issue, structure);
  const trained = {
    ...issue,
    contractTarget: 2500,
    position: 'DOWN',
    marketPressure: 1,
    forecasts: issue.forecasts.map((row) => ({
      ...row,
      mode: 'trained',
      outlook: 'bearish',
      modelEvidence: { chartOutlook: row.outlook },
      expectedPrice: 20,
      expectedDisplacement: -980,
      directionalProbability: 0.99,
    })),
  };
  expect(createPricePathForecast(trained, structure)).toEqual(original);
});

it('marks unresolved directional evidence explicitly while retaining scenario risks', () => {
  const { issue, structure } = observe(candles(120));
  const contested = {
    ...issue,
    forecasts: issue.forecasts.map((row) => ({
      ...row,
      outlook: 'uncertain',
      confirmationStatus: 'contradicted',
    })),
  };
  const forecast = createPricePathForecast(contested, structure);
  expect(forecast).toMatchObject({ status: 'available', primaryPathId: null });
  expect(getPricePathHorizon(forecast, 0)).toMatchObject({
    status: 'issued',
    expectedPrice: issue.anchor.price,
    expectedDisplacement: 0,
  });
  const horizon = getPricePathHorizon(forecast, 600000);
  expect(horizon).toMatchObject({
    status: 'uncertain',
    expectedPrice: null,
    range: { nominalCoverage: null },
    probability: null,
  });
  expect(horizon.scenarios.length).toBeGreaterThan(1);
});

it('retains the version and price geometry of the selected formation and both persistent zones', () => {
  const waves = candles(120).map((row, i) => {
    const close = 100 + 3 * Math.sin((i * Math.PI) / 4);
    return { ...row, close, open: close + 0.2, low: close - 1, high: close + 1 };
  });
  const { issue, structure } = observe(waves);
  const forecast = createPricePathForecast(issue, structure);
  expect(forecast.boundaries).toHaveLength(2);
  const selectedId = forecast.boundaries[0].id;
  const modified = JSON.parse(JSON.stringify(structure));
  for (const frame of modified.timeframes) {
    const level = frame.levels.zones.find((row) => row.id === selectedId);
    if (level) level.expiresAt = issue.decisionAt + 500;
  }
  expect(
    createPricePathForecast(
      { ...issue, decisionAt: issue.decisionAt + 1000 },
      modified,
    ).boundaries.some((boundary) => boundary.id === selectedId),
  ).toBe(false);
  for (const level of forecast.boundaries) {
    const frame = structure.timeframes.find((f) => f.intervalSeconds === level.intervalSeconds);
    const original = frame.levels.zones.find((zone) => zone.id === level.id);
    expect(level).toMatchObject({
      kind: 'zone',
      version: original.entityVersion,
      lower: original.lower,
      upper: original.upper,
      availableAt: original.versionIssuedAt,
      distinctTests: original.strength.independentTouches,
      confirmationStatus: original.confirmationStatus,
      strengthScore: original.strength.score,
    });
  }
  const selected = forecast.evidence.formation;
  const working = structure.timeframes.find(
    (frame) => frame.intervalSeconds === forecast.frameIntervalSeconds,
  );
  const pattern = working.formations.find((row) => row.id === selected.id);
  expect(selected).toMatchObject({
    type: 'double-top',
    lower: pattern.levels.lower,
    upper: pattern.levels.upper,
    version: pattern.version,
    objective: pattern.objectives.bearish,
  });
  expect(forecast.paths.find((path) => path.kind === 'trend_down')).toMatchObject({
    evidenceIds: [pattern.id],
    objective: pattern.objectives.bearish,
  });
});

it('rejects a foreign issue even if its structure carries the same foreign series', () => {
  const { issue, structure } = observe(candles(120));
  const foreign = { ...issue.series, sourceId: 'foreign-venue' };
  const projected = createPricePathForecast(
    { ...issue, series: foreign },
    { ...structure, series: foreign },
  );
  expect(projected).toMatchObject({ status: 'unavailable', anchor: null, series: null, paths: [] });
  expect(
    createPricePathForecast(
      { ...issue, anchor: { ...issue.anchor, sourceId: 'foreign-venue' } },
      structure,
    ),
  ).toMatchObject({ status: 'unavailable', anchor: null, paths: [] });
});
