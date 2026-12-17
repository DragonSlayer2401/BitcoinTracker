import {
  average,
  positive,
  quantile,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/distributionStats.utils';
import { measureCoinbaseTwap } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/coinbaseTwap.utils';

const second = 1000000;
const minute = 60 * second;
const maxAge = 5 * second;

// Preserve Exchange microseconds. A print a fraction of a millisecond after
// the reference tick must not be used for that tick.
const microseconds = (time) => {
  const match =
    typeof time === 'string' && time.match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.(\d{1,6}))?Z$/);
  if (!match) return NaN;
  const ms = Date.parse(time);
  return ms * 1000 + Number((match[1] ?? '').padEnd(6, '0').slice(3));
};

// The successor proves the terminal boundary was crossed. It never supplies
// a price. Reject gaps and time reversals instead of joining disjoint pages.
const readTape = (history, end) => {
  if (
    !history ||
    history.expiry * 1000 !== end ||
    !Number.isSafeInteger(history.receivedAt) ||
    !Array.isArray(history.executions)
  )
    return null;
  const ticks = [];
  let newer = null;
  for (const [id, time, price] of history.executions) {
    const at = microseconds(time);
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !Number.isSafeInteger(at) ||
      at <= 0 ||
      at > history.receivedAt * 1000 ||
      !positive(price) ||
      (newer && (id !== newer.id - 1 || at > newer.at))
    )
      return null;
    newer = { id, at, price };
    if (at <= end) ticks.push(newer);
  }
  if (!(microseconds(history.executions[0]?.[1]) > end && ticks.at(-1)?.at <= end - minute))
    return null;
  return ticks.reverse();
};

const sampleWindow = (ticks, end) => {
  const start = end - minute;
  let previous = ticks.findLast((tick) => tick.at <= start);
  if (!previous) return null;
  let index = ticks.indexOf(previous) + 1;
  let elapsedTo = start,
    weighted = 0,
    stale = false;
  const prices = [];
  for (let at = start + second; at <= end; at += second) {
    while (ticks[index]?.at <= at) {
      const next = ticks[index++];
      if (next.at - previous.at > maxAge) stale = true;
      weighted += previous.price * (next.at - elapsedTo);
      elapsedTo = next.at;
      previous = next;
    }
    if (at - previous.at > maxAge) return null;
    prices.push(previous.price);
  }
  weighted += previous.price * (end - elapsedTo);
  return { seconds: average(prices), twap: stale ? null : weighted / minute };
};

// Only completed windows are admissible. This is retrospective label
// research. An API backfill received now cannot enter an earlier forecast.
export const replayCoinbaseMinute = (history, expiry, asOf, late) => {
  const end = expiry * 1000;
  if (
    !Number.isSafeInteger(end) ||
    end <= 0 ||
    expiry % 900000 !== 0 ||
    !Number.isSafeInteger(asOf) ||
    !(history?.receivedAt <= asOf)
  )
    return null;
  const tape = readTape(history, end);
  if (!tape) return null;
  const trades = tape.filter((trade) => trade.at >= end - minute && trade.at < end);
  if (!trades.length) return null;
  const aligned = sampleWindow(tape, end);
  // Cross-check the live backward integral against independent forward
  // integration. This is price arithmetic only, with actual API receipt
  // times, never an assertion of historical live heartbeat availability.
  const executions = tape.map(({ id, at, price }) => ({
    id,
    time: Math.floor(at / 1000),
    subMillisecond: (at % 1000) / 1000,
    price,
    receivedAt: history.receivedAt,
  }));
  const liveCalculation = measureCoinbaseTwap(
    executions,
    executions.length - 1,
    expiry,
    executions[0].time,
    asOf,
  );
  const anchorMatches =
    late &&
    trades.some(({ at, price }) => Math.floor(at / 1000) === late.anchorAt && price === late.price);
  const refreshed =
    late && late.observedAt < expiry
      ? tape.findLast(({ at }) => at <= late.observedAt * 1000)
      : null;
  return {
    count: trades.length,
    rangeLow: Math.min(...trades.map((tick) => tick.price)),
    rangeHigh: Math.max(...trades.map((tick) => tick.price)),
    integrationGap:
      aligned?.twap && liveCalculation ? Math.abs(aligned.twap - liveCalculation.price) : null,
    finalTrade: trades.at(-1).price,
    finalAgeMs: (end - trades.at(-1).at) / 1000,
    tradeMean: average(trades.map(({ price }) => price)),
    seconds: aligned?.seconds ?? null,
    twap: aligned?.twap ?? null,
    earlier: sampleWindow(tape, end - second)?.seconds ?? null,
    anchorMatches,
    refreshed: refreshed?.price ?? null,
  };
};

// Context precedes the final minute. Require a full half-hour of adjacent
// one-minute log returns for volatility and standardized move diagnostics.
export const describeCoinbaseMinute = (bars, expiry) => {
  const final = bars.get(expiry - 60000);
  const past = Array.from({ length: 31 }, (_, i) => bars.get(expiry - (32 - i) * 60000)?.close);
  if (!final || !past.every(positive))
    return { candleClose: final?.close ?? null, volatility: null, sudden: null };
  const variance = average(past.slice(1).map((price, i) => Math.log(price / past[i]) ** 2));
  const volatility = Math.sqrt(variance);
  return {
    candleClose: final.close,
    volatility,
    sudden: volatility > 0 ? Math.abs(Math.log(final.close / past.at(-1))) >= 2 * volatility : null,
  };
};

const wrong = (row, value) => {
  const predictsUp = value >= row.target;
  const settledUp = row.official >= row.target;
  return predictsUp !== settledUp;
};
const metrics = (rows, field) => {
  const valid = rows.filter((row) => positive(row[field]));
  if (!valid.length) return { count: 0 };
  const signed = valid.map((row) => row.official - row[field]).sort((a, b) => a - b);
  const absolute = signed.map(Math.abs).sort((a, b) => a - b);
  const disagreements = valid.filter((row) => wrong(row, row[field])).length;
  return {
    count: valid.length,
    mae: average(absolute),
    medianAbsolute: quantile(absolute, 0.5),
    rmse: Math.sqrt(average(signed.map((x) => x * x))),
    meanSigned: average(signed),
    p10Signed: quantile(signed, 0.1),
    p90Signed: quantile(signed, 0.9),
    p90Absolute: quantile(absolute, 0.9),
    p95Absolute: quantile(absolute, 0.95),
    p99Absolute: quantile(absolute, 0.99),
    disagreements,
    rate: disagreements / valid.length,
  };
};

const methods = [
  'late',
  'refreshed',
  'finalTrade',
  'candleClose',
  'tradeMean',
  'earlier',
  'seconds',
  'twap',
  'carrySeconds',
  'carryTwap',
];
const compare = (rows) => Object.fromEntries(methods.map((field) => [field, metrics(rows, field)]));

const transitions = (rows, before, after) => {
  const pairs = rows.filter((row) => positive(row[before]) && positive(row[after]));
  const change = (row) =>
    Math.abs(row[after] - row.official) - Math.abs(row[before] - row.official);
  const byDay = new Map();
  for (const row of pairs) {
    const day = Math.floor(row.expiry / 86400000);
    byDay.set(day, (byDay.get(day) ?? 0) + change(row));
  }
  return {
    count: pairs.length,
    changedToCorrect: pairs.filter((row) => wrong(row, row[before]) && !wrong(row, row[after]))
      .length,
    changedToWrong: pairs.filter((row) => !wrong(row, row[before]) && wrong(row, row[after]))
      .length,
    deltaMae: average(pairs.map(change)),
    utcDays: byDay.size,
    lowerErrorDays: [...byDay.values()].filter((sum) => sum < 0).length,
  };
};

export const summarizeProxyStudy = (rows) => {
  const split = Math.floor((rows.length * 2) / 3);
  const early = rows.slice(0, split);
  const later = rows.slice(split);
  const vol = early
    .map((row) => row.volatility)
    .filter(positive)
    .sort((a, b) => a - b);
  const lower = quantile(vol, 1 / 3),
    upper = quantile(vol, 2 / 3);
  const matched = rows.filter((row) => methods.every((field) => positive(row[field])));
  const group = (predicate) => compare(rows.filter(predicate));
  const byDistance = (field) => {
    const distance = (row) => Math.abs(row[field] - row.target);
    return {
      near: group((row) => distance(row) < 10),
      medium: group((row) => distance(row) >= 10 && distance(row) < 50),
      far: group((row) => distance(row) >= 50),
    };
  };
  return {
    all: compare(rows),
    matched: compare(matched),
    consistentCandles: compare(
      matched.filter((row) => !row.rangeConflict && row.candleClose === row.finalTrade),
    ),
    byVersion: Object.fromEntries(
      [...new Set(rows.map((row) => row.version))].map((version) => [
        version,
        group((row) => row.version === version),
      ]),
    ),
    early: compare(early),
    later: compare(later),
    firstLaterExpiry: later[0]?.expiry ?? null,
    volatility: {
      lower,
      upper,
      low: group((row) => positive(row.volatility) && row.volatility <= lower),
      medium: group((row) => row.volatility > lower && row.volatility <= upper),
      high: group((row) => row.volatility > upper),
    },
    distance: byDistance('official'),
    lateDistance: byDistance('late'),
    movement: {
      sudden: group((row) => row.sudden === true),
      other: group((row) => row.sudden === false),
    },
    leads: {
      lastFive: group((row) => row.leadMs <= 5000),
      fiveToTen: group((row) => row.leadMs > 5000 && row.leadMs <= 10000),
      tenToFifteen: group((row) => row.leadMs > 10000),
    },
    freshness: {
      underTwo: group((row) => row.ageMs < 2000),
      twoToFive: group((row) => row.ageMs >= 2000 && row.ageMs <= 5000),
      overFive: group((row) => row.ageMs > 5000),
    },
    diagnostics: {
      medianLeadMs: quantile(
        rows.map((row) => row.leadMs).sort((a, b) => a - b),
        0.5,
      ),
      medianAgeMs: quantile(
        rows.map((row) => row.ageMs).sort((a, b) => a - b),
        0.5,
      ),
      maxAgeMs: Math.max(...rows.map((row) => row.ageMs)),
      maxFinalAgeMs: Math.max(...rows.map((row) => row.finalAgeMs ?? 0)),
      executions: rows.reduce((sum, row) => sum + (row.count ?? 0), 0),
      mismatchedAnchors: rows.filter((row) => row.anchorMatches === false).length,
      conflictingCloses: rows.filter(
        (row) => row.finalTrade && row.candleClose && row.finalTrade !== row.candleClose,
      ).length,
      conflictingRanges: rows.filter((row) => row.rangeConflict).length,
      integrationsCompared: rows.filter((row) => Number.isFinite(row.integrationGap)).length,
      maxIntegrationGap: Math.max(...rows.map((row) => row.integrationGap ?? 0)),
      lateToRefreshed: transitions(rows, 'late', 'refreshed'),
      lateToFinal: transitions(rows, 'late', 'finalTrade'),
      lateToSeconds: transitions(rows, 'late', 'seconds'),
      finalToSeconds: transitions(rows, 'finalTrade', 'seconds'),
      earlierToSeconds: transitions(rows, 'earlier', 'seconds'),
      lateToEarlier: transitions(rows, 'late', 'earlier'),
      finalToEarlier: transitions(rows, 'finalTrade', 'earlier'),
      laterSecondsToEarlier: transitions(later, 'seconds', 'earlier'),
      laterTwapToEarlier: transitions(later, 'twap', 'earlier'),
      secondsToTwap: transitions(rows, 'seconds', 'twap'),
      laterSecondsToTwap: transitions(later, 'seconds', 'twap'),
      secondsToCarry: transitions(rows, 'seconds', 'carrySeconds'),
      twapToCarry: transitions(rows, 'twap', 'carryTwap'),
      laterTwapToCarry: transitions(later, 'twap', 'carryTwap'),
      lateToCarry: transitions(rows, 'late', 'carryTwap'),
      secondsToCarryTwap: transitions(rows, 'seconds', 'carryTwap'),
    },
  };
};
