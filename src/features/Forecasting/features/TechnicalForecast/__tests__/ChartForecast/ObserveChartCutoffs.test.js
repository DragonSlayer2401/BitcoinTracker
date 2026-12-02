import { createChartForecastTracker } from '../../utils/chartForecast.utils';
import {
  atHorizon,
  indexReadings,
  minute,
  minuteCandles,
  observeAt,
  priceReplay,
  start,
} from './helpers/chartPrices';

const rising = Array.from({ length: 28 }, (_, index) => {
  const open = 100 + index;
  return [open, open + 1.1, open - 0.1, open + 1];
});

const signedFuturesTrades = (cutoff, sign) =>
  Array.from({ length: 61 }, (_, index) => {
    const eventAt = cutoff - (60 - index) * 1000;
    return {
      kind: 'trade',
      sourceId: 'bybit-btcusdt',
      instrument: 'BTCUSDT',
      currency: 'USDT',
      recordingId: 'futures-fixture',
      connectionId: 1,
      provenance: 'synthetic-fixture',
      receiptKind: 'per-message',
      id: String(eventAt),
      tradeId: String(eventAt),
      eventAt,
      receivedAt: eventAt,
      side: sign > 0 ? 'buy' : 'sell',
      price: 500 + sign * index,
      size: 100,
    };
  });

const withOutsideInputs = (input, sign) => {
  const probability = sign > 0 ? 0.999 : 0.001;
  const metadata = {
    kalshiMarket: { target: sign > 0 ? 1 : 1_000_000, expiresAt: start + minute, ticker: 'OTHER' },
    kalshiQuote: {
      yesBid: probability,
      yesAsk: probability,
      receivedAt: input.snapshot.decisionAt,
    },
    cushion: sign * 500_000,
    currentSide: sign > 0 ? 'UP' : 'DOWN',
    stream: {
      flow: { windows: { 60: { available: sign > 0, imbalance: sign } } },
      liquidity: { available: sign < 0, depthImbalance: sign },
    },
    pressure: { applied: sign > 0, expectedLogReturn: sign },
    derivatives: { applied: sign < 0, openInterest: 1e12, liquidationImbalance: sign },
    crossVenueAgreement: sign,
    incumbent: { available: true, aboveProbability: probability },
    models: { active: { id: 'foreign-model', aboveProbability: probability } },
    hasContractError: sign < 0,
    hasBenchmarkError: sign > 0,
    hasRequestError: sign < 0,
    pressureAvailableAt: sign > 0 ? 1 : Number.MAX_SAFE_INTEGER,
  };
  return { ...input, ...metadata, snapshot: { ...input.snapshot, ...metadata } };
};

it('issues identical bytes when only the contract target crosses the current chart price', () => {
  const rows = minuteCandles(rising);
  const cutoff = rows.at(-1).receivedAt;
  const snapshot = priceReplay(rows).asOf(cutoff);
  const contract = {
    ticker: 'KXBTC15M-26JAN010730-30',
    eventTicker: 'KXBTC15M-26JAN010730',
    seriesTicker: 'KXBTC15M',
    startsAt: start + 15 * minute,
    expiresAt: start + 30 * minute,
    comparison: 'greater_or_equal',
    roundDigits: 2,
    outcomeDefinition: 'kalshi-btc15m-brti-average-v1',
    rulesVerified: true,
  };
  const compareTarget = (target) =>
    createChartForecastTracker().observe({
      sourceId: 'coinbase-btc-usd',
      snapshot,
      kalshiMarket: { ...contract, target },
    });
  const lowTarget = compareTarget(10);
  expect(atHorizon(lowTarget, 180)).toMatchObject({ status: 'issued', outlook: 'bullish' });
  expect(lowTarget.anchor.price).toBeGreaterThan(10);
  expect(lowTarget.anchor.price).toBeLessThan(1000);
  expect(JSON.stringify(compareTarget(1000))).toBe(JSON.stringify(lowTarget));
});

it('replays two identical chart issues when only the aggressor side of every futures trade reverses', () => {
  const rows = minuteCandles(rising);
  const cutoffs = [rows[23].receivedAt, rows.at(-1).receivedAt];
  const buys = cutoffs.flatMap((cutoff) => signedFuturesTrades(cutoff, 1));
  const sells = buys.map((trade) => ({ ...trade, side: 'sell' }));
  const buyIssues = observeAt([...rows, ...buys], cutoffs);
  const sellIssues = observeAt([...rows, ...sells], cutoffs);
  for (const [index, buyIssue] of buyIssues.entries()) {
    expect(buyIssue.decisionAt).toBe(cutoffs[index]);
    expect(atHorizon(buyIssue, 180).status).toBe('issued');
    expect(JSON.stringify(sellIssues[index])).toBe(JSON.stringify(buyIssue));
  }
});

it('serializes identical price forecasts when prohibited values, model selection and feed flags change', () => {
  const rows = minuteCandles(rising);
  const cutoffs = [rows[23].receivedAt, rows.at(-1).receivedAt];
  const expected = observeAt(rows, cutoffs);
  expect(atHorizon(expected[0], 180)).toMatchObject({ status: 'issued', outlook: 'bullish' });
  for (const sign of [-1, 1]) {
    const enriched = [...rows, ...cutoffs.flatMap((cutoff) => signedFuturesTrades(cutoff, sign))];
    const actual = observeAt(enriched, cutoffs, (input) => {
      expect(input.snapshot.observations).toContainEqual(
        expect.objectContaining({
          sourceId: 'bybit-btcusdt',
          kind: 'trade',
          side: sign > 0 ? 'buy' : 'sell',
        }),
      );
      return withOutsideInputs(input, sign);
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  }
});

it('reproduces issued bytes from the actual receipt prefix despite a later correction and extreme future prices', () => {
  const rows = minuteCandles(rising);
  const original = rows[20];
  const revisedAt = rows[24].receivedAt + 100;
  const amendment = {
    ...original,
    id: 'late-revision',
    high: original.high + 10,
    revision: 2,
    amendedAt: revisedAt,
    receivedAt: revisedAt,
  };
  const extreme = { ...rows[26], open: 400, high: 450, low: 399, close: 445 };
  const history = [...rows.slice(0, 26), amendment, extreme];
  const replay = priceReplay(history);
  const tracker = createChartForecastTracker();
  const prefixTracker = createChartForecastTracker();
  let issued;
  let frozen;
  for (const cutoff of [original.receivedAt, rows[24].receivedAt, revisedAt, extreme.receivedAt]) {
    const snapshot = replay.asOf(cutoff);
    const prefix = history.filter((entry) => entry.receivedAt <= cutoff);
    const actual = tracker.observe({ sourceId: 'coinbase-btc-usd', snapshot });
    const expected = prefixTracker.observe({
      sourceId: 'coinbase-btc-usd',
      snapshot: priceReplay(prefix).asOf(cutoff),
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    if (cutoff === original.receivedAt) {
      issued = actual;
      frozen = JSON.stringify(actual);
      expect(atHorizon(issued, 180).status).toBe('issued');
    }
  }
  expect(JSON.stringify(issued)).toBe(frozen);
});

it('retries the same price cutoff and starts a new pattern history when the source changes', () => {
  const spot = minuteCandles(rising);
  const spotCutoff = spot.at(-1).receivedAt;
  const index = indexReadings(Array.from({ length: 120 }, (_, i) => 1000 - 2 * i)).map((row) => ({
    ...row,
    eventAt: row.eventAt + 28 * minute,
    receivedAt: row.receivedAt + 28 * minute,
  }));
  const replay = priceReplay([...spot, ...index]);
  const tracker = createChartForecastTracker();
  const spotInput = { sourceId: 'coinbase-btc-usd', snapshot: replay.asOf(spotCutoff) };
  const spotIssue = tracker.observe(spotInput);
  const serialized = JSON.stringify(spotIssue);
  expect(JSON.stringify(tracker.observe(withOutsideInputs(spotInput, -1)))).toBe(serialized);
  const revised = spot.map((row, i) =>
    i === spot.length - 1 ? { ...row, high: row.high + 10, close: row.close + 5 } : row,
  );
  const sameCutoff = priceReplay(revised).asOf(spotCutoff);
  expect(JSON.stringify(tracker.observe({ ...spotInput, snapshot: sameCutoff }))).toBe(serialized);
  const cutoff = index.at(-1).receivedAt;
  const switchIssue = tracker.observe({ sourceId: 'cf-brti', snapshot: replay.asOf(cutoff) });
  expect(atHorizon(switchIssue, 15)).toMatchObject({ status: 'issued', outlook: 'bearish' });
  expect(switchIssue).toEqual(observeAt(index, [cutoff])[0]);
  expect(JSON.stringify(spotIssue)).toBe(serialized);
  expect(() => tracker.observe(spotInput)).toThrow(/chronolog|order/i);
});

it('keeps missing history, below-native-resolution horizons and genuine data gaps visible', () => {
  const rows = minuteCandles(rising);
  const partial = [rows[0], ...rows.slice(10, 13)];
  const [first, acrossGap] = observeAt(partial, [rows[0].receivedAt, rows[12].receivedAt]);
  for (const issue of [first, acrossGap]) {
    expect(atHorizon(issue, 180)).toMatchObject({
      status: 'insufficient_evidence',
      expectedDisplacement: null,
      expectedPrice: null,
      directionalProbability: null,
    });
  }
  const [warm] = observeAt(rows, [rows.at(-1).receivedAt]);
  for (const seconds of [15, 30]) {
    expect(atHorizon(warm, seconds)).toMatchObject({
      status: 'insufficient_evidence',
      expectedDisplacement: null,
    });
  }
  expect(atHorizon(warm, 180).status).toBe('issued');
});

it('distinguishes a local bullish bounce from the bearish parent at the same cutoff', () => {
  const rows = indexReadings(
    Array.from({ length: 120 }, (_, index) => {
      const second = index + 1;
      return second <= 90 ? 1000 - 2 * second : 820 + (second - 90) / 2;
    }),
  );
  const [issue] = observeAt(rows, [rows.at(-1).receivedAt]);
  const bounce = atHorizon(issue, 15);
  expect(bounce).toMatchObject({
    status: 'uncertain',
    outlook: 'uncertain',
    expectedDisplacement: null,
    directionalProbability: null,
  });
  expect(bounce.contradictoryEvidence.length).toBeGreaterThan(0);
});
