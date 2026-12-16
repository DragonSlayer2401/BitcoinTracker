import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import {
  createOpeningGuardComparison,
  createResearchRoundTechnical,
  matchesOpeningGuardIncumbent,
} from '../../utils/nextRoundTrend.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { getOpeningFeedsAtCutoff } from '../../utils/openingPriceFeeds.utils';
import { isDownContinuationComparison } from '../../utils/downContinuationComparison.utils';
import { marketStart } from '../helpers/openingFixtures';
import {
  DOWN_CONTINUATION_VERSION,
  LEGACY_INCUMBENT_OPENING_VERSION,
  LEGACY_DOWN_CONTINUATION_VERSION,
  LEGACY_SUPPORT_OPENING_VERSION,
} from '../../utils/openingModel.config';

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
    marketData: getOpeningFeedsAtCutoff(
      {
        candles: [...candles, ...(chartOptions.extraCandles ?? [])],
        candlesAvailableAt: decisionAt,
      },
      decisionAt,
    ),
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
  // Isolate the selected regime's primary scenario from formation and
  // zone selection. All candle prices, timestamps and movement scales are real fixture outputs.
  const structure = {
    ...sample.structure,
    timeframes: sample.structure.timeframes.map((frame) => ({
      ...frame,
      formations: [],
      levels: { ...frame.levels, zones: [] },
      regime: { ...frame.regime, direction: chartOptions.regime ?? 'neutral' },
    })),
  };
  return {
    sample: { ...sample, structure, issue: { ...sample.issue, forecasts } },
    prices: chart.getObservedPrices(),
  };
};

// Replay the original guard experiments, including their historical price-only controls.
const compare = ({ sample, prices }, version = LEGACY_INCUMBENT_OPENING_VERSION, marketData) => {
  const pair = createOpeningGuardComparison(
    round,
    sample,
    sample.structure,
    prices,
    version,
    marketData,
  );
  const live = createResearchRoundTechnical(
    round,
    sample,
    sample.structure,
    prices,
    undefined,
    version,
  );
  expect(matchesOpeningGuardIncumbent(pair, live)).toBe(true);
  expect(isDownContinuationComparison(pair, live)).toBe(true);
  expect(pair.live).toMatchObject({
    side: live.trend.side,
    rule: live.trend.method,
    anchor: live.anchor,
    modelVersion: version,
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
      modelVersion: LEGACY_SUPPORT_OPENING_VERSION,
      observedSupport: {
        accepted,
        closes: [
          { close: midpoint + previous, endAt: cutoff - 60_000, availableAt: cutoff },
          { close: midpoint + latest, endAt: cutoff, availableAt: cutoff },
        ],
      },
    });
    const promoted = createResearchRoundTechnical(
      round,
      sample,
      sample.structure,
      prices,
      undefined,
      LEGACY_SUPPORT_OPENING_VERSION,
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

it('uses both completed minutes for midpoint as soon as they arrive after a UTC boundary', () => {
  const pair = compare(prepare(30, 20, {}, cutoff + 15));
  expect(pair.midpointOnly).toMatchObject({
    rule: 'primary_path_trend',
    side: 'DOWN',
    midpoint: {
      reason: 'approaching_midpoint',
      closes: [
        { close: midpoint + 30, endAt: cutoff - 60_000 },
        { close: midpoint + 20, endAt: cutoff },
      ],
    },
  });
});

it.each([
  [30, 20, true, 'selling_confirmed', 'DOWN', 'primary_path_trend'],
  [20, 20, false, 'flat_closes', 'UP', 'observed_price_trend'],
  [20, 30, false, 'rising_closes', 'UP', 'observed_price_trend'],
])(
  'checks recent selling on the live downtrend path for closes at +%d then +%d',
  (first, second, accepted, reason, side, rule) => {
    const pair = compare(prepare(first, second, { regime: 'bearish' }));
    expect(pair.live).toMatchObject({
      side: 'DOWN',
      rule: 'primary_path_trend',
      scenario: 'trend_down',
    });
    expect(pair.liveMidpointOnly.side).toBe('DOWN');
    expect(pair.downContinuation).toMatchObject({
      side,
      rule,
      modelVersion: DOWN_CONTINUATION_VERSION,
      liveModelVersion: LEGACY_INCUMBENT_OPENING_VERSION,
      confirmation: {
        accepted,
        reason,
        closes: [
          { close: midpoint + first, endAt: cutoff - 60_000, availableAt: cutoff },
          { close: midpoint + second, endAt: cutoff, availableAt: cutoff },
        ],
        latestPrice: {
          price: midpoint + second,
          eventAt: cutoff,
          availableAt: cutoff,
          construction: 'native-minutes',
        },
      },
    });
  },
);

it.each([
  [-1, true, 'selling_confirmed'],
  [0, true, 'selling_confirmed'],
  [1, false, 'price_above_latest_close'],
])(
  'uses the latest cutoff Coinbase execution, including a ticker offset by %d from the falling close',
  (offset, accepted, reason) => {
    const decisionAt = cutoff + 12_000;
    const anchor = midpoint + 20;
    const input = prepare(
      30,
      20,
      { regime: 'bearish', mode: 'heuristic', projectedOpen: anchor + 5, endpoint: anchor - 2 },
      decisionAt,
    );
    const ticker = { time: decisionAt - 100, receivedAt: decisionAt, price: anchor + offset };
    const feeds = {
      spotTicker: ticker,
      spotTickerAvailableAt: decisionAt,
      spotTrades: [
        {
          ...ticker,
          sourceId: 'coinbase-btc-usd',
          instrument: 'BTC-USD',
          time: cutoff + 10,
          price: anchor - 5,
          availableAt: decisionAt,
        },
        {
          ...ticker,
          sourceId: 'coinbase-btc-usd',
          instrument: 'BTC-USD',
          time: decisionAt,
          price: anchor + 100,
          availableAt: decisionAt + 1,
        },
      ],
    };
    const pair = compare(input, LEGACY_INCUMBENT_OPENING_VERSION, feeds);
    expect(pair.live.rule).toBe('primary_path_trend');
    expect(pair.downContinuation).toMatchObject({
      side: 'DOWN',
      rule: accepted ? 'primary_path_trend' : 'chart_trend',
      confirmation: {
        accepted,
        reason,
        latestPrice: {
          price: ticker.price,
          eventAt: ticker.time,
          receivedAt: decisionAt,
          availableAt: decisionAt,
          construction: 'trade-history',
        },
      },
    });
  },
);

it.each([
  ['missing', () => [], 'insufficient_completed_closes', []],
  [
    'gap',
    (bars) => bars.filter((bar) => bar.endAt !== cutoff - 60_000),
    'insufficient_completed_closes',
    [cutoff],
  ],
  [
    'late',
    (bars) =>
      bars.map((bar) =>
        bar.endAt === cutoff - 60_000 ? { ...bar, availableAt: cutoff + 9000 } : bar,
      ),
    'insufficient_completed_closes',
    [cutoff],
  ],
  [
    'stale',
    (bars) => bars.filter((bar) => bar.endAt < cutoff),
    'stale_completed_closes',
    [cutoff - 120_000, cutoff - 60_000],
  ],
])(
  'records a DOWN evidence gap for %s minutes without changing the live or midpoint call',
  (_, filter, reason, ends) => {
    const input = prepare(30, 20, { regime: 'bearish' }, cutoff + 5000);
    const { snapshot } = input.prices;
    const prices = {
      ...input.prices,
      snapshot: { ...snapshot, bars: { ...snapshot.bars, 60: filter(snapshot.bars[60]) } },
    };
    const pair = compare({ ...input, prices });
    expect(pair.live).toMatchObject({ scenario: 'trend_down', side: 'DOWN' });
    expect(pair.liveMidpointOnly.side).toBe('DOWN');
    expect(pair.downContinuation).toMatchObject({
      side: null,
      rule: null,
      confirmation: { accepted: null, reason },
    });
    expect(pair.downContinuation.confirmation.closes.map((bar) => bar.endAt)).toEqual(ends);
  },
);

it.each([
  ['forming', (bar) => [{ ...bar, time: cutoff }]],
  ['late', (bar, cutoffAt) => [{ ...bar, availableAt: cutoffAt + 1 }]],
  ['disputed', (bar) => [bar, { ...bar, close: midpoint + 100 }]],
])('does not issue from the prior pair when the newest raw minute is %s', (_, extra) => {
  const decisionAt = cutoff + 4999;
  const newest = {
    time: cutoff - 60_000,
    open: midpoint,
    close: midpoint + 90,
    low: midpoint,
    high: midpoint + 100,
    volume: 3,
  };
  const extraCandles = extra(newest, decisionAt);
  const { sample, prices } = prepare(
    30,
    20,
    { regime: 'bearish', extraCandles },
    decisionAt,
    cutoff - 60_000,
  );
  expect(createResearchRoundTechnical(round, sample, sample.structure, prices)).toBeNull();
  expect(createOpeningGuardComparison(round, sample, sample.structure, prices)).toBeNull();
});

it('keeps a stale execution as evidence of a gap instead of confirming or rejecting the path', () => {
  const decisionAt = cutoff + 28_000;
  const input = prepare(30, 20, { regime: 'bearish' }, decisionAt);
  const pair = compare(input, LEGACY_INCUMBENT_OPENING_VERSION, {
    spotTicker: { time: cutoff + 7000, receivedAt: cutoff + 7100, price: midpoint + 99 },
    spotTickerAvailableAt: cutoff + 7100,
  });
  expect(pair.live.side).toBe('DOWN');
  expect(pair.downContinuation).toMatchObject({
    side: null,
    rule: null,
    confirmation: {
      accepted: null,
      reason: 'stale_latest_price',
      latestPrice: { eventAt: cutoff + 7000, availableAt: cutoff + 7100 },
    },
  });
});

it('uses the last available trade when a ticker receipt is later than its packet', () => {
  const decisionAt = cutoff + 7000;
  const input = prepare(30, 20, { regime: 'bearish' }, decisionAt);
  const execution = {
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    time: decisionAt - 100,
    receivedAt: decisionAt,
    availableAt: decisionAt,
    price: midpoint + 19,
  };
  const pair = compare(input, LEGACY_INCUMBENT_OPENING_VERSION, {
    spotTrades: [execution],
    spotTicker: {
      ...execution,
      time: decisionAt,
      availableAt: decisionAt + 1,
      price: midpoint + 50,
    },
    spotTickerAvailableAt: decisionAt,
  });
  expect(pair.downContinuation.confirmation).toMatchObject({
    accepted: true,
    latestPrice: { price: execution.price, eventAt: execution.time },
  });
});

it('retains the original grace period only when replaying an archived v1 comparison', () => {
  const input = prepare(30, 20, { regime: 'bearish' }, cutoff + 200);
  const { sample, prices } = input;
  const technical = createResearchRoundTechnical(round, sample, sample.structure, prices);
  const pair = compare(input);
  const { downContinuation } = pair;
  const { confirmation } = downContinuation;
  const previous = {
    ...confirmation,
    closes: confirmation.closes.map((bar) => ({ ...bar, endAt: bar.endAt - 60_000 })),
  };
  const replay = (modelVersion) =>
    isDownContinuationComparison(
      { ...pair, downContinuation: { ...downContinuation, modelVersion, confirmation: previous } },
      technical,
    );
  expect(replay(LEGACY_DOWN_CONTINUATION_VERSION)).toBe(true);
  expect(replay(DOWN_CONTINUATION_VERSION)).toBe(false);
});

it('rejects a stored fallback side or price receipt inconsistent with the decision snapshot', () => {
  const input = prepare(20, 30, { regime: 'bearish' }, cutoff + 7000);
  const { sample, prices } = input;
  const technical = createResearchRoundTechnical(round, sample, sample.structure, prices);
  const pair = compare(input);
  const { downContinuation } = pair;
  expect(downContinuation).toMatchObject({ rule: 'observed_price_trend', side: 'UP' });
  for (const changed of [
    { side: 'DOWN' },
    { anchor: { ...downContinuation.anchor, eventAt: cutoff - 1 } },
    { comparison: { ...downContinuation.comparison, availableAt: technical.decisionAt + 1 } },
  ]) {
    expect(
      isDownContinuationComparison(
        { ...pair, downContinuation: { ...downContinuation, ...changed } },
        technical,
      ),
    ).toBe(false);
  }
});

it('uses the ordinary alternate tape trend when the rejected downtrend falls back to flat native prices', () => {
  const input = prepare(5, 5, { regime: 'bearish' });
  const spotTrades = [0, 1].map((i) => ({
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    price: midpoint + i,
    time: cutoff - 200 + i,
    receivedAt: cutoff,
    availableAt: cutoff,
  }));
  const pair = compare({ ...input, sample: { ...input.sample, spotTrades } });
  expect(pair.live).toMatchObject({
    side: 'DOWN',
    rule: 'primary_path_trend',
    scenario: 'trend_down',
  });
  expect(pair.downContinuation).toMatchObject({
    side: 'UP',
    rule: 'observed_price_trend',
    primaryPathId: null,
    construction: 'trade-history',
    preferredTie: { method: 'flat_price_tie_up' },
    confirmation: { accepted: false, reason: 'flat_closes' },
  });
});

it('copies midpoint and trained-chart DOWN calls without testing the trend-down scenario', () => {
  const range = compare(prepare(20, 30));
  expect(range.live).toMatchObject({ side: 'DOWN', scenario: 'range_reversion' });
  expect(range.liveMidpointOnly.side).toBe('UP');
  const trained = compare(
    prepare(20, 30, {
      regime: 'bearish',
      mode: 'trained',
      projectedOpen: midpoint + 50,
      endpoint: midpoint,
    }),
  );
  expect(trained.live).toMatchObject({
    side: 'DOWN',
    rule: 'trained_chart_trend',
    scenario: 'trend_down',
  });
  for (const { live, downContinuation } of [range, trained]) {
    expect(downContinuation).toMatchObject({
      side: live.side,
      rule: live.rule,
      confirmation: { accepted: null, reason: 'not_down_continuation' },
    });
  }
});

it('uses the active UP-support rule as the baseline for both independent research decisions', () => {
  const pair = compare(prepare(-20, -30, { regime: 'bullish' }), LEGACY_SUPPORT_OPENING_VERSION);
  expect(pair.incumbent).toMatchObject({ side: 'UP', scenario: 'trend_up' });
  expect(pair.midpointOnly.side).toBe('UP');
  expect(pair.live).toMatchObject({
    side: 'DOWN',
    rule: 'observed_price_trend',
    modelVersion: LEGACY_SUPPORT_OPENING_VERSION,
  });
  expect(pair.liveMidpointOnly).toMatchObject({
    side: 'DOWN',
    liveModelVersion: LEGACY_SUPPORT_OPENING_VERSION,
  });
  expect(pair.downContinuation).toMatchObject({
    side: 'DOWN',
    rule: 'observed_price_trend',
    liveModelVersion: LEGACY_SUPPORT_OPENING_VERSION,
    confirmation: { accepted: null, reason: 'not_down_continuation' },
  });
});

it('requires the same incumbent prices and receipts even if the saved side and rule agree', () => {
  const { sample, prices } = prepare(30, 20);
  const projected = createResearchRoundTechnical(round, sample, sample.structure, prices);
  const pair = createOpeningGuardComparison(
    round,
    sample,
    sample.structure,
    prices,
    LEGACY_INCUMBENT_OPENING_VERSION,
  );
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
  const observed = createResearchRoundTechnical(round, sample, null, prices);
  const fallback = createOpeningGuardComparison(
    round,
    sample,
    null,
    prices,
    LEGACY_INCUMBENT_OPENING_VERSION,
  );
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
