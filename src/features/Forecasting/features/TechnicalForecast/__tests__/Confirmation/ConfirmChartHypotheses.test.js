import { createMarketReplay } from '../../../../../MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { createChartPatternTracker } from '../../utils/chartPatterns.utils.js';
import { createTechnicalConfirmationTracker } from '../../utils/confirmation.utils.js';

const start = Date.UTC(2026, 8, 15);
const minute = 60_000;
const provenance = 'synthetic-fixture';
const spot = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
const candles = (closes) =>
  closes.map((close, i) => ({
    kind: 'candle',
    sourceId: spot.sourceId,
    instrument: 'BTC-USD',
    currency: 'USD',
    id: 'bar-' + i,
    recordingId: 'spot-minute-fixture',
    provenance,
    startAt: start + i * minute,
    endAt: start + (i + 1) * minute,
    eventAt: start + (i + 1) * minute,
    receivedAt: start + (i + 1) * minute,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 5,
  }));
const snapshotOf = (observations, decisionAt) =>
  createMarketReplay({ observations, provenance, lookbackMs: 180 * minute }).asOf(decisionAt);

it.each([
  [1, 'bullish'],
  [-1, 'bearish'],
])('corroborates a %s trend and preserves neutral candle hypotheses', (sign, bias) => {
  const rows = candles(Array.from({ length: 60 }, (_, i) => 500 + sign * i));
  const market = snapshotOf(rows, rows.at(-1).endAt);
  const issued = createTechnicalConfirmationTracker(spot).observe(market);
  expect(issued.chart).toEqual(createChartPatternTracker(spot).observe(market));
  const regime = issued.hypotheses.find(
    (item) => item.kind === 'regime' && item.intervalSeconds === 60,
  );
  expect(regime).toMatchObject({
    bias,
    status: 'corroborated',
    contradictions: [],
    alignment: {
      momentum: 'supporting',
      volume: 'supporting',
      spot: 'unavailable',
      futures: 'unavailable',
    },
    supporters: expect.arrayContaining(['momentum.rsi', 'momentum.emaSpread', 'volume.obvChange']),
    invalidation: { kind: 'seven-bar-extreme' },
  });
  const doji = issued.chart.formations.find(
    (formation) => formation.type === 'doji' && formation.intervalSeconds === 60,
  );
  expect(issued.hypotheses.find(({ id }) => id === doji.id)).toMatchObject({
    kind: 'formation',
    status: 'directionless',
    bias: 'neutral',
    supporters: [],
    contradictions: [],
  });
  const references = issued.evidence.find(({ intervalSeconds }) => intervalSeconds === 60).cues;
  for (const id of regime.supporters)
    expect(references.filter((entry) => entry.id === id)).toHaveLength(1);
  expect(issued.calibrationStatus).toBe('unvalidated');
});

it('abstains on a bullish bounce against its bearish parent and preserves both chart directions', () => {
  const observations = Array.from({ length: 120 }, (_, i) => {
    const second = i + 1;
    return {
      sourceId: 'cf-brti',
      kind: 'reference',
      instrument: 'BRTI',
      currency: 'USD',
      recordingId: 'brti-fixture',
      provenance,
      id: 'index-' + second,
      eventAt: start + second * 1000,
      receivedAt: start + second * 1000,
      price: second <= 90 ? 1000 - 2 * second : 820 + (second - 90) / 2,
    };
  });
  const issued = createTechnicalConfirmationTracker().observe(
    snapshotOf(observations, start + 120000),
  );
  const lower = issued.hypotheses.find(
    (item) => item.kind === 'regime' && item.intervalSeconds === 5,
  );
  expect(lower).toMatchObject({
    bias: 'bullish',
    status: 'abstained',
    contradictions: expect.arrayContaining(['timeframe.parentRegime']),
    alignment: { timeframe: 'contradicting' },
  });
  expect(issued.context[0]).toMatchObject({
    lowerRole: 'possible-retracement',
    higher: { direction: 'bearish' },
  });
});

it('keeps a bullish chart intact under contrary verified spot flow and event-only futures flow', () => {
  const rows = candles(Array.from({ length: 60 }, (_, i) => 500 + i));
  const cutoff = rows.at(-1).endAt;
  const venueRows = [];
  for (let i = 0; i <= 13; i++) {
    const at = cutoff + (i - 13) * 5000;
    const identity = {
      sourceId: spot.sourceId,
      instrument: 'BTC-USD',
      currency: 'USD',
      provenance,
      recordingId: 'spot-tape',
      connectionId: 1,
      receiptKind: 'per-message',
      tradeId: String(i + 1),
    };
    venueRows.push({
      ...identity,
      kind: 'heartbeat',
      id: 'marker-' + i,
      eventAt: at,
      receivedAt: at,
    });
    const trade = {
      ...identity,
      kind: 'trade',
      id: 'trade-' + i,
      eventAt: at - 1000,
      receivedAt: at - 1000,
      price: 570 - i,
      size: 1,
      side: 'sell',
    };
    venueRows.push(trade, {
      ...trade,
      sourceId: 'bybit-btcusdt',
      instrument: 'BTCUSDT',
      currency: 'USDT',
      recordingId: 'futures-tape',
    });
  }
  const issue = (observations, series) =>
    createTechnicalConfirmationTracker(series).observe(snapshotOf(observations, cutoff));
  const observed = issue(
    [...rows, ...venueRows.filter((row) => row.sourceId === 'bybit-btcusdt')],
    spot,
  );
  const verified = issue([...rows, ...venueRows], spot);
  const minuteRegime = (issued) =>
    issued.hypotheses.find(
      (hypothesis) => hypothesis.kind === 'regime' && hypothesis.intervalSeconds === 60,
    );
  expect(verified.chart).toEqual(observed.chart);
  expect(minuteRegime(observed)).toMatchObject({
    bias: 'bullish',
    status: 'corroborated',
    alignment: { futures: 'contradicting' },
  });
  expect(minuteRegime(verified)).toMatchObject({
    bias: 'bullish',
    status: 'abstained',
    contradictions: expect.arrayContaining(['spot.spot-flow.aggressorImbalance']),
    alignment: { spot: 'contradicting' },
  });
  const noChart = issue(venueRows, undefined);
  expect(noChart.pressure.cues.length).toBeGreaterThan(0);
  expect(noChart.hypotheses).toEqual([]);
});

it('preserves issued evidence through replay, a missed close, and a refused cutoff', () => {
  const rows = candles(Array.from({ length: 40 }, (_, i) => 300 + i));
  const cutoff = rows.at(-1).endAt;
  const market = snapshotOf(rows, cutoff);
  const contract = { target: 123456, side: 'YES', probability: 0.99, ticker: 'absent-in-output' };
  const withContract = {
    ...market,
    ...contract,
    observations: market.observations.map((row) => ({ ...row, ...contract })),
    bars: Object.fromEntries(
      Object.entries(market.bars).map(([n, bars]) => [
        n,
        bars.map((bar) => ({ ...bar, ...contract })),
      ]),
    ),
  };
  const tracker = createTechnicalConfirmationTracker(spot);
  const first = tracker.observe(market);
  expect(
    createTechnicalConfirmationTracker({ ...spot, ...contract }).observe(withContract),
  ).toEqual(first);
  expect(() => tracker.observe(market)).toThrow(/strictly increasing/);
  expect(() =>
    tracker.observe({ ...market, decisionAt: cutoff + 1, provenance: 'original-recording' }),
  ).toThrow();
  const missing = tracker.observe(snapshotOf(rows, cutoff + minute + 5000));
  const selected = first.chart.formations.find((pattern) => pattern.intervalSeconds === 60);
  expect(missing.hypotheses.find(({ id }) => id === selected.id)).toMatchObject({
    status: 'closed',
    chartState: 'expired',
    supporters: [],
    contradictions: [],
    invalidation: null,
  });
  expect(Object.isFrozen(first.evidence[0].cues)).toBe(true);
  expect(first.chart.formations.find(({ id }) => id === selected.id).state).toBe('formed');
  expect(JSON.stringify(first)).not.toContain(contract.ticker);
});

it.each([
  [1, 'bullish', '<='],
  [-1, 'bearish', '>='],
])(
  'uses the observed break and broken edge of a neutral formation (%s)',
  (sign, bias, comparison) => {
    const rows = candles([200, 201, 202, 203, 204, 205, 205 + 3 * sign, 205]);
    const tracker = createTechnicalConfirmationTracker(spot);
    const issue = (index) => tracker.observe(snapshotOf(rows, rows[index].endAt));
    const original = issue(5);
    const formation = original.chart.formations.find(
      (record) =>
        record.intervalSeconds === 60 &&
        record.type === 'doji' &&
        record.geometryEndAt === rows[5].endAt,
    );
    const assessment = (issued) => issued.hypotheses.find(({ id }) => id === formation.id);
    expect(assessment(original)).toMatchObject({
      bias: 'neutral',
      status: 'directionless',
      invalidation: null,
    });
    expect(assessment(issue(6))).toMatchObject({
      bias,
      chartState: 'confirmed',
      invalidation: {
        kind: 'return-across-break',
        comparison,
        price: 205 + sign,
        slopePerBar: 0,
        issuedAt: rows[5].endAt,
      },
    });
    expect(assessment(issue(7))).toMatchObject({
      bias,
      chartState: 'failed',
      status: 'closed',
      invalidation: null,
    });
  },
);
