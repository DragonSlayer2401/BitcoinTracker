import { pressureDefinition } from '@/features/MarketData/utils/marketPressure.utils';
import { analyzeTechnicalContext } from '../../utils/technical/technicalContext.utils';

const cutoff = Date.UTC(2026, 0, 1, 12);
const origin = 50000;
const series = (steps, seconds = 60) => {
  let close = origin;
  return steps.map((step, i) => {
    const endAt = cutoff - (steps.length - 1 - i) * seconds * 1000;
    const open = close;
    close += step;
    return {
      startAt: endAt - seconds * 1000,
      endAt,
      availableAt: endAt,
      open,
      close,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      volume: 2,
    };
  });
};

const read = (bars, options = {}) =>
  analyzeTechnicalContext({
    barsBySeconds: { 60: bars },
    cutoff,
    price: bars.at(-1)?.close,
    ...options,
  });

const packet = (side, moveBps, previous = false) => {
  const row = (imbalance, move, delta) => ({
    startAt: cutoff - delta - 15000,
    endAt: cutoff - delta,
    availableAt: cutoff - delta,
    baselineRmsBps: 3,
    moveBps: side * move,
    buyBtc: 5 + side * imbalance,
    sellBtc: 5 - side * imbalance,
  });
  return {
    source: 'coinbase-btc-usd',
    capturedAt: cutoff,
    definition: pressureDefinition,
    windows: [row(4, moveBps, 0), ...(previous ? [row(3, 4, 15000)] : [])],
  };
};

describe.each([1, -1])('A developing trend in direction %i', (side) => {
  const directed = (steps) => series(steps.map((value) => side * value));
  test('strong continuation retains efficient participation', () => {
    const context = read(directed([10, 10, 12, 14, 15, 16, 16]));
    expect(context.trend).toMatchObject({ direction: side, efficiency: 1, stage: 'established' });
    expect(context.movement).toBe(side > 0 ? 'bullish_continuation' : 'bearish_continuation');
    expect(context.momentum.state).toBe('sustained_participation');
    expect(context.families.C.trendEfficiency).toBe(side);
  });

  test('a mature trend with shrinking advances and deepening pullbacks can weaken before a break', () => {
    const { trend, structure } = read(directed([60, 60, -20, 45, 40, -35, 22, 20, -40]));
    expect(trend).toMatchObject({
      direction: side,
      mature: true,
      successfulContinuations: 2,
      recentLegMagnitude: 42,
      pullbackDepth: 40,
      completedLegs: 5,
    });
    expect(trend.impulseRatio).toBeCloseTo(42 / 85);
    expect(trend.pullbackRatio).toBeCloseTo(40 / 42);
    expect(trend.acceleration).toBeLessThan(0);
    expect(structure.advanceRatio).toBeCloseTo(7 / 65);
    expect(structure.opposingVelocityChange).toBeGreaterThan(0);
    expect(structure.protectedDistance).toBeGreaterThan(0);
    expect(structure.failureAt).toBeNull();
    expect(structure.state).toBe('developing_failure');
  });

  test('new directional extremes with declining leg velocity expose momentum divergence', () => {
    const { trend, momentum } = read(directed([40, 40, -10, 20, 20, 20]));
    expect(trend.direction).toBe(side);
    expect(momentum.divergence).toBe(true);
    expect(momentum.deterioration).toBe(true);
  });

  test('a shallow, low-volume opposing move remains a correction', () => {
    const bars = directed([10, 15, 18, 20, 25, 30, -5]);
    bars.at(-1).volume = 0.2;
    const context = read(bars);
    expect(context.movement).toBe(side > 0 ? 'bearish_pullback' : 'bullish_pullback');
    expect(context.trend.legs.at(-1)).toMatchObject({
      kind: 'correction',
      volume: 0.2,
      confirmedAt: null,
    });
    expect(context.trend.direction).toBe(side);
    expect(context.momentum.state).toBe('temporary_correction');
  });

  test('a shrinking final extension can exhaust a trend while protection remains intact', () => {
    const { trend, structure } = read(directed([50, 50, -10, 40, 40, -10, 20, 17]));
    expect(trend).toMatchObject({ stage: 'exhausted', direction: side });
    expect(structure.state).toBe('vulnerable');
    expect(structure.retracement).toBe(0);
  });

  test('a close near protection distinguishes a developing reversal from a confirmed one and a reclaim', () => {
    const prior = [20, 20, 25, 15, 10, -65];
    expect(read(directed(prior)).trend.stage).toBe('developing_reversal');
    expect(read(directed([...prior, -30])).trend.stage).toBe('developing_reversal');
    expect(read(directed([...prior, -30, -5])).trend.stage).toBe('confirmed_reversal');
    expect(read(directed([...prior, -30, 10])).trend.stage).toBe('failed_reversal');
    expect(read(directed([...prior, -30, -5, -10])).trend.direction).toBe(-side);
  });

  test('failed continuation requires an observed turn before the missed extreme counts', () => {
    const steps = [30, 30, 30, -40, 20];
    expect(read(directed(steps)).trend.failedContinuations).toBe(0);
    const context = read(directed([...steps, -5]));
    expect(context.movement).toBe('failed_continuation');
    expect(context.trend.failedContinuations).toBe(1);
  });

  const role = side > 0 ? 'resistance' : 'support';
  const level = origin + side * 50;
  const evidence = { [role]: level, [role + 'AvailableAt']: cutoff - 25 * 60000 };

  test('distinct contacts with progressively smaller reactions reveal weakening defense', () => {
    const bars = directed([10, 20, 19, -35, 5, 30, -22, 5, 17, -10]);
    const boundary = read(bars, { evidence })[role];
    expect(boundary.tests).toBe(3);
    expect(boundary.rejectionChange).toBeLessThan(0);
    expect(boundary.compression).toBe(true);
    expect(boundary.state).toBe('absorption');
    expect(boundary.breakout.state).toBe('none');
  });

  test('larger opposing responses on successive tests reveal stronger rejection', () => {
    const bars = directed([10, 20, 19, -10, 3, 7, -22, 5, 17, -35]);
    const boundary = read(bars, { evidence })[role];
    expect(boundary.tests).toBe(3);
    expect(boundary.rejectionChange).toBeGreaterThan(0);
    expect(boundary.state).toBe('strong_rejection');
  });

  test('a closing break can develop, fail, earn acceptance, retest, and lose the retest', () => {
    const steps = [10, 20, 5, 4, 6, 20];
    const inspect = (...more) => read(directed([...steps, ...more]), { evidence })[role];
    expect(inspect().breakout).toMatchObject({
      state: 'developing',
      direction: side,
      at: cutoff,
      displacement: 15,
    });
    expect(inspect(-30).breakout).toMatchObject({
      state: 'failed',
      returnSeconds: 60,
      returnAt: cutoff,
    });
    expect(inspect(7).breakout).toMatchObject({ state: 'accepted', followThrough: 7 });
    expect(inspect(-14).breakout.state).toBe('retest');
    expect(inspect(-14, -4).breakout.state).toBe('failed_retest');
  });

  test('strong pressure without movement differs from a matching price response', () => {
    const bars = directed([2, 2, 1, 1, 2, 1]);
    const weak = read(bars, { marketPressure: packet(side, 0.1, true) });
    const effective = read(bars, { marketPressure: packet(side, 6) });
    expect(weak.pressure.state).toBe(
      side > 0 ? 'potential_buy_absorption' : 'potential_sell_absorption',
    );
    expect(weak.pressure.fadingResponse).toBe(true);
    expect(weak.families.pressure.absorptionRisk * side).toBeLessThan(0);
    expect(effective.pressure.state).toBe(side > 0 ? 'effective_buying' : 'effective_selling');
    expect(effective.pressure.response * side).toBeGreaterThan(0);
  });
});

test('an adverse short-term move inside a higher trend stays visible as conflict', () => {
  const barsBySeconds = Object.fromEntries(
    [5, 15, 30, 60, 180, 300, 900, 3600].map((seconds) => [
      seconds,
      series(Array(10).fill(seconds < 60 ? -4 : 10), seconds),
    ]),
  );
  const { relationships, frames, families } = read(barsBySeconds[60], { barsBySeconds });
  expect(relationships).toMatchObject({
    shortDirection: -1,
    higherDirection: 1,
    conflict: true,
    correctionInsideTrend: true,
  });
  expect(relationships.pairs).toHaveLength(7);
  expect(frames[3600].stage).toBe('established');
  expect(families.E.shortImpulse).toBeLessThan(0);
  expect(families.E.higherPersistence).toBeGreaterThan(0);
});

test('compression can expand in both directions without persistent movement', () => {
  const quiet = [15, -10, 12, -14, 11, 1, -1, 1, -1, 1];
  const compressed = read(series(quiet));
  expect(compressed.transition.compression).toBe(true);
  expect(compressed.transition.compressionSeconds).toBe(300);
  const expanded = read(series([...quiet, 30, -35, 40, -45, 30]));
  expect(expanded.transition.expansion).toBe(true);
  expect(expanded.transition.efficiencyChange).toBeLessThan(0);
  expect(expanded.transition.recent.efficiency).toBeLessThan(0.2);
});

test('appending a later confirmation, future candle, or late pressure report cannot alter an earlier observation', () => {
  const bars = series([20, 15, 10, 5, 15, 20, -10]);
  const future = {
    ...bars.at(-1),
    endAt: cutoff + 60000,
    startAt: cutoff,
    availableAt: cutoff + 60000,
  };
  const marketPressure = { ...packet(1, 3), capturedAt: cutoff + 1 };
  const earlier = read(bars, { cutoff: cutoff - 60000, price: bars.at(-2).close });
  expect(earlier.trend.legs.at(-1).confirmedAt).toBeNull();
  const latest = read(bars);
  expect(latest.trend.legs[0].confirmedAt).toBe(cutoff);
  expect(read([...bars, future], { marketPressure, price: bars.at(-1).close })).toEqual(latest);
  const late = bars.map((bar) => ({ ...bar, availableAt: cutoff }));
  expect(read(late).resistance.tests).toBe(0);
  expect(read(late).trend.legs[0].confirmedAt).toBe(cutoff);
});

test('unrelated late history preserves local bar clocks without backdating a close through a level', () => {
  const bars = series([10, 10, 10, 10, 10, -10, 1, 30]);
  const batch = bars.map((row) => ({ ...row, availableAt: cutoff }));
  const local = batch.map((row) => ({ ...row, barAvailableAt: row.endAt }));
  expect(read(batch).resistance.breakout.state).toBe('none');
  expect(read(local).resistance.breakout.state).toBe('developing');
  expect(read(local).resistance.knownAt).toBe(bars[4].endAt);
  const late = { resistance: origin + 1000, resistanceAvailableAt: cutoff + 1 };
  expect(read(local, { evidence: late })).toEqual(read(local));
});

test('completed same-direction trends supply an empirical duration percentile only after enough examples', () => {
  const turns = Array.from({ length: 12 }, (_, i) => {
    const sign = i % 2 ? -1 : 1;
    return [sign * (20 + i * 30), sign * 5, sign * 5];
  });
  const sparse = read(series(turns[0]));
  const mature = read(series(turns.flat()));
  expect(sparse.trend.durationPercentile).toBeNull();
  expect(mature.trend.comparableTrends).toBeGreaterThanOrEqual(5);
  expect(mature.trend.durationPercentile).toBeGreaterThanOrEqual(0);
  expect(mature.trend.durationPercentile).toBeLessThanOrEqual(1);
});

test('missing, stale, or flat history cannot invent direction, volatility, or pressure', () => {
  const bars = series(Array(15).fill(0));
  const stale = read(bars, { cutoff: cutoff + 120000, marketPressure: packet(1, 0) });
  expect(stale.trend.stage).toBe('unavailable');
  expect(stale.families.C.trendAge).toBeNull();
  expect(stale.pressure.state).toBe('unavailable');
  expect(read([]).movement).toBe('unavailable');
  const flat = read(bars.map((bar) => ({ ...bar, high: bar.close, low: bar.close })));
  expect(flat.trend.direction).toBe(0);
  expect(flat.trend.durationPercentile).toBeNull();
  expect(flat.transition.volatilityRatio).toBeNull();
});
