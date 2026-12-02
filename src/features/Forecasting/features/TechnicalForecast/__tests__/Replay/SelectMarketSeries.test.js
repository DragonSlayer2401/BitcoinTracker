import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { createCoinbaseSpotNormalizer } from '@/services/coinbase/recording/coinbaseSpotNormalizer.utils';
import { projectMarketRecord } from '@/services/research/marketFoundation/marketRecording.service';
import { analyzeMarketStructure } from '../../utils/marketStructure.utils.js';

const start = Date.UTC(2026, 0, 1, 0);
const hour = 3_600_000;
const sourceId = 'coinbase-btc-usd';
const provenance = 'synthetic-fixture';
const recordingId = 'coinbase:recorded-session';
const timeframe = (analysis, seconds) =>
  analysis.timeframes.find((item) => item.intervalSeconds === seconds);

const buildTape = () => {
  const normalizer = createCoinbaseSpotNormalizer();
  const records = [];
  const append = (input) => {
    const ordinal = records.length + 1;
    records.push({
      schemaVersion: 'event-source-record-v1',
      sourceId: recordingId,
      sourceKind: 'coinbase',
      id: 'frame-' + ordinal,
      captureSequence: 1,
      ordinal,
      provenance,
      receivedAt: input.receivedAt,
      availableAt: input.receivedAt,
      input,
      normalized: normalizer.apply(input),
    });
  };
  const connection = (connectionId, offset, state) =>
    append({ kind: 'connection', connectionId, state, receivedAt: start + offset });
  const frame = (connectionId, offset, message) =>
    append({
      kind: 'message',
      connectionId,
      receivedAt: start + offset,
      payload: JSON.stringify({
        product_id: 'BTC-USD',
        time: new Date(start + offset).toISOString(),
        ...message,
      }),
    });
  const subscribe = (connectionId, offset) => {
    connection(connectionId, offset, 'connected');
    frame(connectionId, offset, {
      type: 'subscriptions',
      channels: ['matches', 'heartbeat', 'ticker', 'level2_batch'].map((name) => ({
        name,
        product_ids: ['BTC-USD'],
      })),
    });
  };
  const heartbeat = (connectionId, offset, tradeId) =>
    frame(connectionId, offset, { type: 'heartbeat', last_trade_id: tradeId });
  const trade = (connectionId, offset, tradeId, price) =>
    frame(connectionId, offset, {
      type: 'match',
      trade_id: tradeId,
      price,
      size: '1',
      side: 'sell',
    });

  subscribe(1, -1500);
  heartbeat(1, -1000, 40);
  heartbeat(1, 1000, 40);
  trade(1, 1600, 41, '100');
  heartbeat(1, 4000, 41);
  heartbeat(1, 6000, 41);
  heartbeat(1, 10000, 41);
  connection(1, 10500, 'reconnecting');
  connection(2, 11000, 'connecting');
  subscribe(2, 11500);
  heartbeat(2, 12000, 41);
  heartbeat(2, 14500, 41);
  heartbeat(2, 15200, 41);
  trade(2, 16200, 42, '103');
  heartbeat(2, 17600, 42);
  heartbeat(2, 20000, 42);
  return records;
};

it('selects a proven execution stream, reports measured quiet and starts fresh after reconnect', () => {
  const replay = createMarketReplay({ records: buildTape(), provenance });
  const inspect = (cutoff, connectionId, selectedRecording = recordingId) =>
    timeframe(
      analyzeMarketStructure(replay.asOf(start + cutoff), {
        sourceId,
        construction: 'executions',
        recordingId: selectedRecording,
        connectionId,
      }),
      5,
    );
  expect(inspect(6001, 1)).toMatchObject({
    status: 'observed',
    connectionId: 1,
    recordingId,
    startAt: start,
    endAt: start + 5000,
    consecutiveBars: 1,
    availableAt: start + 6000,
    regime: { close: 100 },
  });
  expect(inspect(6001, 2)).toMatchObject({ status: 'unavailable', swings: null });
  expect(inspect(10001, 1)).toMatchObject({
    status: 'unavailable',
    reason: 'measured_zero_trades',
    consecutiveBars: 0,
    regime: null,
  });
  expect(inspect(20001, 2)).toMatchObject({
    status: 'observed',
    connectionId: 2,
    recordingId,
    startAt: start + 15000,
    endAt: start + 20000,
    consecutiveBars: 1,
    lastPriceEventAt: start + 16200,
    maxInputEventAt: null,
    inputEventTimeReason: 'heartbeat_proof_event_time_unreported',
    regime: { close: 103 },
  });
  expect(inspect(20001, 1)).toMatchObject({ status: 'unavailable', swings: null });
  expect(inspect(20001, 2, 'coinbase:other-session')).toMatchObject({
    status: 'unavailable',
    swings: null,
  });
});

it('warms an hourly native-minute parent on a longer lookback and compares each supported interval', () => {
  const observations = Array.from({ length: 8 }, (_, batch) => {
    const requestAt = start + (batch + 1) * hour;
    const candles = Array.from({ length: 60 }, (_, minute) => {
      const index = batch * 60 + minute;
      const open = 100 + index;
      return [(start + index * 60000) / 1000, open - 0.5, open + 1.5, open, open + 1, 1];
    });
    return projectMarketRecord(
      {
        sourceId,
        kind: 'candles',
        ordinal: batch + 1,
        requestAt,
        receivedAt: requestAt + 200,
        payload: JSON.stringify(candles),
      },
      'coinbase:hourly-poll',
      true,
    );
  }).flat();
  const replay = createMarketReplay({ observations, provenance, lookbackMs: 8 * hour + 1000 });
  const series = { sourceId, construction: 'native-minutes' };
  const beforeWarmup = analyzeMarketStructure(replay.asOf(start + 6 * hour + 200), series);
  expect(timeframe(beforeWarmup, 3600)).toMatchObject({
    consecutiveBars: 6,
    regime: { direction: 'uncertain', reason: 'insufficient_regime_history' },
  });
  expect(beforeWarmup.context.some((pair) => pair.higher.intervalSeconds === 3600)).toBe(false);

  const endAt = start + 8 * hour;
  const cutoff = endAt + 200;
  const analysis = analyzeMarketStructure(replay.asOf(cutoff), series);
  expect(timeframe(analysis, 3600)).toMatchObject({
    status: 'observed',
    consecutiveBars: 8,
    startAt: start,
    endAt,
    availableAt: cutoff,
    regime: {
      direction: 'bullish',
      close: 580,
      descriptors: expect.arrayContaining(['strong-bullish']),
    },
  });
  expect(
    analysis.context.map(({ lower, higher }) => [lower.intervalSeconds, higher.intervalSeconds]),
  ).toEqual([
    [60, 180],
    [180, 300],
    [300, 900],
    [900, 3600],
  ]);
  for (const pair of analysis.context) {
    expect(pair).toMatchObject({
      ...series,
      alignment: 'aligned',
      lowerRole: 'with-parent-trend',
      availableAt: cutoff,
      lower: { endAt, direction: 'bullish', close: 580 },
      higher: { endAt, direction: 'bullish', close: 580 },
    });
  }
});
