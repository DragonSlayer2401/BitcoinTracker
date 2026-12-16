/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { createRoundMonitor } from '@/services/research/roundMonitoring/roundMonitor.service';
import { createRoundPressureCapture } from '@/services/coinbase/roundPressure.service';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { analyzeMarketRegime } from '../../../MarketRegime/utils/marketRegime.utils';
import {
  createNextRoundTechnical,
  createNextRoundDecision,
  createOpeningGuardComparison,
  matchesOpeningGuardIncumbent,
} from '../../utils/nextRoundTrend.utils';
import { replayRegimeOpening } from '../../utils/regimeOpening.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketStart, patternFeeds, coinbaseFeeds, marketAt } from '../helpers/openingFixtures';
jest.mock('server-only', () => ({}));

const round = getOpeningRound(marketStart);
const at = marketStart - 60_000;
const feeds = patternFeeds(at);
const observe = (marketData) => readOpeningPriceInputs(at, { marketData });

it('can favor a supported continuation over a competing trained reversal and reproduce the baseline on the same cutoff', () => {
  const { sample, observedPrices } = observe(feeds);
  const forecasts = sample.issue.forecasts.map((row) =>
    row.horizonSeconds !== 900
      ? row
      : {
          ...row,
          mode: 'trained',
          status: 'issued',
          expectedPrice: 49800,
          hypothesis: 'change-of-character',
          modelEvidence: { ...row.modelEvidence, chartOutlook: 'bearish' },
          primaryPattern: null,
          invalidations: [50050],
          confirmationStatus: 'supported',
        },
  );
  const competing = { ...sample, issue: { ...sample.issue, forecasts } };
  const technical = createNextRoundTechnical(round, competing, sample.structure, observedPrices);
  expect(technical.marketRegime.regime).toBe('bullish');
  expect(technical.trend).toMatchObject({
    method: 'primary_path_trend',
    side: 'UP',
    pattern: { type: 'rising-channel' },
    weighting: {
      baseline: { method: 'trained_chart_trend', side: 'DOWN' },
      candidates: [
        { family: 'reversal', side: 'DOWN' },
        { family: 'continuation', side: 'UP' },
      ],
    },
  });
  const comparison = createOpeningGuardComparison(
    round,
    competing,
    sample.structure,
    observedPrices,
  );
  expect(matchesOpeningGuardIncumbent(comparison, technical)).toBe(true);
  const neutral = analyzeMarketRegime({
    marketData: feeds,
    cutoff: at,
    config: { weightScale: 0 },
  }).current;
  expect(replayRegimeOpening(technical, neutral).side).toBe('DOWN');
  expect(replayRegimeOpening(technical, technical.marketRegime).side).toBe('UP');
  const reversal = technical.trend.weighting.candidates[0].pattern;
  const chartPattern = {
    ...reversal,
    id: 'test-reversal',
    type: 'double-top',
    category: 'reversal',
    state: 'confirmed',
  };
  const recorded = {
    ...technical,
    chart: {
      ...technical.chart,
      roundHorizon: {
        ...technical.chart.roundHorizon,
        primaryPattern: chartPattern,
        hypothesis: chartPattern.type,
        confirmationStatus: 'unconfirmed',
      },
    },
    trend: {
      ...technical.trend,
      weighting: {
        ...technical.trend.weighting,
        candidates: [
          { ...technical.trend.weighting.candidates[0], pattern: chartPattern },
          technical.trend.weighting.candidates[1],
        ],
      },
    },
  };
  expect(
    replayRegimeOpening(recorded, technical.marketRegime).weighting.candidates[0],
  ).toMatchObject({ family: 'reversal', confirmed: true });
  expect(createNextRoundDecision(round, technical, at)).toMatchObject({
    side: 'UP',
    regimeVersion: 'market-regime-v1',
    probability: null,
    calibrationStatus: 'unvalidated',
  });
});

it('a warm trend cannot supply its own prediction and Kalshi odds do not enter the analysis', () => {
  const marketData = coinbaseFeeds(at);
  const upward = analyzeMarketRegime({ marketData, cutoff: at });
  expect(upward.current.regime).toBe('bullish');
  expect(
    analyzeMarketRegime({
      marketData: {
        ...marketData,
        kalshiMarkets: [{ yesAsk: 0.99, noAsk: 0.01 }],
        selectedMarket: { yesBid: 0.97 },
      },
      cutoff: at,
    }),
  ).toEqual(upward);
  const { sample, observedPrices } = observe(marketData);
  expect(createNextRoundTechnical(round, sample, sample.structure, observedPrices)).toBeNull();
});

it('keeps the original call and HOLD when the live regime turns against it without verified recovery evidence', async () => {
  const client = createClient({ url: ':memory:' });
  let now = at;
  try {
    const repository = createResearchRepository({ client, now: () => now });
    const observer = createOpeningRoundObserver(repository);
    const minutes = Array.from({ length: 660 }, (_, index) => ({
      time: at - (720 - index) * 60_000,
      open: 49000 + index,
      high: 49002 + index,
      low: 48999 + index,
      close: 49001 + index,
      volume: 1,
    }));
    const sourceId = 'coinbase-btc-usd';
    const marketData = {
      ...feeds,
      structureHistory: { [sourceId]: { sourceId, minutes, receivedAt: at, availableAt: at } },
    };
    const saved = await observer.predictNext(at, () => observe(marketData), { marketData });
    expect(saved.technical.marketRegime).toMatchObject({
      barCount: 720,
      regime: 'bullish',
      readings: { supertrend: expect.any(Number) },
    });
    expect(saved.decision.side).toBe('UP');
    const guard = await client.execute('SELECT comparison FROM round_opening_guard_comparisons');
    const { regimeMinutes } = JSON.parse(guard.rows[0].comparison);
    expect(regimeMinutes).toHaveLength(720);
    expect(regimeMinutes.at(-1).slice(0, 2)).toEqual([at - 60_000, at]);
    expect(saved.technical).not.toHaveProperty('regimeMinutes');
    now = marketStart;
    const market = marketAt(now, 50060);
    const opening = await observer.observe({
      observedAt: now,
      marketAvailableAt: now,
      markets: [market],
    });
    const monitor = createRoundMonitor({ repository, now: () => now });
    now += 240_000;
    const assessment = await monitor.observeFeeds({
      opening,
      observedAt: now,
      marketAvailableAt: marketStart,
      market,
      evidence: { marketData: coinbaseFeeds(now, 49940, -2) },
    });
    expect(assessment.thesis).toMatchObject({
      marketRegime: { regime: 'bearish', changedSinceOpening: true },
      side: 'UP',
      guidance: 'HOLD',
      strongFailure: false,
    });
    const locked = await repository.readOpeningRound(round, now);
    expect(locked.technical).toEqual(saved.technical);
    expect(locked.decision.side).toBe('UP');
  } finally {
    client.close();
  }
});

it('limits captured derivatives to the original receipt and drops them on a disconnect', () => {
  const capture = createRoundPressureCapture();
  const snapshot = {
    source: 'bybit-linear',
    symbol: 'BTCUSDT',
    asOf: at,
    status: 'live',
    quality: { available: true, lastTradeAt: at, lastLiquidationAt: at },
    windows: { 60: { available: true } },
    liquidations: { available: true, windows: { 60: { available: true } } },
  };
  capture.acceptDerivatives(snapshot);
  expect(capture.read(at - 1)).toBeNull();
  expect(capture.read(at).derivatives).toMatchObject(snapshot);
  expect(capture.read(at + 5001)).toBeNull();
  capture.acceptDerivatives({ ...snapshot, status: 'warming' });
  expect(capture.read(at + 1)).toBeNull();
});
