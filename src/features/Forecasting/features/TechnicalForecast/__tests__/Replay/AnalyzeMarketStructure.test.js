import {
  buildMarketSnapshot,
  createMarketReplay,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import { analyzeMarketStructure } from '../../utils/marketStructure.utils';

const start = Date.UTC(2026, 8, 15, 1);
const minute = 60_000;
const provenance = 'synthetic-fixture';
const coinbase = { sourceId: 'coinbase-btc-usd', construction: 'native-minutes' };
const prices = [100, 102, 106, 103, 101, 105, 111, 106, 104, 108, 115, 110, 107, 102, 97, 101];
const candles = prices.map((close, i) => {
  const startAt = start + i * minute;
  const endAt = startAt + minute;
  return {
    kind: 'candle',
    sourceId: coinbase.sourceId,
    instrument: 'BTC-USD',
    currency: 'USD',
    id: 'minute-' + i,
    recordingId: 'cb',
    provenance,
    startAt,
    endAt,
    eventAt: endAt,
    receivedAt: endAt + 200,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 5,
  };
});
const build = (observations, decisionAt) =>
  buildMarketSnapshot({ observations, decisionAt, provenance });
const frame = (analysis, seconds = 60) =>
  analysis.timeframes.find((item) => item.intervalSeconds === seconds);

describe('Analyze a market snapshot without a contract', () => {
  it('replays every receipt prefix, including an amendment after an issued pivot', () => {
    const original = candles[2];
    const correction = {
      ...original,
      id: 'amended-high',
      high: 112,
      revision: 2,
      amendedAt: candles[9].endAt + 500,
      receivedAt: candles[9].endAt + 500,
    };
    const archive = [...candles, correction];
    const replay = createMarketReplay({ observations: archive, provenance });
    const cutoffs = [...new Set(archive.map((row) => row.receivedAt))].sort((a, b) => a - b);
    for (const cutoff of cutoffs) {
      const prefix = archive.filter((row) => row.receivedAt <= cutoff);
      expect(analyzeMarketStructure(replay.asOf(cutoff), coinbase)).toEqual(
        analyzeMarketStructure(build(prefix, cutoff), coinbase),
      );
    }
    const before = frame(analyzeMarketStructure(replay.asOf(correction.receivedAt - 1), coinbase));
    const after = frame(analyzeMarketStructure(replay.asOf(correction.receivedAt), coinbase));
    expect(before.swings.pivots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ price: 107, pivotAt: original.startAt, status: 'confirmed' }),
      ]),
    );
    expect(after.swings.pivots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          price: 112,
          pivotAt: original.startAt,
          firstObservableAt: correction.receivedAt,
        }),
      ]),
    );
    expect(
      before.swings.pivots.find(
        (pivot) => pivot.kind === 'high' && pivot.pivotAt === original.startAt,
      ).price,
    ).toBe(107);
  });

  it('uses the prior completed bar briefly at publication, then resets on an unfilled slot', () => {
    const cutoff = candles[9].endAt;
    const missing = candles.filter((row) => row !== candles[9]);
    const early = frame(analyzeMarketStructure(build(missing, cutoff), coinbase));
    expect(early).toMatchObject({
      endAt: cutoff - minute,
      awaitingPublication: true,
      consecutiveBars: 9,
    });
    const expired = frame(analyzeMarketStructure(build(missing, cutoff + 5000), coinbase));
    expect(expired).toMatchObject({
      reason: 'missing_bar',
      regime: null,
      swings: null,
      levels: null,
    });
    const resumed = frame(analyzeMarketStructure(build(missing, candles[11].receivedAt), coinbase));
    expect(resumed).toMatchObject({
      consecutiveBars: 2,
      historyBoundary: 'missing_bar',
      swings: { pivots: [] },
    });
    const empty = analyzeMarketStructure(build([], cutoff));
    expect(empty.context).toEqual([]);
    expect(empty.timeframes.every((item) => item.status === 'unavailable')).toBe(true);
  });

  it('ignores contract metadata, separates constructions, and rejects conflicting or malformed complete bars', () => {
    const cutoff = candles.at(-1).receivedAt;
    const snapshot = build(candles, cutoff);
    const marketOnly = analyzeMarketStructure(snapshot, coinbase);
    const inject = { target: 123456, side: 'YES', ticker: 'unrelated', probability: 1 };
    const contaminated = {
      ...snapshot,
      ...inject,
      anchor: inject,
      sources: inject,
      bars: Object.fromEntries(
        Object.entries(snapshot.bars).map(([seconds, rows]) => [
          seconds,
          rows.map((row) => ({ ...row, ...inject, contract: inject })),
        ]),
      ),
    };
    expect(analyzeMarketStructure(contaminated, { ...coinbase, ...inject })).toEqual(marketOnly);
    expect(analyzeMarketStructure(snapshot)).toEqual(marketOnly);
    expect(
      frame(analyzeMarketStructure(snapshot, { ...coinbase, construction: 'trade-history' })),
    ).toMatchObject({
      reason: 'missing_bar',
      swings: null,
    });
    expect(() =>
      analyzeMarketStructure(snapshot, { ...coinbase, construction: 'executions' }),
    ).toThrow();
    const latest = snapshot.bars[60].at(-1);
    for (const [change, reason] of [
      [{ low: NaN }, 'invalid_ohlc'],
      [{ sampleCount: 0 }, 'unverified_coverage'],
      [{ availableAt: cutoff + 1 }, 'invalid_bar_clock'],
      [{ revisionCutoff: cutoff + 1 }, 'invalid_bar_metadata'],
    ]) {
      const modified = {
        ...snapshot,
        bars: {
          ...snapshot.bars,
          60: [...snapshot.bars[60].slice(0, -1), { ...latest, ...change }],
        },
      };
      expect(frame(analyzeMarketStructure(modified, coinbase))).toMatchObject({
        status: 'unavailable',
        reason,
      });
    }
    const duplicate = {
      ...snapshot,
      bars: { ...snapshot.bars, 60: [...snapshot.bars[60], latest] },
    };
    expect(frame(analyzeMarketStructure(duplicate, coinbase)).reason).toBe('duplicate_bar');
    expect(analyzeMarketStructure(build([...candles].reverse(), cutoff), coinbase)).toEqual(
      marketOnly,
    );
  });
});
