import { createCoinbaseSpotNormalizer } from '@/services/coinbase/recording/coinbaseSpotNormalizer.utils';
import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { buildMarketSnapshot, createMarketReplay } from '../../utils/marketSnapshot.utils';

const start = Date.UTC(2026, 0, 1, 12);
const provenance = 'synthetic-fixture';
const reference = (second, price, options = {}) => ({
  sourceId: 'cf-brti',
  kind: 'reference',
  instrument: 'BRTI',
  currency: 'USD',
  recordingId: 'index-worker',
  provenance,
  id: 'index-' + second,
  eventAt: start + second * 1000,
  receivedAt: start + second * 1000,
  price,
  ...options,
});
const minute = (index, options = {}) => ({
  sourceId: 'coinbase-btc-usd',
  kind: 'candle',
  instrument: 'BTC-USD',
  currency: 'USD',
  recordingId: 'minute-recorder',
  provenance,
  id: 'minute-' + index,
  startAt: start + index * 60000,
  endAt: start + (index + 1) * 60000,
  eventAt: start + (index + 1) * 60000,
  receivedAt: start + (index + 1) * 60000,
  open: 101,
  high: 105,
  low: 99,
  close: 103,
  volume: 2,
  receiptKind: 'batch',
  ...options,
});
const spotQuote = (offset, price, options = {}) => ({
  sourceId: 'coinbase-btc-usd',
  kind: 'quote',
  instrument: 'BTC-USD',
  currency: 'USD',
  recordingId: 'quotes',
  id: 'q' + offset,
  provenance,
  eventAt: start + offset,
  receivedAt: start + offset,
  price,
  ...options,
});
const tape = () => {
  const records = [];
  const normalizer = createCoinbaseSpotNormalizer();
  const append = (input) => {
    const ordinal = records.length + 1;
    records.push({
      schemaVersion: 'event-source-record-v1',
      sourceId: 'coinbase:capture',
      sourceKind: 'coinbase',
      id: 'record-' + ordinal,
      receivedAt: input.receivedAt,
      availableAt: input.receivedAt,
      provenance,
      captureSequence: 1,
      ordinal,
      input,
      normalized: normalizer.apply(input),
    });
  };
  const connect = (offset, state) =>
    append({ kind: 'connection', state, connectionId: 1, receivedAt: start + offset });
  const frame = (offset, message) =>
    append({
      kind: 'message',
      connectionId: 1,
      receivedAt: start + offset,
      payload: JSON.stringify({
        product_id: 'BTC-USD',
        time: new Date(start + offset).toISOString(),
        ...message,
      }),
    });
  const heartbeat = (offset, id) => frame(offset, { type: 'heartbeat', last_trade_id: id });
  const match = (offset, id, price, size) =>
    frame(offset, { type: 'match', trade_id: id, side: 'sell', price, size });
  connect(-1500, 'connected');
  frame(-1500, {
    type: 'subscriptions',
    channels: ['matches', 'heartbeat', 'ticker', 'level2_batch'].map((name) => ({
      name,
      product_ids: ['BTC-USD'],
    })),
  });
  heartbeat(-1000, 10);
  heartbeat(1000, 10);
  match(1600, 11, '100', '1.75');
  match(2000, 12, '102', '0.25');
  heartbeat(4000, 12);
  heartbeat(6000, 12);
  heartbeat(10000, 12);
  return { records, connect, frame, heartbeat, match };
};
const barAt = (snapshot, interval, construction, startAt = start) =>
  snapshot.bars[interval].find(
    (bar) => bar.construction === construction && bar.startAt === startAt,
  );

describe('Build receipt-causal market snapshots across live normalization and recorded replay', () => {
  it('resolves equivalent source decimals across captures while quarantining genuine sub-ULP disagreements', () => {
    const exchange = reference(1, '50000.00');
    const archived = { ...exchange, recordingId: 'sqlite', id: 'archived-price', price: 50000 };
    const different = {
      ...archived,
      id: 'other-price',
      price: '50000.000000000000001',
      receivedAt: start + 2000,
    };
    const malformed = reference(2, Infinity);
    const replay = createMarketReplay({
      observations: [exchange, archived, different, malformed],
      provenance,
    });
    expect(replay.observationsAsOf(start + 1999)).toHaveLength(1);
    expect(replay.asOf(start + 2000).quality.exclusions).toMatchObject({
      conflicting_observations: 1,
      invalid_observation: 1,
    });
    expect(replay.observationsAsOf(start + 2000)).toEqual([]);
  });
  it('retains untimed order-book evidence separately and refuses contradictory heartbeat coverage', () => {
    const feed = tape();
    feed.frame(10500, { type: 'snapshot', bids: [['100', '2']], asks: [['101', '3']] });
    feed.match(11000, 13, '103', '1');
    // A subsequent heartbeat still claims the prior execution ID.
    feed.heartbeat(14000, 12);
    feed.heartbeat(16000, 13);
    const replay = createMarketReplay({ records: feed.records, provenance });
    expect(replay.asOf(start + 10499).receiptOnlyObservations).toEqual([]);
    const snapshot = replay.asOf(start + 16000);
    expect(snapshot.receiptOnlyObservations).toMatchObject([
      {
        kind: 'depth',
        eventAt: null,
        receivedAt: start + 10500,
        reason: 'missing_source_timestamp',
        bids: [{ price: '100', size: '2' }],
        asks: [{ price: '101', size: '3' }],
      },
    ]);
    expect(snapshot.observations.some((row) => row.kind === 'depth')).toBe(false);
    expect(barAt(snapshot, 5, 'executions', start + 10000)).toMatchObject({
      state: 'partial',
      volume: null,
    });
  });

  it('keeps feed outages scoped to a capture and deduplicates repeated liquidation frames by source identity', () => {
    const first = reference(1, 101);
    const duplicate = { ...first, recordingId: 'other-worker', receivedAt: start + 1100 };
    const stopped = {
      ...first,
      id: 'stop',
      kind: 'gap',
      eventAt: start + 1500,
      receivedAt: start + 1500,
      reason: 'capture_stopped',
    };
    const liquidation = {
      kind: 'liquidation',
      sourceId: 'bybit-btcusdt',
      recordingId: 'bybit',
      instrument: 'BTCUSDT',
      currency: 'USDT',
      provenance,
      eventAt: start + 1000,
      receivedAt: start + 1005,
      price: 110,
      size: 3,
      side: 'sell',
      positionSide: 'short',
      id: 'l1',
      sourceEventId: 'frame/0',
    };
    const observations = [
      first,
      duplicate,
      stopped,
      liquidation,
      { ...liquidation, id: 'l2', receivedAt: start + 1010 },
      { ...liquidation, id: 'l3', sourceEventId: 'frame/1' },
    ];
    const snapshot = createMarketReplay({ observations, provenance }).asOf(start + 2000);
    expect(snapshot.anchor).toMatchObject({ recordingId: 'other-worker', price: 101 });
    expect(snapshot.observations.filter((row) => row.kind === 'liquidation')).toHaveLength(2);
    expect(
      createMarketReplay({ observations: [first, stopped], provenance }).asOf(start + 2000).sources[
        'cf-brti'
      ],
    ).toMatchObject({ available: false, reason: 'feed_gap' });
  });

  it('makes a batch available on its actual receipt, keeps index volume absent, and revises only later cutoffs', () => {
    const readings = Array.from({ length: 5 }, (_, i) =>
      reference(i + 1, 100 + i, {
        receivedAt: start + 5100,
        availableAt: start + 5200,
        revision: 1,
      }),
    );
    const correction = reference(3, 115, {
      id: 'correct-3',
      receivedAt: start + 8000,
      amendedAt: start + 7000,
      revision: 2,
    });
    const replay = createMarketReplay({ observations: [...readings, correction], provenance });
    expect(replay.asOf(start + 5199).observations).toEqual([]);
    const before = replay.asOf(start + 5200);
    expect(barAt(before, 5, 'index-seconds')).toMatchObject({
      boundary: '(start,end]',
      state: 'complete',
      open: 100,
      high: 104,
      low: 100,
      close: 104,
      volume: null,
      volumeUnit: null,
      sampleCount: 5,
      expectedSampleCount: 5,
      availableAt: start + 5200,
      revisionCutoff: start + 5200,
    });
    expect(barAt(replay.asOf(start + 8000), 5, 'index-seconds')).toMatchObject({
      high: 115,
      availableAt: start + 8000,
    });
    expect(replay.asOf(start + 5200)).toEqual(before);
    expect(
      replay.observationsAsOf(start + 7999, { startAt: start + 3000, endAt: start + 3000 }),
    ).toMatchObject([{ price: 102 }]);
    expect(
      replay.observationsAsOf(start + 8000, { startAt: start + 3000, endAt: start + 3000 }),
    ).toMatchObject([{ price: 115 }]);
    expect(replay.asOf(start + 5200)).toEqual(
      buildMarketSnapshot({
        observations: readings.reverse(),
        provenance,
        decisionAt: start + 5200,
      }),
    );
  });

  it('reuses Kalshi normalization and ignores contracts, retrospective sources and records before their publication', () => {
    const normalize = createKalshiReferenceNormalizer();
    const input = {
      kind: 'benchmark-rest',
      receivedAt: start + 3000,
      resourcePath: '/cfbenchmarks/values?id=BRTI',
      rawPayload: JSON.stringify({
        data: { payload: [{ id: 'BRTI', time: start + 1000, value: '105.0500' }] },
      }),
    };
    const record = {
      schemaVersion: 'event-source-record-v1',
      sourceId: 'kalshi:capture',
      sourceKind: 'kalshi',
      provenance,
      id: 'record',
      receivedAt: input.receivedAt,
      availableAt: start + 3200,
      input,
      normalized: normalize.apply(input),
    };
    const ignoredContract = {
      ...record,
      id: 'contract',
      input: { ...input, kind: 'market' },
      normalized: { market: { ticker: 'secret-contract', target: 1 } },
    };
    const projected = buildMarketSnapshot({
      records: [record, ignoredContract],
      decisionAt: start + 3200,
      provenance,
      contract: { strike: 10 },
    });
    expect(projected.anchor).toMatchObject({
      price: '105.05',
      revision: 1,
      eventAt: start + 1000,
      receivedAt: start + 3000,
      availableAt: start + 3200,
      receiptKind: 'batch',
    });
    expect(projected).toEqual(
      buildMarketSnapshot({ records: [record], decisionAt: start + 3200, provenance }),
    );
    const wrongCohort = { ...record, provenance: 'retrospective-history' };
    expect(
      createMarketReplay({ records: [wrongCohort, record] }).asOf(start + 3200).anchor,
    ).toBeNull();
    const future = reference(1, 300, { sourcePublishedAt: start + 7000 });
    expect(
      createMarketReplay({ observations: [future], provenance }).asOf(start + 8000).anchor,
    ).toBeNull();
    expect(() => createMarketReplay().asOf('2026-01-01')).toThrow();
    expect(() => createMarketReplay().observationsAsOf(start, { endAt: start + 1 })).toThrow();
  });

  it('quarantines ambiguous observations, duplicates and repeats without letting future receipts affect earlier quality', () => {
    const original = reference(1, 200, { revision: 1 });
    const duplicate = { ...original };
    const conflict = { ...original, price: 250, id: 'other-id', receivedAt: start + 3000 };
    const amendment = {
      ...original,
      id: 'amended',
      price: 210,
      revision: 2,
      receivedAt: start + 5000,
    };
    const other = {
      ...original,
      recordingId: 'other-capture',
      id: 'other-capture',
      price: 230,
      revision: 10,
      receivedAt: start + 4000,
    };
    const observations = [original, duplicate, conflict, other, amendment];
    const replay = createMarketReplay({ observations, provenance });
    expect(replay.asOf(start + 1500)).toEqual(
      buildMarketSnapshot({
        observations: [original, duplicate],
        provenance,
        decisionAt: start + 1500,
      }),
    );
    expect(replay.asOf(start + 1500).quality.exclusions.duplicate_record).toBe(1);
    expect(replay.asOf(start + 3500).quality.exclusions.conflicting_observations).toBe(1);
    expect(replay.asOf(start + 5500).anchor).toBeNull();
    expect(
      createMarketReplay({
        observations: [
          original,
          {
            ...original,
            id: 'same-id-later',
            revision: 2,
            receivedAt: start + 3000,
            repeatOfPreviousValue: true,
          },
        ],
        provenance,
      }).asOf(start + 3500).anchor,
    ).toBeNull();
    const reused = { ...original, price: 222, receivedAt: start + 4000 };
    expect(
      createMarketReplay({ observations: [original, reused], provenance }).asOf(start + 4500)
        .anchor,
    ).toBeNull();
  });

  it('requires original trades and bracketing heartbeats, including measured quiet periods and conflicting executions', () => {
    const feed = tape();
    const complete = createMarketReplay({ records: feed.records, provenance }).asOf(start + 10001);
    expect(barAt(complete, 5, 'executions')).toMatchObject({
      state: 'complete',
      open: 100,
      high: 102,
      low: 100,
      close: 102,
      volume: 2,
      sampleCount: 2,
      availableAt: start + 6000,
    });
    expect(barAt(complete, 5, 'executions', start + 5000)).toMatchObject({
      state: 'complete',
      volume: 0,
      open: null,
      close: null,
      reason: 'measured_zero_trades',
      availableAt: start + 10000,
    });
    const lateProof = createMarketReplay({ records: feed.records, provenance }).asOf(start + 5500);
    expect(barAt(lateProof, 5, 'executions')).toMatchObject({
      state: 'partial',
      volume: null,
      open: null,
      reason: 'unproven_trade_continuity',
    });
    const interrupted = feed.records.filter(
      (record) => record.normalized?.observation?.tradeId !== '11',
    );
    expect(
      barAt(
        buildMarketSnapshot({ records: interrupted, provenance, decisionAt: start + 10001 }),
        5,
        'executions',
      ),
    ).toMatchObject({ state: 'partial', volume: null });
    feed.match(11000, 11, '103', '1.75');
    const conflicted = createMarketReplay({ records: feed.records, provenance });
    expect(barAt(conflicted.asOf(start + 11000), 5, 'executions')).toMatchObject({
      state: 'partial',
      volume: null,
    });
    expect(conflicted.asOf(start + 10001)).toEqual(complete);
  });

  it('reports all native supported intervals, preserves warmup gaps, and never manufactures subminute candles', () => {
    const observations = Array.from({ length: 60 }, (_, i) => minute(i));
    const replay = createMarketReplay({ observations, provenance });
    const snapshot = replay.asOf(start + 3600000);
    expect(Object.keys(snapshot.bars).map(Number)).toEqual([5, 15, 30, 60, 180, 300, 900, 3600]);
    for (const seconds of [5, 15, 30]) expect(snapshot.bars[seconds]).toEqual([]);
    for (const seconds of [60, 180, 300, 900, 3600]) {
      expect(barAt(snapshot, seconds, 'native-minutes')).toMatchObject({
        state: 'complete',
        volume: (2 * seconds) / 60,
        sampleCount: seconds / 60,
      });
    }
    expect(replay.asOf(start + 59000).bars[60]).toEqual([]);
    const partial = buildMarketSnapshot({
      observations: observations.filter((_, i) => i !== 58),
      provenance,
      decisionAt: start + 3600000,
    });
    expect(barAt(partial, 3600, 'native-minutes')).toMatchObject({
      state: 'partial',
      sampleCount: 59,
      expectedSampleCount: 60,
    });
    expect(partial.quality.warmup[60]).toMatchObject([{ consecutiveCompleteBars: 1 }]);
    expect(barAt(replay.asOf(start + 65000), 180, 'native-minutes')).toMatchObject({
      state: 'forming',
      sampleCount: 1,
    });
  });

  it('aligns sources as of their own receipts and keeps contracts, liquidation sides and currencies out of spot basis calculations', () => {
    const futureBase = {
      sourceId: 'bybit-btcusdt',
      recordingId: 'bybit',
      instrument: 'BTCUSDT',
      currency: 'USDT',
      provenance,
      eventAt: start + 5500,
      receivedAt: start + 5600,
      sourcePublishedAt: start + 5550,
    };
    const observations = [
      reference(4, 104),
      spotQuote(4300, 108),
      { ...futureBase, kind: 'quote', id: 'bybit-quote', price: 110 },
      {
        ...futureBase,
        kind: 'liquidation',
        id: 'liq',
        price: 110,
        size: 3,
        side: 'sell',
        positionSide: 'short',
      },
      { ...futureBase, kind: 'openInterest', id: 'oi', openInterest: 0 },
      spotQuote(8200, 118),
    ];
    const replay = createMarketReplay({ observations, provenance });
    const aligned = replay.asOf(start + 6000);
    expect(aligned.anchor.sourceId).toBe('cf-brti');
    expect(aligned.basis).toMatchObject({ value: 4, currency: 'USD' });
    expect(aligned.sources['bybit-btcusdt']).toMatchObject({
      currency: 'USDT',
      basis: 'linear-perpetual',
      available: true,
    });
    expect(aligned.observations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'openInterest', openInterest: 0 }),
        expect.objectContaining({ kind: 'liquidation', positionSide: 'short' }),
      ]),
    );
    expect(replay.asOf(start + 8500).basis.value).toBeNull();
    expect(replay.asOf(start + 9100)).toMatchObject({
      anchor: { sourceId: 'coinbase-btc-usd', price: 118 },
      fallbackReason: 'stale_price',
    });
    const poisoned = observations.map((row) => ({
      ...row,
      contract: { target: 12345 },
      currentSide: 'yes',
      features: { probability: 0.8 },
    }));
    expect(
      buildMarketSnapshot({ observations: poisoned, provenance, decisionAt: start + 6000 }),
    ).toEqual(aligned);
  });
});
