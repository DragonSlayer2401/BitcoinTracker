/** @jest-environment node */

import { pressureDefinition } from '@/features/MarketData/utils/marketPressure.utils';
import { compareSharedFailures, readSharedSignals } from '../../utils/sharedFailures.utils';

const minute = 60_000;
const first = Date.UTC(2026, 0, 1);

const opening = (index, direction, outcome) => {
  const startsAt = first + index * 15 * minute;
  const endAt = startsAt - minute;
  const decisionAt = endAt + 200;
  const zone = (role, lower) => ({
    id: role,
    role,
    lower,
    upper: lower + 1,
    intervalSeconds: 60,
    version: 1,
    kind: 'zone',
    availableAt: decisionAt,
    atr: 2,
    reaction: null,
  });
  return {
    startsAt,
    decisionAt,
    direction,
    v2Direction: direction,
    outcome,
    technical: {
      decisionAt,
      trend: { side: direction, targetStartsAt: startsAt, method: 'primary_path_trend' },
      thesis: { scenario: direction === 'UP' ? 'trend_up' : 'trend_down' },
      anchor: { price: 100, eventAt: endAt, availableAt: decisionAt },
      pricePaths: {
        decisionAt,
        evidence: {
          frameEndAt: endAt,
          frameAvailableAt: decisionAt,
          parentRegime: 'bearish',
          recentMove: 2,
          descriptors: ['exhaustion', 'possible-reversal', 'expansion', 'conflicting'],
          boundaries: [zone('support', 94), zone('resistance', 100.5)],
        },
      },
      marketPressure: {
        source: 'coinbase-btc-usd',
        definition: pressureDefinition,
        capturedAt: decisionAt,
        windows: [
          {
            startAt: endAt - 15_000,
            endAt,
            availableAt: decisionAt,
            moveBps: 1,
            buyBtc: 1,
            sellBtc: 4,
          },
        ],
      },
    },
  };
};

describe('Compare cutoff evidence for agreements with verified outcomes', () => {
  it('separates shared misses and wins, excluding disagreements, skips and pending outcomes', () => {
    const miss = opening(0, 'UP', 'DOWN');
    miss.technical.pricePaths.evidence.boundaries[1].reaction = 'failed-breakout';
    const win = opening(1, 'DOWN', 'DOWN');
    win.technical.pricePaths.evidence.descriptors = [];
    const report = compareSharedFailures([
      miss,
      win,
      { ...opening(2, 'UP', 'UP'), technical: null },
      { ...opening(3, 'UP', 'UP'), v2Direction: 'DOWN' },
      opening(4, null, 'DOWN'),
      opening(5, 'DOWN', null),
    ]);
    expect(report.bothIncorrect).toBe(1);
    expect(report.bothCorrect).toBe(2);
    for (const name of [
      'exhaustion',
      'possibleReversal',
      'failedBreak',
      'regimeConflict',
      'opposingParent',
      'opposingSpot',
      'followingMove',
      'expansion',
    ]) {
      expect(report.signals[name]).toMatchObject({
        bothIncorrect: { count: 1, observed: 1, missing: 0, rate: 1 },
        bothCorrect: { count: 0, observed: 1, missing: 1, rate: 0 },
        rateDifference: 1,
      });
    }
    expect(report.signals.nearResistance.bothIncorrect.rate).toBe(1);
    expect(report.signals.nearSupport.bothIncorrect.rate).toBe(0);
    expect(report.signals.rangeReentry.bothIncorrect.rate).toBeNull();
    expect(report.signals.rangeReentry.rateDifference).toBeNull();
  });

  it('reads slowing chart momentum and a pending regime change from a matched original packet', () => {
    const row = opening(0, 'DOWN', 'UP');
    const { technical } = row;
    technical.series = {
      sourceId: 'coinbase-btc-usd',
      construction: 'native-minutes',
      instrument: 'BTC-USD',
    };
    technical.chart = {
      roundHorizon: {
        intervalSeconds: 300,
        horizonSeconds: 900,
        confirmations: {
          vwapBasis: 'five-bar-HLC3-volume-weighted',
          candleVwap: 101,
          ema9Change: -1,
          ema9Acceleration: 0.5,
          obvChange: -5,
        },
      },
    };
    technical.marketRegime = {
      endAt: technical.anchor.eventAt,
      availableAt: row.decisionAt,
      price: technical.anchor.price,
      pending: 'choppy',
    };
    expect(readSharedSignals(row)).toMatchObject({
      slowingEma: true,
      pendingRegime: true,
      continuation: true,
    });
    technical.marketRegime.availableAt++;
    technical.chart.roundHorizon.confirmations.ema9Acceleration = null;
    expect(readSharedSignals(row)).toMatchObject({
      slowingEma: null,
      pendingRegime: null,
      continuation: true,
    });
  });

  it('withholds late, stale or absent evidence while keeping unrelated observations', () => {
    const row = opening(0, 'UP', 'DOWN');
    const { technical } = row;
    technical.marketPressure.capturedAt++;
    const frame = technical.pricePaths.evidence;
    frame.parentRegime = 'uncertain';
    frame.boundaries[1].availableAt++;
    expect(readSharedSignals(row)).toMatchObject({
      opposingSpot: null,
      opposingParent: null,
      failedBreak: null,
      nearResistance: null,
      exhaustion: true,
      nearSupport: false,
    });
    frame.frameAvailableAt++;
    expect(readSharedSignals(row).exhaustion).toBeNull();
    technical.anchor.availableAt++;
    expect(Object.values(readSharedSignals(row)).every((flag) => flag === null)).toBe(true);
  });

  it('requires a break and reentry before the cutoff and ignores later path and settlement fields', () => {
    const row = opening(0, 'UP', 'DOWN');
    const bars = Array.from({ length: 35 }, (_, index) => {
      const endAt = row.startsAt - (35 - index) * minute;
      const close = index === 32 ? 102 : 100;
      return {
        startAt: endAt - minute,
        endAt,
        state: 'complete',
        revisionCutoff: row.decisionAt,
        availableAt: row.decisionAt,
        open: 100,
        close,
        high: close + 1,
        low: 99,
      };
    });
    const signals = readSharedSignals({ ...row, bars });
    expect(signals.rangeReentry).toBe(true);
    expect(
      readSharedSignals({ ...row, bars, outcome: 'UP', close: 200, pathBars: bars.slice(0, 15) }),
    ).toEqual(signals);
    bars[32].close = 100;
    expect(readSharedSignals({ ...row, bars }).rangeReentry).toBe(false);
    bars[32].availableAt++;
    expect(readSharedSignals({ ...row, bars }).rangeReentry).toBeNull();
  });
});
