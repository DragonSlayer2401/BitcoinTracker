import { average, positive, standardDeviation, summarize } from './distributionStats.utils';
import { anchorCoinbaseTwap } from '@/features/Forecasting/features/LiveEstimates/utils/kalshi/coinbaseTwap.utils';

// Matched reference minus Coinbase is meaningful only at a shared instant
// or over two complete like-for-like 60-second windows. A candle close never
// substitutes for an average. Resolve duplicate instants before measuring.
const matchedPrices = (rows, cutoff) => {
  const matched = new Map();
  for (const row of rows) {
    for (const pair of row.basisPairs ?? []) {
      if (
        ![pair.eventAt, pair.availableAt].every(Number.isSafeInteger) ||
        pair.eventAt % 1000 ||
        pair.eventAt <= row.expiresAt - 60_000 ||
        pair.eventAt > row.expiresAt ||
        pair.eventAt > pair.availableAt ||
        pair.availableAt > cutoff ||
        !positive(pair.coinbase) ||
        !positive(pair.brti)
      )
        continue;
      const prior = matched.get(pair.eventAt);
      if (
        prior === null ||
        (prior && (prior.coinbase !== pair.coinbase || prior.brti !== pair.brti))
      ) {
        matched.set(pair.eventAt, null);
      } else matched.set(pair.eventAt, { ...pair, basis: pair.brti - pair.coinbase, row });
    }
  }
  return [...matched.values()].filter(Boolean).sort((a, b) => a.eventAt - b.eventAt);
};

const matchedWindows = (rows, cutoff) =>
  rows.flatMap((row) => {
    if (
      !positive(row.proxyOpen) ||
      !positive(row.proxyClose) ||
      !Number.isSafeInteger(row.proxyAvailableAt) ||
      row.proxyAvailableAt < row.expiresAt ||
      row.proxyAvailableAt > cutoff
    )
      return [];
    const opening = row.target - row.proxyOpen;
    const closing = row.close - row.proxyClose;
    return [{ row, opening, closing, change: closing - opening }];
  });

// Evaluate the causal mean-change correction on the same later outcomes
// as the unadjusted proxy. Never select it from the outcomes being scored.
const compareCorrection = (windows) => {
  let prior = 0,
    sum = 0,
    raw = 0,
    corrected = 0,
    paired = 0;
  const pending = windows
    .slice()
    .sort(
      (a, b) =>
        Math.max(a.row.settledAt, a.row.proxyAvailableAt) -
        Math.max(b.row.settledAt, b.row.proxyAvailableAt),
    );
  for (const { row } of windows) {
    while (
      prior < pending.length &&
      Math.max(pending[prior].row.settledAt, pending[prior].row.proxyAvailableAt) <= row.decisionAt
    ) {
      sum += pending[prior++].change;
    }
    if (!prior) continue;
    const difference = row.proxyClose - row.proxyOpen;
    const up = row.outcome === 'UP';
    raw += Number(difference >= 0 === up);
    corrected += Number(difference + sum / prior >= 0 === up);
    paired++;
  }
  return {
    paired,
    rawAccuracy: paired ? raw / paired : null,
    correctedAccuracy: paired ? corrected / paired : null,
  };
};

const compareSettledTwap = (windows, cutoff) => {
  const pairs = windows.flatMap(({ row }) => {
    if (!(row.settledAt >= row.expiresAt && row.settledAt <= cutoff)) return [];
    const estimate = anchorCoinbaseTwap(row.target, row.proxyTwapOpen, row.proxyTwapClose);
    return positive(estimate) ? [{ row, estimate }] : [];
  });
  if (!pairs.length) return null;
  return {
    count: pairs.length,
    mae: average(pairs.map(({ row, estimate }) => Math.abs(row.close - estimate))),
    sampledMae: average(pairs.map(({ row }) => Math.abs(row.close - row.proxyClose))),
    disagreements: pairs.filter(
      ({ row, estimate }) => estimate >= row.target !== (row.outcome === 'UP'),
    ).length,
    sampledDisagreements: pairs.filter(
      ({ row }) => row.proxyClose >= row.target !== (row.outcome === 'UP'),
    ).length,
  };
};

export const estimateBasis = (rows, cutoff) => {
  const prices = matchedPrices(rows, cutoff);
  const windows = matchedWindows(rows, cutoff);
  const anchoredTwap = compareSettledTwap(windows, cutoff);
  const observations = prices.length
    ? prices
    : windows.map(({ row, closing }) => ({ row, eventAt: row.expiresAt, basis: closing }));
  const changes = prices.length
    ? prices
        .slice(1)
        .flatMap(({ basis, row, eventAt }, i) =>
          prices[i].eventAt === eventAt - 1000 ? [{ row, change: basis - prices[i].basis }] : [],
        )
    : windows;
  const basis = observations.map((value) => value.basis);
  const buckets = Array.from({ length: 24 }, () => []);
  for (const obs of observations) buckets[new Date(obs.eventAt).getUTCHours()].push(obs.basis);
  const hours = buckets.flatMap((values, hour) =>
    values.length ? [{ hour, count: values.length, mean: average(values) }] : [],
  );
  return {
    source: prices.length
      ? 'matched_seconds'
      : windows.length
        ? 'matched_window_averages'
        : 'unavailable',
    ...summarize(basis),
    rollingVolatility: standardDeviation(
      observations.filter((obs) => obs.eventAt > cutoff - 86400000).map((obs) => obs.basis),
    ),
    byHourUtc: hours,
    change: summarize(changes.map((item) => item.change)),
    highVolatilityChange: summarize(
      changes
        .filter(({ row }) => ['elevated', 'extreme'].includes(row.evidence?.volatility))
        .map((item) => item.change),
    ),
    shockChange: summarize(
      changes
        .filter(({ row }) => row.evidence?.sudden || row.evidence?.crisis)
        .map((item) => item.change),
    ),
    matchedWindows: windows.length,
    ...(anchoredTwap && { anchoredTwap }),
    proxyDisagreements: windows.filter(
      ({ row }) => row.proxyClose >= row.proxyOpen !== (row.outcome === 'UP'),
    ).length,
    correction: compareCorrection(windows),
  };
};
