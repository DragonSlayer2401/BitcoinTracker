import { buildMarketBars, compareEventTime, marketIntervals } from './marketBars.utils';
import {
  compareText,
  isMarketTime,
  marketSources,
  projectCaptureRows,
  projectMarketObservation,
} from './marketObservations.utils';

const validProvenances = ['original-recording', 'synthetic-fixture'];
const serialize = JSON.stringify;
const copy = (value) => JSON.parse(serialize(value));
const byReceipt = (left, right) =>
  left.availableAt - right.availableAt ||
  left.receivedAt - right.receivedAt ||
  compareText(left.recordingId, right.recordingId) ||
  compareText(left.id, right.id);
const lowerBound = (values, at) => {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle].eventAt < at) low = middle + 1;
    else high = middle;
  }
  return low;
};

const slotFor = (row) => {
  if (['reference', 'candle'].includes(row.kind)) return [row.sourceId, row.kind, row.eventAt];
  if (row.kind === 'trade') return [row.sourceId, row.kind, row.tradeId];
  if (row.kind === 'liquidation' && row.sourceEventId)
    return [row.sourceId, row.kind, row.sourceEventId];
  if (row.kind === 'quote') return [row.sourceId, row.kind, row.eventAt, row.sequence];
  return [row.sourceId, row.kind, row.recordingId, row.id];
};
// Compare validated source decimals exactly, including the shortest decimal spelling of a JS
// number. The coefficient and base-10 exponent retain differences smaller than a Number ULP.
const decimalIdentity = (value) => {
  if (value == null) return null;
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const coefficient = digits.replace(/0+$/, '');
  return (
    coefficient + 'e' + (Number(exponent) - fraction.length + digits.length - coefficient.length)
  );
};
const comparableValue = (row) => {
  if (row.kind === 'reference')
    return serialize([decimalIdentity(row.price), row.repeatOfPreviousValue]);
  if (row.kind === 'candle')
    return serialize([row.open, row.high, row.low, row.close, row.volume].map(decimalIdentity));
  if (row.kind === 'trade')
    return serialize([
      row.eventAt,
      row.eventTimeNanoseconds ?? null,
      decimalIdentity(row.price),
      decimalIdentity(row.size),
      row.side,
    ]);
  if (row.kind === 'quote')
    return serialize(
      [row.price, row.bid, row.ask, row.bidSize, row.askSize, row.mark, row.index].map(
        decimalIdentity,
      ),
    );
  if (row.kind === 'liquidation')
    return serialize([
      row.eventAt,
      decimalIdentity(row.price),
      decimalIdentity(row.size),
      row.side,
      row.positionSide,
    ]);
  return serialize(row);
};

// Revisions from separate recording sessions have independent local counters. Only an actual
// source amendment timestamp can supersede conflicting values across sessions.
const resolveSlot = (entries, cutoff) => {
  if (entries.length === 1) {
    const [{ row, invalidAt }] = entries;
    if (row.availableAt > cutoff) return {};
    if (invalidAt <= cutoff) return { reason: 'conflicting_record_id' };
    return row.repeatOfPreviousValue ? { reason: 'repeated_index_value' } : { row };
  }
  const sessions = new Map();
  for (const entry of entries) {
    const { row } = entry;
    if (row.availableAt > cutoff) break;
    if (entry.invalidAt <= cutoff) return { reason: 'conflicting_record_id' };
    let session = sessions.get(row.recordingId);
    const generation = row.revision ?? 0;
    const amendment = row.amendedAt ?? 0;
    if (
      !session ||
      amendment > session.amendment ||
      (amendment === session.amendment && generation > session.generation)
    ) {
      session = { amendment, generation, value: entry.value, row, conflict: false };
      sessions.set(row.recordingId, session);
    } else if (
      amendment === session.amendment &&
      generation === session.generation &&
      entry.value !== session.value
    ) {
      session.conflict = true;
    }
  }
  const current = [...sessions.values()];
  if (!current.length) return {};
  const newest = current.reduce((latest, session) => Math.max(latest, session.amendment), 0);
  const contenders = current
    .filter((session) => session.amendment === newest)
    .sort((a, b) => byReceipt(a.row, b.row));
  if (contenders.some((session) => session.conflict || session.value !== contenders[0].value))
    return { reason: 'conflicting_observations' };
  const row = contenders[0].row;
  if (row.repeatOfPreviousValue) return { reason: 'repeated_index_value' };
  const alternativeReceipts = contenders.slice(1).map((session) => session.row);
  return { row, alternativeReceipts };
};

const prepareIndex = (records, observations, provenance) => {
  const rows = [];
  const issues = [];
  const accept = (candidate) => {
    if (!candidate || candidate.provenance !== provenance) return;
    const row = projectMarketObservation(candidate);
    if (row) rows.push(row);
    else if (isMarketTime(candidate.receivedAt))
      issues.push({
        at: Math.max(
          candidate.receivedAt,
          isMarketTime(candidate.availableAt) ? candidate.availableAt : 0,
        ),
        reason: 'invalid_observation',
      });
  };
  for (const record of records) {
    if (record?.provenance === provenance) projectCaptureRows(record).forEach(accept);
  }
  observations.forEach(accept);
  rows.sort(
    (a, b) => byReceipt(a, b) || compareEventTime(a, b) || compareText(serialize(a), serialize(b)),
  );
  const receiptIds = new Map();
  const invalidTrades = new Map();
  const slots = new Map();
  const receiptOnly = [];
  const bySource = new Map(Object.keys(marketSources).map((id) => [id, []]));
  for (const row of rows) {
    if (row.conflictingTradeId) {
      const tradeSlot = serialize([row.sourceId, 'trade', row.conflictingTradeId]);
      if (!invalidTrades.has(tradeSlot)) invalidTrades.set(tradeSlot, row.availableAt);
    }
    const key = serialize([row.sourceId, row.recordingId, row.id]);
    const previous = receiptIds.get(key);
    if (previous) {
      if (serialize(row) !== serialize(previous.row)) {
        previous.invalidAt = Math.min(previous.invalidAt, row.availableAt);
        issues.push({ at: row.availableAt, reason: 'conflicting_record_id' });
      } else issues.push({ at: row.availableAt, reason: 'duplicate_record' });
      continue;
    }
    const entry = { row, value: comparableValue(row), invalidAt: Infinity };
    receiptIds.set(key, entry);
    const slot = serialize(slotFor(row));
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push(entry);
    if (row.eventAt === null) receiptOnly.push({ availableAt: row.availableAt, slot });
    else bySource.get(row.sourceId).push({ eventAt: row.eventAt, slot });
  }
  for (const [slot, at] of invalidTrades) {
    for (const entry of slots.get(slot) ?? []) entry.invalidAt = Math.min(entry.invalidAt, at);
  }
  for (const values of bySource.values()) values.sort((a, b) => a.eventAt - b.eventAt);
  issues.sort((a, b) => a.at - b.at || compareText(a.reason, b.reason));
  return { slots, bySource, issues, receiptOnly };
};

const getSources = (rows, alternativeReceipts, decisionAt, freshnessMs) => {
  const sources = {};
  for (const [sourceId, metadata] of Object.entries(marketSources)) {
    const observations = rows.filter((row) => row.sourceId === sourceId);
    const candidates = observations.filter((row) =>
      ['reference', 'trade', 'quote'].includes(row.kind),
    );
    const gaps = new Map();
    for (const row of observations) {
      if (row.kind === 'gap' && row.reason !== 'missing_source_timestamp')
        gaps.set(row.recordingId, row);
    }
    const isFresh = (row) => {
      const gap = gaps.get(row.recordingId);
      return (
        decisionAt - row.eventAt <= freshnessMs &&
        decisionAt - row.receivedAt <= freshnessMs &&
        (!gap || (row.availableAt > gap.availableAt && row.eventAt >= gap.eventAt))
      );
    };
    let fresh = null;
    for (let index = candidates.length - 1; index >= 0 && !fresh; index -= 1) {
      const row = candidates[index];
      fresh = isFresh(row) ? row : (alternativeReceipts.get(row)?.find(isFresh) ?? null);
    }
    const latest = fresh ?? candidates.at(-1) ?? null;
    const sourceAgeMs = latest ? decisionAt - latest.eventAt : null;
    const receiptAgeMs = latest ? decisionAt - latest.receivedAt : null;
    const reason = fresh
      ? null
      : !latest
        ? 'missing_price'
        : Math.max(sourceAgeMs, receiptAgeMs) > freshnessMs
          ? 'stale_price'
          : 'feed_gap';
    sources[sourceId] = {
      ...metadata,
      sourceId,
      available: Boolean(fresh),
      latest,
      sourceAgeMs,
      receiptAgeMs,
      reason,
    };
  }
  return sources;
};

const getWarmup = (bars, decisionAt) =>
  Object.fromEntries(
    marketIntervals.map((interval) => {
      const series = new Map();
      for (const bar of bars[interval]) {
        if (bar.endAt > decisionAt) continue;
        const key = serialize([bar.sourceId, bar.construction, bar.recordingId, bar.connectionId]);
        const previous = series.get(key);
        const eligible = bar.state === 'complete' && bar.close !== null;
        series.set(key, {
          sourceId: bar.sourceId,
          construction: bar.construction,
          recordingId: bar.recordingId,
          connectionId: bar.connectionId,
          endAt: bar.endAt,
          consecutiveCompleteBars: eligible
            ? (previous?.endAt === bar.startAt ? previous.consecutiveCompleteBars : 0) + 1
            : 0,
        });
      }
      const endAt = Math.floor(decisionAt / (interval * 1000)) * interval * 1000;
      return [
        interval,
        [...series.values()].map((item) => ({
          ...item,
          consecutiveCompleteBars: item.endAt === endAt ? item.consecutiveCompleteBars : 0,
        })),
      ];
    }),
  );

/** A pure, market-clock replay. Original recordings and synthetic fixtures form separate cohorts.
 * The report serializer content-hashes the projected feature snapshot and its source manifests.
 */
export const createMarketReplay = ({
  records = [],
  observations = [],
  freshnessMs = 5000,
  lookbackMs = 3600000,
  provenance = 'original-recording',
} = {}) => {
  if (
    !Array.isArray(records) ||
    !Array.isArray(observations) ||
    !isMarketTime(freshnessMs) ||
    !isMarketTime(lookbackMs) ||
    !validProvenances.includes(provenance)
  )
    throw new TypeError(
      'Supply market observations, a supported provenance, and positive millisecond windows.',
    );
  const index = prepareIndex(records, observations, provenance);
  const query = (
    decisionAt,
    { startAt = Math.max(1, decisionAt - lookbackMs), endAt = decisionAt, sourceId } = {},
  ) => {
    if (
      !isMarketTime(decisionAt) ||
      !isMarketTime(startAt) ||
      !isMarketTime(endAt) ||
      startAt > endAt ||
      endAt > decisionAt ||
      (sourceId !== undefined && !index.bySource.has(sourceId))
    )
      throw new TypeError('Invalid UTC millisecond decision cutoff or market observation window.');
    const queried = new Set();
    const rows = [];
    const alternativeReceipts = new Map();
    const exclusions = {};
    for (const source of sourceId ? [sourceId] : index.bySource.keys()) {
      const values = index.bySource.get(source);
      for (
        let cursor = lowerBound(values, startAt);
        cursor < values.length && values[cursor].eventAt <= endAt;
        cursor += 1
      ) {
        const { slot } = values[cursor];
        if (queried.has(slot)) continue;
        queried.add(slot);
        const resolved = resolveSlot(index.slots.get(slot), decisionAt);
        if (resolved.reason) exclusions[resolved.reason] = (exclusions[resolved.reason] ?? 0) + 1;
        if (resolved.row && resolved.row.eventAt >= startAt && resolved.row.eventAt <= endAt) {
          rows.push(resolved.row);
          if (resolved.alternativeReceipts?.length)
            alternativeReceipts.set(resolved.row, resolved.alternativeReceipts);
        }
      }
    }
    return { rows: rows.sort(compareEventTime), alternativeReceipts, exclusions };
  };
  const observationsAsOf = (decisionAt, window) => copy(query(decisionAt, window).rows);
  const asOf = (decisionAt) => {
    const startAt = Math.max(1, decisionAt - lookbackMs);
    const { rows, alternativeReceipts, exclusions } = query(decisionAt, {
      startAt: Math.max(1, startAt - 5001),
    });
    const observations = rows.filter((row) => row.eventAt >= startAt);
    const sources = getSources(observations, alternativeReceipts, decisionAt, freshnessMs);
    const reference = sources['cf-brti'];
    const spot = sources['coinbase-btc-usd'];
    const anchor = reference.available ? reference.latest : spot.available ? spot.latest : null;
    const tapeReceipts = [];
    for (const [row, receipts] of alternativeReceipts) {
      if (row.kind === 'trade') tapeReceipts.push(...receipts);
    }
    const bars = buildMarketBars(
      tapeReceipts.length ? [...rows, ...tapeReceipts].sort(compareEventTime) : rows,
      startAt,
      decisionAt,
    );
    for (const issue of index.issues) {
      if (issue.at > decisionAt) break;
      if (issue.at >= startAt) exclusions[issue.reason] = (exclusions[issue.reason] ?? 0) + 1;
    }
    const aligned =
      reference.available &&
      spot.available &&
      Math.abs(reference.latest.eventAt - spot.latest.eventAt) <= 1000;
    const receiptOnlyObservations = [];
    for (const entry of index.receiptOnly) {
      if (entry.availableAt > decisionAt) break;
      if (entry.availableAt < startAt) continue;
      const { row } = resolveSlot(index.slots.get(entry.slot), decisionAt);
      if (row) receiptOnlyObservations.push({ ...row, reason: 'missing_source_timestamp' });
    }
    return copy({
      schemaVersion: 'market-snapshot-v1',
      decisionAt,
      lookbackMs,
      freshnessMs,
      provenance,
      anchor,
      fallbackReason: anchor?.sourceId === 'coinbase-btc-usd' ? reference.reason : null,
      basis: {
        definition: 'coinbase-spot-minus-brti',
        currency: 'USD',
        maximumSkewMs: 1000,
        value: aligned ? Number(spot.latest.price) - Number(reference.latest.price) : null,
        reason: aligned ? null : 'contemporaneous_pair_unavailable',
        spotEventAt: spot.latest?.eventAt ?? null,
        indexEventAt: reference.latest?.eventAt ?? null,
      },
      sources,
      observations,
      receiptOnlyObservations,
      bars,
      quality: {
        exclusions,
        warmup: getWarmup(bars, decisionAt),
        derivativesTradeContinuity: 'unverified',
      },
    });
  };
  return { asOf, observationsAsOf };
};

/** Market-only live projection from the same normalizer outputs accepted by replay. */
export const buildMarketSnapshot = ({ decisionAt, ...options }) =>
  createMarketReplay(options).asOf(decisionAt);
