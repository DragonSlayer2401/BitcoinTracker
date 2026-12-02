import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseCandles } from '../../coinbase/coinbase.service';
import { isMarketTime } from './marketInventory.service';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const price = (value) => Number.isFinite(value) && value > 0;
const clock = (eventAt, receivedAt, capturedAt) =>
  isMarketTime(eventAt) &&
  isMarketTime(receivedAt) &&
  eventAt <= receivedAt &&
  receivedAt <= capturedAt;

/** A current chart database can exist without either historical snapshot table. */
export const getSnapshotArchiveSequence = (database, asOf = Number.MAX_SAFE_INTEGER) => {
  if (!database) return null;
  const { count } = database
    .prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name IN ('research_input_snapshots', 'evidence_events')",
    )
    .get();
  if (count !== 2) return null;
  return (
    database
      .prepare('SELECT MAX(sequence) AS seq FROM evidence_events WHERE recorded_at <= ?')
      .get(asOf).seq ?? 0
  );
};

/** Project only individually attributable fields; the surrounding contract snapshot never becomes market input. */
export const readSnapshotArchive = ({
  database,
  databasePath,
  origin,
  inventory,
  asOf,
  maxSequence,
  marketStartAt,
  marketEndAt,
  synthetic,
}) => {
  const db =
    database ??
    new DatabaseSync(pathToFileURL(databasePath).href + '?mode=ro&immutable=1', { readOnly: true });
  const digest = createHash('sha256');
  const candidates = new Map();
  const add = (
    sourceId,
    kind,
    interval,
    eventAt,
    receivedAt,
    receiptKind,
    reason = null,
    count = 1,
  ) =>
    inventory.record({
      origin,
      sourceId,
      kind,
      interval,
      eventAt,
      receivedAt,
      receiptKind,
      status: reason ? 'excluded' : 'observed',
      reason,
      count,
    });
  const inWindow = (time, receivedAt) =>
    marketStartAt != null &&
    time >= marketStartAt &&
    time <= marketEndAt &&
    receivedAt <= marketEndAt;
  const keep = (sourceId, kind, eventAt, receivedAt, fields, pointer, receiptKind) => {
    const instrument = sourceId === 'cf-brti' ? 'BRTI' : 'BTC-USD';
    const event = {
      kind,
      sourceId,
      recordingId: origin,
      instrument,
      currency: 'USD',
      eventAt,
      receivedAt,
      availableAt: receivedAt,
      provenance: synthetic ? 'synthetic-fixture' : 'original-recording',
      receiptKind,
      ...fields,
    };
    // Overlapping snapshots repeat the same receipt. Preserve different values/clocks and their raw locator.
    const identity =
      kind === 'reference'
        ? JSON.stringify([
            sourceId,
            kind,
            eventAt,
            fields.price,
            fields.amendedAt,
            fields.repeatOfPreviousValue,
            receiptKind,
            receiptKind === 'per-message' ? fields.sequence : null,
            fields.connectionId ?? null,
          ])
        : JSON.stringify(event);
    if ((candidates.get(identity)?.receivedAt ?? Infinity) <= receivedAt) return;
    candidates.set(identity, { ...event, id: hash(JSON.stringify(event)), rawRecordId: pointer });
  };
  try {
    if (!database) db.exec('PRAGMA query_only=ON; BEGIN');
    const latest = getSnapshotArchiveSequence(db, asOf);
    if (latest === null) {
      return {
        events: [],
        source: {
          sourceId: origin,
          sourceKind: 'sqlite-input-snapshots',
          status: 'missing',
          reason: 'historical_snapshot_tables_absent',
          recordCount: 0,
        },
      };
    }
    const limit = Math.min(maxSequence ?? latest, latest);
    let recordCount = 0,
      rejected = 0;
    const query =
      db.prepare(`SELECT s.sequence,s.snapshot_id,s.forecast_id,s.captured_at,s.content_hash,s.payload,
      e.sequence AS evidence_sequence,e.forecast_id AS evidence_forecast_id,e.recorded_at,e.payload AS evidence_payload,e.content_hash AS evidence_hash
      FROM research_input_snapshots s JOIN evidence_events e ON e.event_id=s.snapshot_id
      WHERE e.sequence<=? AND e.recorded_at<=? AND s.captured_at<=? ORDER BY s.sequence`);
    for (const row of query.iterate(limit, asOf, asOf)) {
      recordCount++;
      const actual = hash(row.payload);
      const evidenceHash = hash(row.evidence_payload);
      digest.update(
        JSON.stringify([
          row.evidence_sequence,
          row.recorded_at,
          row.evidence_hash,
          evidenceHash,
          row.sequence,
          row.captured_at,
          row.content_hash,
          actual,
        ]) + '\n',
      );
      let snapshot, evidence;
      try {
        snapshot = JSON.parse(row.payload);
        evidence = JSON.parse(row.evidence_payload);
      } catch {
        /* Invalid JSON is excluded below. */
      }
      const capturedAt = row.captured_at;
      if (
        evidenceHash !== row.evidence_hash ||
        evidence?.event !== 'decision' ||
        evidence.eventId !== row.snapshot_id ||
        evidence.forecastId !== row.forecast_id ||
        row.evidence_forecast_id !== row.forecast_id ||
        evidence.featureCutoffAt !== capturedAt ||
        evidence.recordedAt !== row.recorded_at ||
        capturedAt > row.recorded_at ||
        evidence.researchReplay?.snapshotId !== row.snapshot_id ||
        evidence.researchReplay?.status !== 'stored' ||
        evidence.researchReplay.contentHash !== actual
      ) {
        rejected++;
        add(
          'sqlite',
          'input-snapshot',
          'snapshot',
          null,
          capturedAt,
          'archive',
          'decision_snapshot_link_invalid',
        );
        continue;
      }
      if (
        actual !== row.content_hash ||
        snapshot?.version !== 'kalshi-input-replay-v1' ||
        snapshot.capturedAt !== capturedAt ||
        !isMarketTime(capturedAt) ||
        snapshot.input?.now !== capturedAt
      ) {
        rejected++;
        add(
          'sqlite',
          'input-snapshot',
          'snapshot',
          null,
          capturedAt,
          'archive',
          'snapshot_integrity_or_version',
        );
        continue;
      }
      const input = snapshot.input;
      const prefix = String(row.sequence);
      const benchmark = input.benchmark;
      if (benchmark?.source === 'CF Benchmarks BRTI' && Array.isArray(benchmark.samples)) {
        for (const [i, sample] of benchmark.samples.entries()) {
          const time = sample?.time;
          const isStream = sample?.provenance === 'kalshi-websocket';
          const isSeed = sample?.provenance === 'rest-history';
          const isBatch =
            sample?.provenance == null &&
            [null, undefined, 'kalshi-rest'].includes(benchmark.transport) &&
            sample?.receivedAt == null;
          const receiptKind = isStream
            ? 'per-message'
            : isSeed
              ? 'history-batch'
              : isBatch
                ? 'batch'
                : 'unknown';
          const receipt = isStream || isSeed ? sample.receivedAt : benchmark.receivedAt;
          let reason = null;
          if (!isStream && !isSeed && !isBatch) reason = 'unverified_provenance';
          else if (
            !clock(time, receipt, capturedAt) ||
            time % 1000 ||
            !price(sample.price) ||
            (sample.repeatOfPreviousValue != null &&
              typeof sample.repeatOfPreviousValue !== 'boolean') ||
            (sample.amendTime != null && !clock(time, sample.amendTime, receipt)) ||
            (sample.sourceReceivedAt != null && !clock(time, sample.sourceReceivedAt, receipt)) ||
            (isStream &&
              (!isMarketTime(sample.sourceReceivedAt) ||
                !Number.isSafeInteger(sample.sequence) ||
                sample.sequence < 0))
          )
            reason = 'invalid_reference_or_clock';
          add(
            'cf-brti',
            'reference',
            '1s',
            time,
            receipt,
            receiptKind,
            reason ?? (sample?.repeatOfPreviousValue === true ? 'repeated_reference' : null),
          );
          if (!reason && inWindow(time, receipt))
            keep(
              'cf-brti',
              'reference',
              time,
              receipt,
              {
                price: sample.price,
                sequence: isStream ? sample.sequence : null,
                ...(isStream && Number.isSafeInteger(sample.connectionId) && sample.connectionId > 0
                  ? { connectionId: sample.connectionId }
                  : {}),
                amendedAt: sample.amendTime ?? null,
                sourceReceivedAt: sample.sourceReceivedAt ?? null,
                repeatOfPreviousValue: sample.repeatOfPreviousValue === true,
              },
              prefix + '/benchmark.samples/' + i,
              receiptKind,
            );
        }
      }
      const ticker = input.ticker;
      if (ticker) {
        const valid =
          clock(ticker.time, ticker.receivedAt, capturedAt) &&
          [ticker.price, ticker.bid, ticker.ask].every(price) &&
          ticker.bid <= ticker.ask;
        add(
          'coinbase-btc-usd',
          'quote',
          'event',
          ticker.time,
          ticker.receivedAt,
          'per-message',
          valid ? null : 'invalid_quote_or_clock',
        );
        if (valid && inWindow(ticker.time, ticker.receivedAt))
          keep(
            'coinbase-btc-usd',
            'quote',
            ticker.time,
            ticker.receivedAt,
            { price: ticker.price, bid: ticker.bid, ask: ticker.ask, sequence: null },
            prefix + '/ticker',
            'per-message',
          );
      }
      for (const [index, candle] of (input.candles ?? []).entries()) {
        const time = candle?.time;
        const endAt = isMarketTime(time) ? time + 60000 : null;
        const receipt = input.candlesReceivedAt;
        let reason = null;
        if (!isMarketTime(receipt)) reason = 'missing_batch_receipt';
        else if (!clock(endAt, receipt, capturedAt)) reason = 'open_bar_or_invalid_clock';
        else {
          try {
            parseCandles(
              [[time / 1000, candle.low, candle.high, candle.open, candle.close, candle.volume]],
              receipt,
            );
          } catch {
            reason = 'invalid_ohlcv';
          }
        }
        add('coinbase-btc-usd', 'candle', '1m', time, receipt, 'batch', reason);
        if (!reason && inWindow(endAt, receipt))
          keep(
            'coinbase-btc-usd',
            'candle',
            endAt,
            receipt,
            {
              startAt: time,
              endAt,
              open: candle.open,
              high: candle.high,
              low: candle.low,
              close: candle.close,
              volume: candle.volume,
              sequence: null,
            },
            prefix + '/candles/' + index,
            'batch',
          );
      }
      if (input.stream?.flow)
        add(
          'coinbase-btc-usd',
          'trade-flow',
          'snapshot',
          null,
          capturedAt,
          'archive',
          'aggregate_without_raw_trades',
        );
      if (input.stream?.liquidity)
        add(
          'coinbase-btc-usd',
          'depth',
          'snapshot',
          input.stream.liquidity.updatedAt,
          capturedAt,
          'archive',
          'aggregate_without_book_frames',
        );
      const futures = input.derivatives;
      if (futures?.source === 'bybit-linear' && futures.symbol === 'BTCUSDT') {
        for (const [field, kind, reason] of [
          ['windows', 'trade-flow', 'aggregate_without_raw_trades'],
          ['liquidations', 'liquidation', 'aggregate_without_raw_liquidations'],
          ['ticker', 'quote', 'missing_individual_ticker_receipt'],
        ]) {
          if (futures[field])
            add(
              'bybit-btcusdt',
              kind,
              'snapshot',
              field === 'ticker' ? futures.ticker.time : null,
              capturedAt,
              'archive',
              reason,
            );
        }
        if (futures.ticker?.openInterest != null)
          add(
            'bybit-btcusdt',
            'openInterest',
            'snapshot',
            futures.ticker.time,
            capturedAt,
            'archive',
            'missing_individual_ticker_receipt',
          );
      }
    }
    // Local arrival order cannot resolve conflicting prices without an authoritative amendment.
    const events = [...candidates.values()].sort(
      (a, b) => a.receivedAt - b.receivedAt || a.id.localeCompare(b.id),
    );
    return {
      events,
      source: {
        sourceId: origin,
        sourceKind: 'sqlite-input-snapshots',
        provenance: synthetic ? 'synthetic-fixture' : 'original-recording',
        schemaVersion: 'kalshi-input-replay-v1',
        status: rejected ? 'partial' : 'verified',
        recordCount,
        rejected,
        maxSequence: limit,
        contentDigest: digest.digest('hex'),
      },
    };
  } finally {
    if (!database) db.close();
  }
};
