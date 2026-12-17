import jStat from 'jstat';

export const average = (values) => (values.length ? jStat.mean(values) : null);
export const standardDeviation = (values) =>
  values.length >= 2 ? jStat.stdev(values, true) : null;
export const quantile = (sorted, fraction) => {
  if (!sorted.length) return null;
  const rank = (sorted.length - 1) * fraction;
  const low = Math.floor(rank);
  return sorted[low] + (sorted[Math.ceil(rank)] - sorted[low]) * (rank - low);
};

export const summarize = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    count: sorted.length,
    mean: average(sorted),
    median: quantile(sorted, 0.5),
    lower: quantile(sorted, 0.1),
    upper: quantile(sorted, 0.9),
    volatility: standardDeviation(sorted),
  };
};

export const positive = (price) => Number.isFinite(price) && price > 0;

// Two observations per empirical tail is a minimum resolution for a
// descriptive 10th–90th percentile range, not evidence of calibration.
export const minimumDistributionRows = 20;
export const historicalPairs = (rows, cutoff) => {
  if (!Number.isSafeInteger(cutoff) || cutoff <= 0) return [];
  const byRound = new Map();
  for (const row of rows) {
    const anchor = row.anchor ?? row.evidence?.anchor;
    if (
      !anchor ||
      row.valid === false ||
      ![
        row.startsAt,
        row.expiresAt,
        row.decisionAt,
        row.settledAt,
        anchor.eventAt,
        anchor.availableAt,
      ].every(Number.isSafeInteger) ||
      row.startsAt % 900000 !== 0 ||
      row.decisionAt < row.startsAt - 60000 ||
      row.decisionAt >= row.startsAt ||
      row.expiresAt - row.startsAt !== 900000 ||
      row.settledAt < row.expiresAt ||
      row.settledAt > cutoff ||
      anchor.eventAt > anchor.availableAt ||
      anchor.availableAt > row.decisionAt ||
      anchor.eventAt < row.startsAt - 60000 ||
      ![anchor.price, row.target, row.close].every(positive) ||
      row.outcome !== (row.close >= row.target ? 'UP' : 'DOWN')
    )
      continue;
    if (byRound.has(row.startsAt)) {
      // Conflicting settlement revisions require reconciliation upstream.
      byRound.set(row.startsAt, null);
      continue;
    }
    byRound.set(row.startsAt, {
      ...row,
      anchor,
      openingRatio: row.target / anchor.price,
      closingRatio: row.close / anchor.price,
      returnValue: Math.log(row.close / row.target),
      terminalReturn: Math.log(row.close / anchor.price),
      horizonMinutes: (row.expiresAt - anchor.eventAt) / 60000,
    });
  }
  return [...byRound.values()].filter(Boolean).sort((a, b) => a.startsAt - b.startsAt);
};
