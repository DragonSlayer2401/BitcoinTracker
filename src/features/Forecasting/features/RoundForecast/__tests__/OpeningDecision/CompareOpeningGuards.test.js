import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import {
  createOpeningGuardComparison,
  createNextRoundTechnical,
  matchesOpeningGuardIncumbent,
} from '../../utils/nextRoundTrend.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketStart } from '../helpers/openingFixtures';
import { SUPPORT_OPENING_VERSION } from '../../utils/openingModel.config';

const round = getOpeningRound(marketStart);
const cutoff = round.startsAt - 60_000;
const midpoint = 50_000;
const prepare = (previous, latest, chartOptions = {}, decisionAt = cutoff, lastEndAt = cutoff) => {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = midpoint + (i === 59 ? latest : i >= 50 ? previous : 5);
    return {
      time: lastEndAt - (60 - i) * 60_000,
      open: close,
      high: i === 39 ? midpoint + 100 : close + 2,
      low: i === 39 ? midpoint - 100 : close - 2,
      close,
      volume: 5,
    };
  });
  const chart = createLiveChartSession({ captureTrendPrices: true });
  const sample = chart({
    now: decisionAt,
    marketData: { candles, candlesAvailableAt: decisionAt },
  });
  const forecasts = sample.issue.forecasts.map((entry) => ({
    ...entry,
    mode: chartOptions.mode ?? 'heuristic',
    outlook: 'neutral',
    confirmationStatus: 'unconfirmed',
    status: chartOptions.mode ? 'issued' : 'uncertain',
    expectedPrice:
      entry.horizonSeconds === 900
        ? (chartOptions.endpoint ?? null)
        : (chartOptions.projectedOpen ?? null),
    uncertainty: { horizonLogScale: chartOptions.scale ?? 0.004 },
  }));
  // Isolate the existing model's neutral-range scenario from formation and
  // zone selection. All candle prices, timestamps and movement scales are real fixture outputs.
  const structure = {
    ...sample.structure,
    timeframes: sample.structure.timeframes.map((frame) => ({
      ...frame,
      formations: [],
      levels: { ...frame.levels, zones: [] },
      regime: { ...frame.regime, direction: 'neutral' },
    })),
  };
  return {
    sample: { ...sample, structure, issue: { ...sample.issue, forecasts } },
    prices: chart.getObservedPrices(),
  };
};

const compare = ({ sample, prices }) => {
  const pair = createOpeningGuardComparison(round, sample, sample.structure, prices);
  const live = createNextRoundTechnical(round, sample, sample.structure, prices);
  expect(matchesOpeningGuardIncumbent(pair, live)).toBe(true);
  expect(pair.incumbent).toMatchObject({
    side: live.trend.side,
    rule: live.trend.method,
    anchor: live.anchor,
  });
  expect(Object.isFrozen(pair.combined)).toBe(true);
  return pair;
};

it.each([
  [-20, -30, false, 'DOWN', 'observed_price_trend'],
  [-30, -20, true, 'UP', 'primary_path_trend'],
])(
  'tests the projected UP correction using only pre-open observed closes %s and %s',
  (previous, latest, accepted, side, rule) => {
    const { sample, prices } = prepare(previous, latest);
    const pair = compare({ sample, prices });
    expect(pair.incumbent).toMatchObject({ side: 'UP', rule: 'primary_path_trend' });
    expect(pair.observedSupport).toMatchObject({
      side,
      rule,
      modelVersion: SUPPORT_OPENING_VERSION,
      observedSupport: {
        accepted,
        closes: [
          { close: midpoint + previous, endAt: cutoff - 60_000, availableAt: cutoff },
          { close: midpoint + latest, endAt: cutoff, availableAt: cutoff },
        ],
      },
    });
    const promoted = createNextRoundTechnical(
      round,
      sample,
      sample.structure,
      prices,
      undefined,
      SUPPORT_OPENING_VERSION,
    );
    expect(promoted.trend).toMatchObject({ method: rule, side });
    expect(matchesOpeningGuardIncumbent(pair, promoted)).toBe(true);
  },
);

it.each([
  [20, 30, 'moving_away', 'UP', 'observed_price_trend'],
  [30, 20, 'approaching_midpoint', 'DOWN', 'primary_path_trend'],
  [30, 30, 'flat_closes', 'UP', 'observed_price_trend'],
  [-30, -20, 'approaching_midpoint', 'UP', 'primary_path_trend'],
])(
  'checks completed closes moving from midpoint + %s to midpoint + %s before using reversion',
  (previous, latest, reason, side, rule) => {
    const pair = compare(prepare(previous, latest));
    expect(pair.incumbent.rule).toBe('primary_path_trend');
    expect(pair.midpointOnly).toMatchObject({
      side,
      rule,
      midpoint: {
        reason,
        midpoint,
        scenario: 'range_reversion',
        closes: [
          { close: midpoint + previous, endAt: cutoff - 60_000, availableAt: cutoff },
          { close: midpoint + latest, endAt: cutoff, availableAt: cutoff },
        ],
      },
    });
    expect(pair.combined.rule).toBe(rule);
  },
);

it('uses both completed minutes during the feed grace period immediately after a UTC boundary', () => {
  const pair = compare(prepare(30, 20, {}, cutoff + 15, cutoff - 60_000));
  expect(pair.midpointOnly).toMatchObject({
    rule: 'primary_path_trend',
    side: 'DOWN',
    midpoint: {
      reason: 'approaching_midpoint',
      closes: [
        { close: midpoint + 30, endAt: cutoff - 120_000 },
        { close: midpoint + 20, endAt: cutoff - 60_000 },
      ],
    },
  });
});

it('requires the same incumbent prices and receipts even if the saved side and rule agree', () => {
  const { sample, prices } = prepare(30, 20);
  const projected = createNextRoundTechnical(round, sample, sample.structure, prices);
  const pair = createOpeningGuardComparison(round, sample, sample.structure, prices);
  const incumbent = pair.incumbent;
  for (const changed of [
    { anchor: { ...incumbent.anchor, receivedAt: cutoff - 1 } },
    { anchor: { ...incumbent.anchor, availableAt: cutoff - 1 } },
    { primaryPathId: null },
    { observationCount: incumbent.observationCount + 1 },
    { projectedOpen: incumbent.projectedOpen + 1 },
    { projectedEndpoint: incumbent.projectedEndpoint + 1 },
    { endpointElapsedMs: incumbent.endpointElapsedMs + 1 },
  ]) {
    expect(
      matchesOpeningGuardIncumbent({ ...pair, incumbent: { ...incumbent, ...changed } }, projected),
    ).toBe(false);
  }
  const observed = createNextRoundTechnical(round, sample, null, prices);
  const fallback = createOpeningGuardComparison(round, sample, null, prices);
  expect(fallback.incumbent.rule).toBe('observed_price_trend');
  expect(matchesOpeningGuardIncumbent(fallback, observed)).toBe(true);
  const changedReceipt = { ...fallback.incumbent.comparison, availableAt: cutoff - 1 };
  expect(
    matchesOpeningGuardIncumbent(
      { ...fallback, incumbent: { ...fallback.incumbent, comparison: changedReceipt } },
      observed,
    ),
  ).toBe(false);
});

it.each([
  ['missing', () => null],
  ['wrong feed', (bar) => ({ ...bar, sourceId: 'different-venue' })],
  ['late', (bar) => ({ ...bar, availableAt: cutoff + 1 })],
  ['unfinished', (bar) => ({ ...bar, state: 'forming' })],
])(
  'skips the midpoint with a %s preceding minute even when a range scenario was issued',
  (_, revise) => {
    const { sample, prices } = prepare(30, 20);
    const bars = prices.snapshot.bars;
    const minutes = bars[60]
      .map((bar) => (bar.endAt === cutoff - 60_000 ? revise(bar) : bar))
      .filter(Boolean);
    const pair = compare({
      sample,
      prices: { ...prices, snapshot: { ...prices.snapshot, bars: { ...bars, 60: minutes } } },
    });
    expect(pair.midpointOnly).toMatchObject({
      side: 'UP',
      rule: 'observed_price_trend',
      midpoint: { reason: 'insufficient_completed_closes', closes: [{ endAt: cutoff }] },
    });
  },
);

it.each([
  [0, 'flat_endpoint'],
  [5, 'near_flat_endpoint'],
])(
  'falls directly back to observed prices when the trained endpoint moves by %s despite a different estimated open',
  (displacement, reason) => {
    const anchor = midpoint + 20;
    const pair = compare(
      prepare(30, 20, {
        mode: 'trained',
        projectedOpen: anchor + 10,
        endpoint: anchor + displacement,
      }),
    );
    expect(pair.incumbent).toMatchObject({ rule: 'trained_chart_trend', side: 'DOWN' });
    for (const variant of [pair.flatOnly, pair.combined]) {
      expect(variant).toMatchObject({
        rule: 'observed_price_trend',
        side: 'UP',
        chart: {
          accepted: false,
          reason,
          anchorPrice: anchor,
          projectedOpen: anchor + 10,
          endpoint: anchor + displacement,
          scaleSource: 'chart_horizon_log_scale',
          horizonLogScale: 0.004,
          cutoffLogMove: 0.001,
        },
      });
      expect(variant.midpoint).toBeUndefined();
    }
  },
);

it('continues from a rejected midpoint to the chart and, for a neutral chart, to observed prices', () => {
  const anchor = midpoint + 30;
  const pair = compare(
    prepare(20, 30, { mode: 'heuristic', projectedOpen: anchor + 10, endpoint: anchor }),
  );
  expect(pair.midpointOnly).toMatchObject({
    rule: 'chart_trend',
    side: 'DOWN',
    midpoint: { reason: 'moving_away' },
  });
  expect(pair.flatOnly).toMatchObject({ rule: 'primary_path_trend', side: 'DOWN' });
  expect(pair.combined).toMatchObject({
    rule: 'observed_price_trend',
    side: 'UP',
    midpoint: { reason: 'moving_away' },
    chart: { reason: 'flat_endpoint' },
  });
});

it('uses the local movement scale when a trained chart lacks its own volatility measure', () => {
  const anchor = midpoint + 20;
  const pair = compare(
    prepare(30, 20, {
      mode: 'trained',
      projectedOpen: anchor + 100,
      endpoint: anchor + 50,
      scale: 0,
    }),
  );
  expect(pair.combined).toMatchObject({
    rule: 'trained_chart_trend',
    side: 'DOWN',
    chart: { reason: 'directional_endpoint', scaleSource: 'price_path_horizon_log_scale' },
  });
});

it('falls back when a directional chart lacks volatility history', () => {
  const anchor = midpoint + 30;
  const { sample, prices } = prepare(20, 30, {
    mode: 'heuristic',
    projectedOpen: anchor + 10,
    endpoint: anchor + 5,
    scale: 0,
  });
  const pair = compare({ sample: { ...sample, structure: null }, prices });
  expect(pair.incumbent).toMatchObject({ rule: 'chart_trend', side: 'DOWN' });
  expect(pair.combined).toMatchObject({
    rule: 'observed_price_trend',
    side: 'UP',
    chart: { reason: 'unavailable_volatility', horizonLogScale: null, cutoffLogMove: null },
  });
});
