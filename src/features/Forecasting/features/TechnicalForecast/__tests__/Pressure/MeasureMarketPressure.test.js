import { buildMarketSnapshot } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { projectMarketRecord } from '@/services/research/marketFoundation/marketRecording.service';
import { createCoinbaseTrades } from '@/services/coinbase/stream/coinbaseTrades.service';
import { createDerivativesMarket } from '@/services/derivatives/derivativesMarket.service';
import { analyzeMarketPressure, measureAbsorptionWindow } from '../../utils/marketPressure.utils';

const origin = Date.UTC(2026, 0, 1);
const spot = 'coinbase-btc-usd',
  futures = 'bybit-btcusdt';
const provenance = 'synthetic-fixture';
const observation = (sourceId, kind, ms, fields = {}) => ({
  sourceId,
  kind,
  instrument: sourceId === spot ? 'BTC-USD' : 'BTCUSDT',
  currency: sourceId === spot ? 'USD' : 'USDT',
  recordingId: 'session-' + sourceId,
  connectionId: 1,
  provenance,
  receiptKind: 'per-message',
  id: kind + '-' + ms,
  eventAt: origin + ms,
  receivedAt: origin + ms,
  ...fields,
});
const trade = (sourceId, ms, id, side, price = 10000, size = 1) =>
  observation(sourceId, 'trade', ms, { tradeId: String(id), side, price, size });
const beat = (ms, tradeId) => observation(spot, 'heartbeat', ms, { tradeId: String(tradeId) });
const tape = (seconds = 66, spotSide = 'sell', futuresSide = 'buy') => {
  const rows = [beat(-1000, 0)];
  for (let i = 0; i <= seconds; i++) {
    rows.push(
      trade(spot, i * 1000 - 100, i + 1, spotSide),
      beat(i * 1000, i + 1),
      trade(futures, i * 1000 - 50, i + 1, futuresSide),
    );
  }
  return rows;
};
const snapshot = (rows, ms = 66000) =>
  buildMarketSnapshot({ observations: rows, decisionAt: origin + ms, provenance });
const analyze = (rows, ms) => analyzeMarketPressure(snapshot(rows, ms));
const rawBybit = (topic, ms, entries, ordinal, acceptance = {}) =>
  projectMarketRecord(
    {
      sourceId: futures,
      kind: 'frame',
      subscribed: true,
      ...acceptance,
      receivedAt: origin + ms,
      ordinal,
      payload: JSON.stringify({
        topic: topic + '.BTCUSDT',
        type: 'snapshot',
        ts: origin + ms,
        data: entries,
      }),
    },
    'session-bybit',
    true,
  );

describe('Read market-pressure evidence from causal venue recordings', () => {
  it('issues the same 30-second tape evidence for the recording study and the full confirmation engine', () => {
    for (const rows of [tape(66), tape(10), []]) {
      const decision = snapshot(rows);
      const { venues } = analyzeMarketPressure(decision);
      for (const id of [spot, futures]) {
        expect(venues[id].windows[30]).toMatchObject(measureAbsorptionWindow(decision, id, 30));
      }
    }
  });
  it('preserves spot/futures signs, units, dates and opposed evidence independently', () => {
    const result = analyze(tape());
    const s = result.venues[spot],
      f = result.venues[futures];
    expect(s.windows[15].flow).toMatchObject({
      quality: 'verified',
      signedBtc: -15,
      totalBtc: 15,
      imbalance: -1,
    });
    expect(f.windows[15].flow).toMatchObject({ quality: 'observed', signedBtc: 15 });
    expect(f.continuity).toBe('unverified-cross-sequence');
    expect(result.crossVenue[15]).toMatchObject({
      available: true,
      flowAgreement: 'divergent',
      direction: 'neutral',
      returnAgreement: 'neutral',
    });
    expect(result.cues).toContainEqual(
      expect.objectContaining({
        family: 'spot-flow',
        sourceId: spot,
        seconds: 15,
        metric: 'aggressorImbalance',
        unit: 'ratio',
        direction: 'bearish',
        endAt: origin + 66000,
      }),
    );
    expect(s.cvd).toMatchObject({ available: true, resetAt: origin - 1000, btc: -67 });
    expect(s.health).toMatchObject({
      sourceAgeMs: 0,
      receiptAgeMs: 0,
      maxInputAvailableAt: origin + 66000,
    });
    expect(f.windows[120].flow).toMatchObject({
      available: false,
      reason: 'insufficient_observed_trade_history',
    });
    expect(s.windows[300].flow).toMatchObject({
      available: false,
      reason: 'unproven_trade_continuity',
    });
  });
  it.each([
    ['sell', 'bullish'],
    ['buy', 'bearish'],
  ])(
    'detects opposing absorption for persistent %s flow only when price resists it',
    (side, direction) => {
      const rows = tape(66, side, side);
      const fixed = analyze(rows);
      expect(fixed.venues[spot].windows[15].absorption).toMatchObject({
        available: true,
        candidate: true,
        direction,
      });
      expect(fixed.crossVenue[15].flowAgreement).toBe('aligned');
      const responding = rows.map((row) =>
        row.kind === 'trade'
          ? { ...row, price: 10000 + ((side === 'buy' ? 1 : -1) * (row.eventAt - origin)) / 1000 }
          : row,
      );
      const window = analyze(responding).venues[spot].windows[15];
      expect(window.response.bpsPerSignedBtc).toBeGreaterThan(0);
      expect(window.absorption).toMatchObject({
        available: true,
        candidate: false,
        direction: null,
      });
      const reversal = rows.map((row) =>
        row.kind === 'trade' && row.eventAt > origin + 59000
          ? { ...row, side: side === 'sell' ? 'buy' : 'sell' }
          : row,
      );
      expect(analyze(reversal).venues[spot].windows[15].absorption.candidate).toBe(false);
    },
  );
  it('builds all trailing pressure windows and volume-weighted transaction prices from the actual tape', () => {
    const rows = tape(905);
    rows.forEach((row) => {
      if (row.kind === 'trade' && row.eventAt > origin + 904000) {
        row.size = 2;
        row.price = 10300;
      }
    });
    const venue = analyze(rows, 905000).venues[spot];
    expect(Object.keys(venue.windows).map(Number)).toEqual([5, 15, 30, 60, 120, 180, 300]);
    for (const seconds of [60, 300, 900]) {
      const value = venue.vwap[seconds];
      expect(value).toMatchObject({ quality: 'verified', volumeBtc: seconds + 1, count: seconds });
      expect(value.price).toBeCloseTo((10000 * (seconds - 1) + 20600) / (seconds + 1), 8);
      expect(value.deviationBps).toBeCloseTo((10300 / value.price - 1) * 10000, 8);
    }
    expect(venue.windows[60].largeTrades).toMatchObject({
      available: true,
      referenceCount: 60,
      thresholdBtc: 1,
    });
  });
  it('measures strengthening selling against its disjoint prior window both with and without falling prices', () => {
    const rows = tape().map((row) =>
      row.kind === 'trade' && row.eventAt > origin + 61000 ? { ...row, size: 3 } : row,
    );
    for (const responsive of [true, false]) {
      const priced = rows.map((row) =>
        responsive && row.kind === 'trade'
          ? { ...row, price: 10000 - (row.eventAt - origin) / 1000 }
          : row,
      );
      const window = analyze(priced).venues[spot].windows[5];
      expect(window.flow.acceleration).toMatchObject({
        available: true,
        priorSignedBtc: -5,
        signedRateChangeBtcPerSecond: -2,
        signedBtcPerSecondSquared: -0.4,
      });
      expect(window.absorption.candidate).toBe(!responsive);
    }
  });
  it('distinguishes verified quiet spot from sparse Bybit executions and missing signed or price data', () => {
    const rows = [
      beat(-1000, 9),
      beat(0, 9),
      beat(2500, 9),
      beat(5000, 9),
      trade(futures, 0, 1, 'buy'),
    ];
    const result = analyze(rows, 5000);
    expect(result.venues[spot].windows[5].flow).toMatchObject({
      available: true,
      totalBtc: 0,
      imbalance: null,
    });
    expect(result.venues[spot].windows[5].response.reason).toBe('missing_boundary_trade');
    expect(result.venues[futures].windows[5].flow).toMatchObject({
      available: false,
      reason: 'no_observed_executions',
    });
    expect(result.venues[futures].cvd.available).toBe(false);
    const unclassified = tape().map((row) =>
      row.sourceId === spot && row.kind === 'trade' && row.eventAt > origin + 65000
        ? { ...row, side: null }
        : row,
    );
    const venue = analyze(unclassified).venues[spot];
    expect(venue.windows[5].flow.reason).toBe('unknown_aggressor_side');
    expect(venue.vwap[60].available).toBe(true);
  });
  it('invalidates missing IDs, explicit gaps and stale clocks, then warms up only the recovered segment', () => {
    const rows = tape();
    const missing = rows.filter(
      (row) => !(row.sourceId === spot && row.kind === 'trade' && row.tradeId === '65'),
    );
    expect(analyze(missing).venues[spot].windows[5].flow.reason).toBe('unproven_trade_continuity');
    expect(analyze(rows, 72700).venues[spot].windows[5].flow.reason).toBe('stale_tape');
    const gap = observation(spot, 'gap', 56001, { reason: 'sequence_gap' });
    const recovered = analyze([...rows, gap]).venues[spot];
    expect(recovered.windows[5].flow.signedBtc).toBe(-5);
    expect(recovered.windows[15].flow.reason).toBe('unproven_trade_continuity');
    expect(recovered.cvd.resetAt).toBeGreaterThan(gap.eventAt);
    const boundary = analyze([...rows, observation(spot, 'gap', 66000, { reason: 'disconnect' })]);
    expect(boundary.venues[spot].windows[5].flow.reason).toBe('feed_gap');
    const regressed = rows.map((row) =>
      row.sourceId === futures ? { ...row, sequence: row.eventAt > origin + 65000 ? 1 : 100 } : row,
    );
    expect(analyze(regressed).venues[futures].windows[15].flow.reason).toBe(
      'trade_sequence_regression',
    );
  });
  it('withholds absorption at the receipt of a rejected Bybit frame before the reconnect gap arrives', () => {
    const execution = (ms) => ({
      T: origin + ms,
      s: 'BTCUSDT',
      i: String(ms),
      S: 'Sell',
      v: '1',
      p: '100',
    });
    const prior = [29_000, 35_000, 45_000, 50_000, 59_000].flatMap((ms, index) =>
      rawBybit('publicTrade', ms, [execution(ms)], index + 1),
    );
    const gap = projectMarketRecord(
      { kind: 'gap', sourceId: futures, receivedAt: origin + 60_001, ordinal: 7 },
      'session-bybit',
      true,
    );
    for (const accepted of [false, 'false', null]) {
      const frame = rawBybit('publicTrade', 60_000, [execution(60_000)], 6, { accepted });
      const rows = [...prior, ...frame, ...gap];
      expect(measureAbsorptionWindow(snapshot(rows, 59_999), futures, 30).absorption).toMatchObject(
        {
          candidate: true,
          direction: 'bullish',
        },
      );
      expect(measureAbsorptionWindow(snapshot(rows, 60_000), futures, 30).absorption).toEqual({
        available: false,
        reason: 'feed_gap',
      });
    }
  });
  it('rejects future arrivals, mixed provenance, ambiguous parallel streams and corrupt serialized evidence', () => {
    const current = snapshot(tape());
    const clean = analyzeMarketPressure(current);
    const additions = [
      trade(spot, 66200, 800, 'buy'),
      { ...trade(spot, 65050, 801, 'buy'), receivedAt: origin + 67000 },
      { ...trade(spot, 65051, 802, 'buy'), availableAt: origin + 67000 },
      { ...trade(spot, 65052, 803, 'buy'), provenance: 'original-recording' },
      { ...trade(spot, -9999999, 804, 'buy') },
    ];
    expect(
      analyzeMarketPressure({ ...current, observations: [...current.observations, ...additions] }),
    ).toEqual(clean);
    const other = {
      ...trade(spot, 65999, 800, 'buy'),
      availableAt: origin + 65999,
      recordingId: 'second-recorder',
    };
    expect(
      analyzeMarketPressure({ ...current, observations: [...current.observations, other] }).venues[
        spot
      ].health.reason,
    ).toBe('ambiguous_recording_streams');
    expect(
      analyzeMarketPressure({ ...current, quality: undefined }).venues[spot].health.reason,
    ).toBe('missing_snapshot_quality');
    expect(
      analyzeMarketPressure({ ...current, observations: undefined }).venues[spot].health.reason,
    ).toBe('missing_observation_history');
    expect(
      analyzeMarketPressure({ ...current, quality: { exclusions: { conflicting_record_id: 1 } } })
        .cues,
    ).toEqual([]);
  });
  it('rebuilds level-2 order sizes with a receipt-only seed, gross two-sided depth changes and gap resets', () => {
    const seed = observation(spot, 'depth', 0, {
      eventAt: null,
      receiptKind: 'local-only',
      bids: [{ price: 9999, size: 4 }],
      asks: [{ price: 10001, size: 2 }],
    });
    const update = (ms, side, price, size) =>
      observation(spot, 'depth', ms, { changes: [{ side, price, size }] });
    const rows = [
      seed,
      update(1000, 'buy', 9999, 4),
      update(4000, 'sell', 10001, 5),
      update(5000, 'sell', 10001, 2),
      update(6000, 'buy', 9999, 8),
    ];
    expect(analyze([seed], 0).venues[spot].windows[5].depth.reason).toBe(
      'missing_timed_depth_update',
    );
    const depth = analyze(rows, 6000).venues[spot].windows[5].depth;
    expect(depth).toMatchObject({
      quality: 'observed',
      bands: { 10: { bidBtc: 8, askBtc: 2 } },
      changes: {
        bidChangeBtc: 4,
        askChangeBtc: 0,
        bidReplenishmentBtcPerSecond: 0.8,
        askReplenishmentBtcPerSecond: 0.6,
        askDepletionBtcPerSecond: 0.6,
      },
    });
    expect(depth.changes.imbalanceChange).toBeCloseTo(0.6 - 1 / 3);
    expect(analyze([...rows, beat(-6666, 9)], 6000).venues[spot].windows[5].depth).toEqual(depth);
    expect(
      analyze([...rows, observation(spot, 'gap', 4500, { reason: 'disconnect' })], 6000).venues[
        spot
      ].windows[5].depth.reason,
    ).toBe('missing_depth_snapshot');
    expect(analyze(rows, 16666).venues[spot].windows[5].depth.reason).toBe('stale_depth');
    expect(
      analyze([...rows, update(20000, 'sell', 10001, 4)], 20000).venues[spot].windows[5].depth
        .reason,
    ).toBe('stale_depth_baseline');
  });
  it('quarantines overflow and clock skew without inventing cross-venue or signed evidence', () => {
    const big = tape().map((row) =>
      row.kind === 'trade' ? { ...row, size: Number.MAX_VALUE } : row,
    );
    const invalid = analyze(big).venues[spot];
    expect(invalid.windows[15].flow.reason).toBe('nonfinite_measurement');
    expect(invalid.vwap[60].reason).toBe('nonfinite_measurement');
    expect(invalid.windows[15].absorption.available).toBe(false);
    const skewed = tape().map((row) =>
      row.sourceId === futures ? { ...row, receivedAt: row.receivedAt + 2000 } : row,
    );
    expect(analyze(skewed).crossVenue[15].reason).toBe('unaligned_venue_clocks');
  });
  it('checks every Coinbase marker at source precision and preserves exact fractional window membership', () => {
    const rows = tape(12);
    const exact = (row, at, ns) => ({
      ...row,
      eventAt: origin + at,
      receivedAt: origin + at + 1,
      eventTimeNanoseconds: String(BigInt(origin + at) * 1000000n + BigInt(ns)),
    });
    // Trade 8 falls just after the left boundary (7.000 ms on this fixture's seconds grid).
    const adjusted = rows.map((row) =>
      row.sourceId === spot && row.kind === 'trade' && row.tradeId === '8'
        ? exact(row, 7000, 100)
        : row.kind === 'heartbeat' && row.eventAt === origin + 7000
          ? exact(row, 7000, 200)
          : row,
    );
    expect(analyze(adjusted, 12000).venues[spot].windows[5].flow.signedBtc).toBe(-6);
    const contradicted = adjusted.map((row) =>
      row.kind === 'heartbeat' && row.eventAt === origin + 7000 ? exact(row, 7000, 50) : row,
    );
    expect(analyze(contradicted, 12000).venues[spot].windows[5].flow.reason).toBe(
      'contradictory_trade_marker',
    );
  });
  it('replays tied Bybit executions in recorded frame and entry order for flow and boundary prices', () => {
    const frame = (ms, ordinal, sequences) =>
      rawBybit(
        'publicTrade',
        ms,
        sequences.map((seq, index) => ({
          s: 'BTCUSDT',
          T: origin + ms,
          S: 'Sell',
          v: '1',
          p: String(10_000 + index),
          i: ordinal + '-' + index,
          seq,
        })),
        ordinal,
      );
    const rows = [
      ...frame(0, 8, [100]),
      ...frame(10_000, 9, [101]),
      ...frame(10_000, 10, [102]),
      ...frame(
        29_999,
        11,
        Array.from({ length: 12 }, (_, index) => index + 103),
      ),
    ];
    const decision = snapshot(rows.toReversed(), 30_000);
    // Older v1 snapshots may carry the tied rows in lexical ID order.
    decision.observations.sort((left, right) => left.id.localeCompare(right.id));
    const window = analyzeMarketPressure(decision).venues[futures].windows[30];
    expect(window.flow).toMatchObject({ quality: 'observed', tradeCount: 14, signedBtc: -14 });
    expect(window.response).toMatchObject({ startPrice: 10_000, endPrice: 10_011 });
    expect(window.absorption).toMatchObject({ candidate: true, direction: 'bullish' });

    const regression = [...rows, ...frame(29_999, 12, [109])];
    expect(analyze(regression, 30_000).venues[futures].windows[30].flow.reason).toBe(
      'trade_sequence_regression',
    );
  });
  it('uses explicit OI updates and side-correct reported liquidations from original raw frame projections', () => {
    const rows = [];
    for (let i = 0; i <= 10; i++)
      rows.push(
        ...rawBybit(
          'publicTrade',
          i * 1000,
          [{ s: 'BTCUSDT', T: origin + i * 1000, S: 'Sell', v: '1', p: '10000', i: 'id' + i }],
          i + 1,
        ),
      );
    const tick = (ms, oi, ordinal) =>
      rawBybit(
        'tickers',
        ms,
        { symbol: 'BTCUSDT', lastPrice: '10000', ...(oi ? { openInterest: oi } : {}) },
        ordinal,
      );
    const liq = (ms, side, size, ordinal) =>
      rawBybit(
        'allLiquidation',
        ms,
        [{ s: 'BTCUSDT', T: origin + ms, S: side, v: size, p: '9000' }],
        ordinal,
      );
    rows.push(
      ...tick(5000, '50', 101),
      ...tick(10000, '52', 102),
      ...liq(3000, 'Buy', '1', 103),
      ...liq(7000, 'Buy', '3', 104),
      ...liq(9100, 'Sell', '2', 105),
    );
    const window = analyze(rows, 10000).venues[futures].windows[5];
    expect(window.openInterest).toMatchObject({
      available: true,
      changeBtc: 2,
      changeFraction: 0.04,
    });
    expect(window.liquidations).toMatchObject({
      available: true,
      longBtc: 3,
      shortBtc: 2,
      count: 2,
      acceleration: { available: true },
    });
    expect(window.liquidations.acceleration.longBtcPerSecondSquared).toBeCloseTo(0.08);
    expect(window.depth.reason).toBe('no_subscribed_futures_book');
    const withoutOi = rows.filter(
      (row) => row.kind !== 'openInterest' || row.eventAt < origin + 10000,
    );
    expect(
      analyze([...withoutOi, ...tick(10000, null, 110)], 10000).venues[futures].windows[5]
        .openInterest.reason,
    ).toBe('missing_distinct_oi_endpoints');
    expect(
      analyze(
        rows.filter((row) => row.kind !== 'liquidation'),
        10000,
      ).venues[futures].windows[5].liquidations.reason,
    ).toBe('no_venue_liquidation_reports');
  });
  it('measures five-second observed lead/lag under exchange and receipt clocks', () => {
    const prices = [
      10000, 10050, 10010, 10001, 10060, 10015, 10042, 10090, 10033, 10055, 10070, 10008, 10045,
      10080,
    ];
    const rows = tape(65).map((row) => {
      if (row.kind !== 'trade') return row;
      const i = Math.max(
        0,
        Math.floor((row.eventAt - origin + 200) / 5000) - (row.sourceId === futures ? 1 : 0),
      );
      return { ...row, price: prices[i] };
    });
    const pair = analyze(rows, 65000).crossVenue[60];
    expect(pair.leadLag).toMatchObject({ available: true, leader: 'coinbase', lagMs: 5000 });
    expect(pair.residualBasis.reason).toBe('missing_contemporaneous_usdt_usd_conversion');
    expect(analyze(tape(), 66000).crossVenue[60].leadLag.reason).toBe('constant_paired_returns');
  });
  it('extends each exchange adapter explicitly while the incumbent window set stays compatible', () => {
    const depth = { available: false };
    const regular = createCoinbaseTrades(),
      extended = createCoinbaseTrades({ extendedWindows: true });
    for (let i = 0; i <= 305; i++) {
      const ms = origin + i * 1000;
      const heartbeat = { type: 'heartbeat', time: new Date(ms).toISOString(), last_trade_id: 9 };
      regular.apply(heartbeat, ms);
      extended.apply(heartbeat, ms);
    }
    expect(Object.keys(regular.getSnapshot(origin + 305000, depth).windows)).toEqual([
      '15',
      '60',
      '180',
    ]);
    expect(extended.getSnapshot(origin + 305000, depth).windows[300]).toMatchObject({
      available: true,
      totalBtc: 0,
    });
    const derivatives = createDerivativesMarket({ extendedWindows: true });
    derivatives.beginCoverage(origin);
    for (const ms of [1000, 300000])
      derivatives.apply(
        {
          ts: origin + ms,
          topic: 'publicTrade.BTCUSDT',
          data: [{ s: 'BTCUSDT', T: origin + ms, S: 'Buy', v: '1', p: '10000', i: 'trade' + ms }],
        },
        origin + ms,
      );
    expect(derivatives.getSnapshot(origin + 300000, true).windows[300]).toMatchObject({
      available: true,
      signedBtc: 2,
    });
    expect(Object.keys(createDerivativesMarket().getSnapshot(origin, false).windows)).toEqual([
      '15',
      '60',
      '180',
    ]);
  });
});
