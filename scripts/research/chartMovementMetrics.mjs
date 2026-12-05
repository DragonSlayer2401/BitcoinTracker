import { matchesObservedPriceSeries } from '../../src/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';
import { directionalBenchmarkPolicy } from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';

const { momentumSeconds, labelWaitMs, gridMs } = directionalBenchmarkPolicy;
const average = (values) =>
  values.length ? values.reduce((sum, item) => sum + item, 0) / values.length : null;
const proportion = (numerator, denominator) => (denominator ? numerator / denominator : null);
const counts = (values) => {
  const result = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
};

// Follow the stable public formation ID on subsequent minute issues. A detected confirmation
// belongs to the signal only when a prior matching directional call still covered that tick.
export const createFormationFollowUp = () => {
  const events = new Map();
  const observe = (issue) => {
    for (const frame of issue.timeframes)
      for (const pattern of frame.formations) {
        const event = events.get(pattern.id);
        if (!event || event.outcome || issue.decisionAt <= event.firstCallAt) continue;
        if (['confirmed', 'invalidated', 'expired', 'failed'].includes(pattern.state)) {
          const covering = event.calls.filter((call) => call.until >= issue.decisionAt);
          const state =
            pattern.state === 'confirmed' && pattern.bias !== event.bias
              ? 'confirmed_other_direction'
              : pattern.state;
          event.outcome = covering.length ? state : 'outside_issued_horizons';
          event.observedAt = issue.decisionAt;
          event.leadSeconds = covering.length ? (issue.decisionAt - covering[0].at) / 1000 : null;
        }
      }
    for (const row of issue.forecasts) {
      const pattern = row.primaryPattern;
      if (
        !pattern ||
        !['reversal', 'continuation', 'consolidation'].includes(pattern.category) ||
        !['emerging', 'developing', 'formed'].includes(pattern.state) ||
        row.status !== 'issued' ||
        !['bullish', 'bearish'].includes(row.outlook) ||
        row.outlook !== pattern.bias
      )
        continue;
      const event = events.get(pattern.id) ?? {
        id: pattern.id,
        type: pattern.type,
        category: pattern.category,
        bias: pattern.bias,
        stage: pattern.state,
        firstCallAt: issue.decisionAt,
        calls: [],
        outcome: null,
        observedAt: null,
        leadSeconds: null,
      };
      if (event.outcome) continue;
      const until = issue.decisionAt + row.horizonSeconds * 1000,
        last = event.calls.at(-1);
      if (last?.at === issue.decisionAt) last.until = Math.max(last.until, until);
      else event.calls.push({ at: issue.decisionAt, until });
      events.set(pattern.id, event);
    }
  };
  const finish = (endAt) =>
    [...events.values()].map((event) => ({
      ...event,
      outcome:
        event.outcome ??
        (event.calls.at(-1).until > endAt
          ? 'panel_ended_before_horizon'
          : 'no_closing_state_observed'),
    }));
  return { observe, finish };
};

// Input is the frozen, conflict-resolved snapshot for this exact vintage.
export const minuteCloses = (snapshot) => {
  const closes = new Map();
  for (const row of snapshot.observations) {
    if (
      !matchesObservedPriceSeries(row, 'coinbase-btc-usd', 'native-minutes', snapshot.provenance) ||
      row.kind !== 'candle' ||
      row.endAt !== row.eventAt ||
      row.startAt !== row.endAt - gridMs ||
      row.sourceId !== 'coinbase-btc-usd' ||
      row.instrument !== 'BTC-USD' ||
      row.currency !== 'USD' ||
      row.provenance !== snapshot.provenance ||
      !Number.isSafeInteger(row.eventAt) ||
      row.eventAt % gridMs ||
      !Number.isSafeInteger(row.receivedAt) ||
      !Number.isSafeInteger(row.availableAt) ||
      row.eventAt > row.receivedAt ||
      row.receivedAt > row.availableAt ||
      row.availableAt > snapshot.decisionAt
    )
      continue;
    const price = row.close;
    if (!Number.isFinite(price) || price <= 0) continue;
    if (closes.has(row.eventAt) && closes.get(row.eventAt) !== price) closes.set(row.eventAt, null);
    else closes.set(row.eventAt, price);
  }
  return closes;
};

export const priorPriceRange = (closes, anchor) => {
  if (!anchor || closes.get(anchor.eventAt) !== anchor.price) return null;
  let low = Infinity,
    high = -Infinity;
  for (
    let at = anchor.eventAt - momentumSeconds * 1000 + gridMs;
    at <= anchor.eventAt;
    at += gridMs
  ) {
    const price = closes.get(at);
    if (!Number.isFinite(price)) return null;
    low = Math.min(low, price);
    high = Math.max(high, price);
  }
  return { low, high };
};

// Finalize the path at the first frozen grid tick at or after the endpoint's revision cutoff.
export const breakoutVintage = (decisionAt, horizonSeconds) =>
  decisionAt + Math.ceil((horizonSeconds * 1000) / gridMs) * gridMs + labelWaitMs;
export const labelRangeBreak = (row, closes) => {
  if ((row.horizonSeconds * 1000) % gridMs) return { reason: 'below_native_resolution' };
  if (!row.priorRange) return { reason: 'prior_window_unavailable' };
  const { low, high } = row.priorRange;
  let direction = 0,
    firstAt = null;
  for (
    let at = row.anchorAt + gridMs;
    at <= row.decisionAt + row.horizonSeconds * 1000;
    at += gridMs
  ) {
    const price = closes.get(at);
    if (!Number.isFinite(price)) return { reason: 'future_window_incomplete' };
    const side = price > high ? 1 : price < low ? -1 : 0;
    if (side && at <= row.decisionAt) return { reason: 'crossing_already_occurred_at_issue' };
    if (side && direction === 0) {
      direction = side;
      firstAt = at;
    }
  }
  return { reason: null, direction, firstAt };
};

const score = (rows, key) => ({
  correctDirection: rows.filter((row) => Math.sign(row[key]) === Math.sign(row.realized)).length,
  meanAbsoluteErrorUsd: average(rows.map((row) => Math.abs(row[key] - row.realized))),
  biasUsd: average(rows.map((row) => row[key] - row.realized)),
  magnitudeMaeUsd: average(
    rows.map((row) => Math.abs(Math.abs(row[key]) - Math.abs(row.realized))),
  ),
  directionAccuracy: average(
    rows.map((row) => Number(Math.sign(row[key]) === Math.sign(row.realized))),
  ),
});

const summarizePair = (rows) => ({
  count: rows.length,
  chart: score(rows, 'chart'),
  zero: score(rows, 'zero'),
  momentum: score(rows, 'momentum'),
  observedDirections: counts(
    rows.map((row) => (row.realized > 0 ? 'up' : row.realized < 0 ? 'down' : 'flat')),
  ),
  rangeCovered: rows.filter(
    (row) => row.range && row.endpoint >= row.range.lower && row.endpoint <= row.range.upper,
  ).length,
  rangeCount: rows.filter((row) => row.range).length,
});

const summarizeBreaks = (rows) => {
  const scoreable = rows.filter((row) => row.priceBreak.reason === null);
  const forecast = (row) =>
    row.expectedPrice === null
      ? 0
      : row.expectedPrice > row.priorRange.high
        ? 1
        : row.expectedPrice < row.priorRange.low
          ? -1
          : 0;
  const observed = scoreable.filter((row) => row.priceBreak.direction !== 0);
  const called = scoreable.filter((row) => forecast(row) !== 0);
  const hits = called.filter((row) => forecast(row) === row.priceBreak.direction);
  const leadSeconds = hits
    .map((row) => (row.priceBreak.firstAt - row.decisionAt) / 1000)
    .sort((a, b) => a - b);
  return {
    scheduled: rows.length,
    scored: scoreable.length,
    actual: observed.length,
    predicted: called.length,
    correct: hits.length,
    missed: observed.length - hits.length,
    precision: proportion(hits.length, called.length),
    recall: proportion(hits.length, observed.length),
    leadSeconds: leadSeconds.length
      ? {
          min: leadSeconds[0],
          median:
            (leadSeconds[Math.floor((leadSeconds.length - 1) / 2)] +
              leadSeconds[Math.floor(leadSeconds.length / 2)]) /
            2,
          max: leadSeconds.at(-1),
        }
      : null,
    exclusions: counts(
      rows.flatMap((row) => (row.priceBreak.reason ? [row.priceBreak.reason] : [])),
    ),
  };
};

export const summarizeChartEvaluation = (rows, gridStart) => {
  const paired = rows.filter((row) => row.paired);
  const independent = rows.filter(
    (row) =>
      (row.decisionAt - gridStart) %
        ((Math.floor((row.horizonSeconds * 1000) / gridMs) + 1) * gridMs) ===
      0,
  );
  const reversals = rows.filter(
    (row) =>
      row.momentum !== null &&
      row.baselineRealized !== null &&
      Math.sign(row.momentum) * Math.sign(row.baselineRealized) === -1,
  );
  const counterCalls = paired.filter(
    (row) => Math.sign(row.chart) * Math.sign(row.momentum) === -1,
  );
  const reversalHits = counterCalls.filter(
    (row) => Math.sign(row.chart) === Math.sign(row.realized),
  ).length;
  const patternCohorts = Object.fromEntries(
    ['reversal', 'continuation', 'consolidation', 'candlestick'].map((category) => {
      const selected = rows.filter((row) => row.pattern?.category === category);
      const early = selected.filter((row) =>
        ['emerging', 'developing', 'formed'].includes(row.pattern.state),
      );
      return [
        category,
        {
          selected: selected.length,
          paired: summarizePair(selected.filter((row) => row.paired)),
          beforePatternConfirmation: summarizePair(early.filter((row) => row.paired)),
        },
      ];
    }),
  );
  return {
    scheduled: rows.length,
    issued: rows.filter((row) => row.status === 'issued').length,
    status: counts(rows.map((row) => row.status)),
    direction: counts(rows.filter((row) => row.status === 'issued').map((row) => row.outlook)),
    exclusions: counts(rows.flatMap((row) => (row.paired ? [] : [row.exclusion]))),
    chartsWithEndpoints: rows.filter((row) => row.chart !== null && row.realized !== null).length,
    endpoints: rows.filter((row) => row.endpoint !== null).length,
    paired: summarizePair(paired),
    directionalOnly: summarizePair(paired.filter((row) => row.chart !== 0)),
    disjointGrid: {
      scheduled: independent.length,
      paired: summarizePair(independent.filter((row) => row.paired)),
    },
    possibleReversals: {
      definition:
        'Terminal move opposite the realized previous 180s move, both nonzero; intervening path unrestricted.',
      observed: reversals.length,
      predictedOppositeMomentum: counterCalls.length,
      correct: reversalHits,
      precision: proportion(reversalHits, counterCalls.length),
      recall: proportion(reversalHits, reversals.length),
    },
    priceBreak: summarizeBreaks(rows),
    disjointPriceBreak: summarizeBreaks(independent),
    patternCohorts,
  };
};
