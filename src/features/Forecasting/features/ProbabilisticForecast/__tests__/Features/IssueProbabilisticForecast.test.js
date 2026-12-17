/** @jest-environment node */
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { getOpeningRound } from '../../../RoundForecast/utils/roundSchedule.utils';
import { assessNextRoundOpening } from '../../../RoundForecast/utils/nextRoundTrend.utils';
import { analyzeMarketRegime } from '../../../MarketRegime/utils/marketRegime.utils';
import { pressureDefinition } from '@/features/MarketData/utils/marketPressure.utils';
import { extractForecastFeatures } from '../../utils/forecastFeatures.utils';

const minute = 60_000;
const round = getOpeningRound(Date.UTC(2026, 11, 16, 12, 15));
const end = round.startsAt - minute;
const decisionAt = end + 4700;
const sourceId = 'coinbase-btc-usd';
const candles = (count, step = 0) =>
  Array.from({ length: count }, (_, i) => {
    const close = 50000 + step * i;
    return {
      time: end - (count - i) * minute,
      open: close - step,
      close,
      low: Math.min(close, close - step) - 1,
      high: Math.max(close, close - step) + 1,
      volume: 5 + (i % 3),
    };
  });
const packet = (minutes, options = {}) => {
  const marketData = {
    candles: minutes,
    candlesReceivedAt: end + 50,
    candlesAvailableAt: end + 100,
    ...options,
  };
  const session = createLiveChartSession({ captureTrendPrices: true });
  const sample = session({ now: decisionAt, marketData });
  const observedPrices = session.getObservedPrices();
  const marketRegime = analyzeMarketRegime({ marketData, cutoff: decisionAt }).current;
  return { round, decisionAt, sample, observedPrices, marketData, marketRegime };
};

it('admits a patternless chart on the same frozen cutoff while V2 keeps its pattern requirement', () => {
  const input = packet(candles(60));
  const { sample, observedPrices } = input;
  const v2 = () => assessNextRoundOpening(round, sample, sample.structure, observedPrices);
  const original = v2();
  expect(original.technical).toBeNull();
  const current = extractForecastFeatures(input);
  expect(current.reason).toBeNull();
  expect(current.features).toMatchObject({
    timing_observationAge: 4.7,
    timing_forecastLead: 55.3,
    timing_observationHorizon: 960,
    momentum_return5: 0,
    pressure_spot: null,
    pressure_futures: null,
    volatility_realizedVolatility30: 0,
    trend_adx5m: null,
  });
  expect(
    Object.values(current.features).every((value) => value === null || Number.isFinite(value)),
  ).toBe(true);
  expect(current.evidence.indicators[300].missing.kstSignal).toBe('insufficient_history');
  expect(extractForecastFeatures(JSON.parse(JSON.stringify(input)))).toEqual(current);
  expect(v2()).toEqual(original);
});

it('warms 1m and 5m indicators from causal history without expanding the pattern analysis window', () => {
  const all = candles(480, 1);
  const short = all.slice(-60);
  const batch = { sourceId, minutes: all, receivedAt: end + 50, availableAt: end + 100 };
  const input = packet(short, { structureHistory: { [sourceId]: batch } });
  const current = extractForecastFeatures(input);
  const five = current.evidence.indicators[300];
  expect(current.evidence.indicators[60].barCount).toBe(360);
  expect(five.barCount).toBe(71);
  expect(five.missing).toEqual({});
  expect(current.features.short_momentum_kstSignal5m).toBeNull();
  expect(current.features.momentum_kstSignal5m).toBeGreaterThan(0);
  expect(current.features.regime_bullish).toBe(1);
  expect(current.features.momentum_bullishInteraction).toBe(current.features.momentum_return5);
  expect(
    extractForecastFeatures({ ...input, historyMinutes: 480 }).evidence.indicators[60].barCount,
  ).toBe(480);
  const dashboard = createLiveChartSession({
    captureAnnotations: true,
    indicatorHistoryMinutes: 360,
  });
  const chart = dashboard({ now: decisionAt, marketData: input.marketData });
  expect(chart.issue.lookbackMs).toBe(60 * minute);
  expect(
    chart.issue.timeframes.find((row) => row.intervalSeconds === 300).consecutiveBars,
  ).toBeLessThan(13);
  const indicators = dashboard
    .getAnnotationEvidence()
    .timeframes.find((row) => row.intervalSeconds === 300).indicators;
  expect(indicators.features.kstSignal.value).toEqual(five.values.kstSignal);
  expect(chart.issue.forecasts.at(-1).confirmations.bollingerBands).toMatchObject({
    center: expect.any(Number),
    upper: expect.any(Number),
    lower: expect.any(Number),
  });
  const revised = all.map((bar, index) => (index === 395 ? { ...bar, close: bar.close - 1 } : bar));
  const revisedMarket = {
    ...input.marketData,
    structureHistory: {
      [sourceId]: {
        ...batch,
        minutes: revised,
        receivedAt: decisionAt + 20,
        availableAt: decisionAt + 25,
      },
    },
  };
  const unchanged = dashboard({ now: decisionAt + 15, marketData: revisedMarket });
  expect(unchanged.issue.forecasts.at(-1).confirmations.bollingerBands).toEqual(
    chart.issue.forecasts.at(-1).confirmations.bollingerBands,
  );
  const changed = dashboard({ now: decisionAt + 26, marketData: revisedMarket });
  expect(changed.issue.forecasts.at(-1).confirmations.bollingerBands).not.toEqual(
    chart.issue.forecasts.at(-1).confirmations.bollingerBands,
  );
  const late = packet(short, {
    structureHistory: { [sourceId]: { ...batch, availableAt: decisionAt + 1 } },
  });
  expect(extractForecastFeatures(late).features.momentum_kstSignal5m).toBeNull();
});

it('rejects stale or disputed closes, incomplete, delayed or missing observations and shortages', () => {
  const valid = candles(12, 1);
  expect(extractForecastFeatures(packet([])).reason).toBeTruthy();
  expect(extractForecastFeatures(packet(valid.slice(0, -1))).reason).toBeTruthy();
  expect(
    extractForecastFeatures(packet(valid, { candlesAvailableAt: decisionAt + 1 })).reason,
  ).toBeTruthy();
  expect(
    extractForecastFeatures(packet([...valid, { ...valid.at(-1), volume: 42 }])).reason,
  ).toBeTruthy();
  expect(
    extractForecastFeatures(packet([...valid.slice(0, -1), { ...valid.at(-1), isPartial: true }]))
      .reason,
  ).toBeTruthy();
  expect(extractForecastFeatures(packet(valid.slice(-1))).reason).toBe(
    'insufficient_completed_candles',
  );
  const late = packet(valid);
  late.observedPrices.snapshot.bars[60].at(-1).availableAt = decisionAt + 1;
  late.marketData.candles = [];
  expect(extractForecastFeatures(late).reason).toBeTruthy();
});

it('retains the original close vintage across later revisions and uses a newer trade only after receipt', () => {
  const first = packet(candles(365, 1));
  const baseline = extractForecastFeatures(first);
  const changed = packet(candles(365, 1));
  changed.marketData.candles[100] = {
    ...changed.marketData.candles[100],
    close: 50_099,
    availableAt: decisionAt + 10,
  };
  expect(extractForecastFeatures(changed).evidence.indicators[60].barCount).toBe(264);
  expect(extractForecastFeatures(first)).toEqual(baseline);
  const trade = { time: decisionAt - 60, price: 50700, receivedAt: decisionAt - 10 };
  const observe = (at) =>
    extractForecastFeatures({
      ...first,
      marketData: { ...first.marketData, spotTicker: trade, spotTickerAvailableAt: at },
    });
  expect(observe(decisionAt + 1)).toEqual(baseline);
  expect(observe(decisionAt).anchor).toMatchObject({
    price: 50700,
    eventAt: trade.time,
    availableAt: decisionAt,
  });
  expect(observe(decisionAt).features.timing_observationHorizon).toBeCloseTo(955.36);
  const proxy = {
    eventAt: end + 4000,
    tradeAt: end + 3700,
    price: 50500,
    receivedAt: end + 3900,
    availableAt: end + 4600,
  };
  const sampled = extractForecastFeatures({
    ...first,
    openingSamples: {
      coinbase: [proxy, { ...proxy, eventAt: end + 5000, price: 60000, availableAt: end + 5100 }],
    },
  });
  expect(sampled.anchor).toMatchObject({ eventAt: proxy.tradeAt, price: proxy.price });
  expect(sampled.features.timing_observationAge).toBe(1);
  expect(sampled.features.timing_proxySamples).toBe(1);
});

it('retains projection disagreement without forcing either direction', () => {
  const minutes = candles(60, 1);
  minutes.at(-5).close -= 1;
  const input = packet(minutes);
  const issue = {
    ...input.sample.issue,
    forecasts: input.sample.issue.forecasts.map((forecast) =>
      forecast.horizonSeconds === 900 ? { ...forecast, expectedPrice: 49_990 } : forecast,
    ),
  };
  const technical = {
    decisionAt,
    pricePaths: {
      decisionAt,
      primaryPathId: 'p',
      paths: [{ id: 'p', kind: 'trend_up', direction: 'bullish', points: [{ price: 50_070 }] }],
    },
  };
  const { features, anchor } = extractForecastFeatures({
    ...input,
    sample: { ...input.sample, issue },
    technical,
  });
  expect(features.conflict_projections).toBe(1);
  expect(features.conflict_projectionDisagreement).toBeCloseTo(
    80 / (anchor.price * features.volatility_realizedVolatility30 * Math.sqrt(16)),
  );
});

it('uses only fresh pressure, depths and futures without equating a missing source to neutral flow', () => {
  const input = packet(candles(60, 1));
  const depth = { receivedAt: decisionAt, basisPoints: 10, bidBtc: 9, askBtc: 1 };
  const windows = Array.from({ length: 4 }, (_, i) => ({
    startAt: end - (4 - i) * 15000,
    endAt: end - (3 - i) * 15000,
    availableAt: end,
    buyBtc: 4,
    sellBtc: 1,
    moveBps: -1,
    baselineRmsBps: 2,
    depth: { ...depth, receivedAt: end, bidBtc: 3 },
  }));
  const derivatives = {
    source: 'bybit-linear',
    symbol: 'BTCUSDT',
    status: 'live',
    asOf: decisionAt,
    quality: { available: true, lastTradeAt: decisionAt, lastLiquidationAt: decisionAt },
    windows: { 60: { available: true, buyBtc: 1, sellBtc: 4, logReturn: -0.01 } },
    liquidations: {
      available: true,
      windows: { 60: { available: true, count: 1, longBtc: 9, shortBtc: 0 } },
    },
  };
  const marketPressure = {
    source: sourceId,
    definition: pressureDefinition,
    capturedAt: decisionAt,
    windows,
    depth,
    derivatives,
  };
  const read = (pressure) =>
    extractForecastFeatures({ ...input, marketPressure: pressure }).features;
  expect(read(marketPressure)).toMatchObject({
    pressure_spot: 0.6,
    pressure_futures: -0.6,
    pressure_spotFuturesGap: 0.6,
    pressure_persistence: 1,
    pressure_priceOpposition: 1,
    pressure_acceleration: 0,
    pressure_book: 0.8,
    pressure_bidChange: 2,
    pressure_liquidations: -1,
  });
  expect(
    read({
      ...marketPressure,
      capturedAt: decisionAt + 1,
      derivatives: { ...derivatives, asOf: decisionAt - 9000 },
    }),
  ).toMatchObject({
    pressure_spot: null,
    pressure_futures: null,
    pressure_book: null,
    pressure_liquidations: null,
  });
});
