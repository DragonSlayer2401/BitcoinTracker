// @ts-check
import { compareEventTime } from '../../../../MarketData/features/MarketSnapshots/utils/marketBars.utils.js';
import {
  isMarketTime,
  marketSources,
  projectMarketObservation,
} from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';
import { measureAgreement } from './pressureAgreement.utils.js';
import {
  measureDepth,
  measureFuturesInterest,
  measureLiquidations,
  prepareBook,
} from './pressureLiquidity.utils.js';
import {
  futuresId,
  measureTapeWindow,
  prepareTape,
  pressureDirection,
  spotId,
  unavailablePressure as unavailable,
} from './pressureTape.utils.js';

const pressureSeconds = [5, 15, 30, 60, 120, 180, 300];
const vwapSeconds = [60, 300, 900];
const kinds = ['trade', 'heartbeat', 'quote', 'openInterest', 'liquidation', 'depth', 'gap'];
const empty = (sourceId, reason) => ({
  sourceId,
  reason,
  rows: [],
  recordingId: null,
  connectionId: null,
});
// Raw-v1 stores the recorder's numeric frame ordinal and projected entry index in its IDs.
// Recover them on the local projection so previously frozen snapshots retain wire order.
const restoreBybitPosition = (row) => {
  if (row.sourceId !== futuresId || !row.rawRecordId) return;
  const frame = Number(row.rawRecordId.slice(row.recordingId.length + 1));
  const entry = Number(row.id.slice(row.rawRecordId.length + 1));
  if (
    Number.isSafeInteger(frame) &&
    frame > 0 &&
    Number.isSafeInteger(entry) &&
    entry >= 0 &&
    row.rawRecordId === row.recordingId + '/' + frame &&
    row.id === row.rawRecordId + '/' + entry
  ) {
    row.ordinal = frame;
    row.frameEntry = entry;
  }
};
const receiptOrder = (a, b) =>
  a.receivedAt - b.receivedAt ||
  (a.ordinal ?? 0) - (b.ordinal ?? 0) ||
  (a.frameEntry ?? 0) - (b.frameEntry ?? 0) ||
  a.availableAt - b.availableAt;
const eventOrder = (a, b) =>
  // A stable sort retains receipt order for Bybit executions at the same exchange instant.
  a.sourceId === futuresId &&
  a.kind === b.kind &&
  a.eventAt === b.eventAt &&
  a.eventTimeNanoseconds === b.eventTimeNanoseconds
    ? 0
    : compareEventTime(a, b);

const selectStream = (snapshot, sourceId) => {
  const decisionAt = snapshot.decisionAt;
  if (!Array.isArray(snapshot.observations)) return empty(sourceId, 'missing_observation_history');
  if (
    !isMarketTime(snapshot.lookbackMs) ||
    !isMarketTime(snapshot.freshnessMs) ||
    !snapshot.quality?.exclusions ||
    typeof snapshot.quality.exclusions !== 'object' ||
    Array.isArray(snapshot.quality.exclusions) ||
    Object.values(snapshot.quality.exclusions).some(
      (count) => !Number.isSafeInteger(count) || count < 0,
    )
  )
    return empty(sourceId, 'missing_snapshot_quality');
  // Phase 1 excludes conflicting observations before emitting rows. Its v1 exclusion counters
  // lack source and window identities, so an affected snapshot cannot certify pressure.
  if (
    ['invalid_observation', 'conflicting_record_id', 'conflicting_observations'].some(
      (reason) => snapshot.quality?.exclusions?.[reason] > 0,
    )
  )
    return empty(sourceId, 'unscoped_snapshot_exclusions');
  const streams = new Map(),
    gaps = new Map();
  let observationReason = 'missing_original_venue_messages';
  for (const list of [snapshot.observations, snapshot.receiptOnlyObservations ?? []]) {
    if (!Array.isArray(list)) return empty(sourceId, 'invalid_observation_history');
    for (const input of list) {
      if (
        input?.sourceId !== sourceId ||
        !kinds.includes(input.kind) ||
        input.provenance !== snapshot.provenance
      )
        continue;
      if (
        input.receivedAt > decisionAt ||
        input.availableAt > decisionAt ||
        input.eventAt > decisionAt
      )
        continue;
      if ((input.eventAt ?? input.availableAt) < decisionAt - snapshot.lookbackMs) continue;
      if (!isMarketTime(input.availableAt))
        return empty(sourceId, 'missing_observation_availability');
      const row = projectMarketObservation(input);
      if (!row) return empty(sourceId, 'invalid_observation');
      if (row.kind === 'gap') {
        if (row.reason === 'missing_source_timestamp') continue;
        const prior = gaps.get(row.recordingId);
        if (!prior || prior.availableAt < row.availableAt) gaps.set(row.recordingId, row);
        continue;
      }
      if (sourceId === spotId) {
        if (row.connectionId == null) {
          observationReason = 'missing_stream_identity';
          continue;
        }
        if (!(
          row.receiptKind === 'per-message' ||
          (row.kind === 'depth' && row.eventAt === null && row.receiptKind === 'local-only')
        ))
          continue;
      } else if (!(
        row.receiptKind === 'per-message' ||
        (row.receiptKind === null && row.rawRecordId)
      ))
        continue;
      const key = JSON.stringify([row.recordingId, row.connectionId ?? null]);
      if (!streams.has(key)) streams.set(key, []);
      restoreBybitPosition(row);
      streams.get(key).push(row);
    }
  }
  const eligible = [];
  for (const [key, rows] of streams) {
    const [recordingId, connectionId] = JSON.parse(key);
    const gap = gaps.get(recordingId);
    const after = rows.filter(
      (row) =>
        !gap ||
        (row.availableAt > gap.availableAt && (row.eventAt ?? row.receivedAt) >= gap.eventAt),
    );
    if (!after.length) continue;
    after.sort(receiptOrder);
    let reason = null;
    const trades = new Set(),
      ids = new Set();
    let lastSequence = null;
    for (const row of after) {
      if (ids.has(row.id) || (row.kind === 'trade' && trades.has(row.tradeId)))
        reason = 'ambiguous_duplicate_observations';
      ids.add(row.id);
      if (row.kind === 'trade') {
        trades.add(row.tradeId);
        const sequence = row.sequence === null ? null : BigInt(row.sequence);
        if (lastSequence !== null && sequence !== null && sequence < lastSequence)
          reason = 'trade_sequence_regression';
        if (sequence !== null) lastSequence = sequence;
      }
    }
    const latestReceipt = after.at(-1).receivedAt;
    eligible.push({
      sourceId,
      recordingId,
      connectionId,
      rows: after.sort(eventOrder),
      reason,
      latestReceipt,
    });
  }
  eligible.sort((a, b) => b.latestReceipt - a.latestReceipt);
  if (eligible.length > 1 && decisionAt - eligible[1].latestReceipt <= 5000)
    return empty(sourceId, 'ambiguous_recording_streams');
  return eligible[0] ?? empty(sourceId, gaps.size ? 'feed_gap' : observationReason);
};

const checked = (metric) => {
  // Overflow can occur even when every source decimal is finite (turnover, ratios, rates).
  const hasOverflow = (value) =>
    typeof value === 'number'
      ? !Number.isFinite(value)
      : value !== null && typeof value === 'object' && Object.values(value).some(hasOverflow);
  return hasOverflow(metric) ? unavailable('nonfinite_measurement') : metric;
};

const getVenueTape = (stream, snapshot) =>
  prepareTape(stream, snapshot.decisionAt, Math.min(snapshot.freshnessMs ?? 5000, 5000));

const getTapeEvidence = (measured) => {
  const flow = checked(measured.flow);
  const response = checked(measured.response);
  const absorption =
    flow.available && response.available
      ? checked(measured.absorption)
      : unavailable(flow.reason ?? response.reason);
  return { flow, response, absorption };
};

// The offline absorption study needs the same tape and admission checks as confirmation.
// It can skip reconstructing the depth book and computing unrelated timeframes.
export const measureAbsorptionWindow = (snapshot, sourceId, seconds) => {
  const tape = getVenueTape(selectStream(snapshot, sourceId), snapshot);
  const endAt = tape.endAt;
  const startAt = endAt - seconds * 1000;
  return { seconds, startAt, endAt, ...getTapeEvidence(measureTapeWindow(tape, startAt, endAt)) };
};

const measureVenue = (snapshot, sourceId) => {
  const stream = selectStream(snapshot, sourceId);
  const tape = getVenueTape(stream, snapshot);
  const book = sourceId === spotId ? prepareBook(stream, snapshot.decisionAt) : null;
  const windows = {},
    vwap = {};
  for (const seconds of [...pressureSeconds, 900]) {
    const { endAt } = tape;
    const startAt = endAt - seconds * 1000;
    const measured = measureTapeWindow(tape, startAt, endAt);
    if (vwapSeconds.includes(seconds))
      vwap[seconds] = { startAt, endAt, seconds, ...checked(measured.vwap) };
    if (seconds === 900) continue;
    const depth = book
      ? measureDepth(book, startAt, endAt)
      : unavailable('no_subscribed_futures_book');
    const openInterest = book
      ? unavailable('not_a_derivatives_instrument')
      : measureFuturesInterest(stream, startAt, endAt);
    const liquidations = book
      ? unavailable('not_a_derivatives_instrument')
      : measureLiquidations(stream, tape, startAt, endAt);
    windows[seconds] = {
      startAt,
      endAt,
      seconds,
      ...getTapeEvidence(measured),
      largeTrades: checked(measured.largeTrades),
      depth: checked(depth),
      openInterest: checked(openInterest),
      liquidations: checked(liquidations),
    };
  }
  const marker = tape.marker;
  const maxInputAvailableAt =
    stream.rows.reduce((max, row) => Math.max(max, row.availableAt), 0) || null;
  const maxInputReceivedAt =
    stream.rows.reduce((max, row) => Math.max(max, row.receivedAt), 0) || null;
  return {
    tape,
    venue: {
      sourceId,
      ...marketSources[sourceId],
      recordingId: stream.recordingId,
      connectionId: stream.connectionId,
      continuity:
        sourceId === spotId ? 'heartbeat-and-contiguous-trade-ids' : 'unverified-cross-sequence',
      health: {
        reason: stream.reason ?? windows[5].flow.reason,
        markerEventAt: marker?.eventAt ?? null,
        markerReceivedAt: marker?.receivedAt ?? null,
        markerAvailableAt: marker?.availableAt ?? null,
        maxInputAvailableAt,
        maxInputReceivedAt,
        clockScope: 'all-retained-venue-inputs',
        sourceAgeMs: marker ? snapshot.decisionAt - marker.eventAt : null,
        receiptAgeMs: marker ? snapshot.decisionAt - marker.receivedAt : null,
      },
      cvd: checked(tape.cvd),
      windows,
      vwap,
    },
  };
};

/** A market-only, as-of diagnostic. Signed BTC, book sizes and OI retain their venue instruments. */
export const analyzeMarketPressure = (snapshot) => {
  if (
    snapshot?.schemaVersion !== 'market-snapshot-v1' ||
    !isMarketTime(snapshot.decisionAt) ||
    !['original-recording', 'synthetic-fixture'].includes(snapshot.provenance)
  )
    throw new TypeError('Expected a receipt-dated market-snapshot-v1 decision.');
  const spot = measureVenue(snapshot, spotId),
    futures = measureVenue(snapshot, futuresId);
  const venues = { [spotId]: spot.venue, [futuresId]: futures.venue };
  const cues = [],
    crossVenue = {};
  const add = (
    family,
    sourceId,
    window,
    metric,
    value,
    unit,
    quality,
    direction = pressureDirection(value),
  ) => {
    if (Number.isFinite(value))
      cues.push({
        family,
        sourceId,
        seconds: window.seconds,
        startAt: window.startAt,
        endAt: window.endAt,
        metric,
        value,
        unit,
        direction,
        quality,
      });
  };
  for (const venue of Object.values(venues)) {
    const { sourceId } = venue;
    for (const window of Object.values(venue.windows)) {
      const { flow, depth, absorption, liquidations } = window;
      if (flow.available && flow.imbalance != null)
        add(
          sourceId === spotId ? 'spot-flow' : 'futures-flow',
          sourceId,
          window,
          'aggressorImbalance',
          flow.imbalance,
          'ratio',
          flow.quality,
        );
      if (depth.available && depth.bands[10].imbalance != null)
        add(
          'book',
          sourceId,
          window,
          'depthImbalance10Bps',
          depth.bands[10].imbalance,
          'ratio',
          'observed',
        );
      if (absorption.candidate)
        add(
          'absorption',
          sourceId,
          window,
          'absorbedSignedVolume',
          absorption.signedBtc,
          'BTC',
          absorption.quality,
          absorption.direction,
        );
      if (liquidations.available)
        add(
          'liquidations',
          sourceId,
          window,
          'shortMinusLongLiquidations',
          liquidations.shortBtc - liquidations.longBtc,
          'BTC',
          'observed',
        );
    }
    for (const window of Object.values(venue.vwap))
      if (window.available)
        add(
          'vwap',
          sourceId,
          window,
          'transactionVwapDeviation',
          window.deviationBps,
          'bps',
          window.quality,
        );
  }
  for (const seconds of pressureSeconds) {
    const pair = checked(
      measureAgreement(
        spot.tape,
        futures.tape,
        spot.venue.windows[seconds],
        futures.venue.windows[seconds],
      ),
    );
    crossVenue[seconds] = pair;
    if (pair.available)
      add(
        'cross-venue',
        'coinbase-btc-usd/bybit-btcusdt',
        pair,
        'flowDirectionAgreement',
        pair.flowAgreement === 'aligned' ? 1 : pair.flowAgreement === 'divergent' ? -1 : 0,
        'agreement',
        'observed',
        pair.direction,
      );
  }
  return {
    featureVersion: 'market-pressure-v1',
    decisionAt: snapshot.decisionAt,
    provenance: snapshot.provenance,
    boundary: '(start,end]',
    venues,
    crossVenue,
    cues,
  };
};
