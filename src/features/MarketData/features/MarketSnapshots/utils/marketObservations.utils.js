// Source and instrument identity are part of the feature definition. USDT stays denominated in USDT.
export const marketSources = {
  'cf-brti': { venue: 'CF Benchmarks', instrument: 'BRTI', currency: 'USD', basis: 'index' },
  'coinbase-btc-usd': {
    venue: 'Coinbase Exchange',
    instrument: 'BTC-USD',
    currency: 'USD',
    basis: 'spot',
  },
  'bybit-btcusdt': {
    venue: 'Bybit',
    instrument: 'BTCUSDT',
    currency: 'USDT',
    basis: 'linear-perpetual',
  },
};

export const isMarketTime = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
export const compareText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512;
const numeric = (value) =>
  typeof value === 'number' ||
  (typeof value === 'string' && value.length <= 202 && /^\d+(\.\d+)?$/.test(value));
const price = (value) => numeric(value) && Number.isFinite(Number(value)) && Number(value) > 0;
const size = (value) =>
  price(value) ||
  value === 0 ||
  (typeof value === 'string' && value.length <= 202 && /^0+(\.0+)?$/.test(value));
const validSequence = (value) =>
  value == null ||
  (typeof value === 'string' && /^\d{1,40}$/.test(value)) ||
  (Number.isSafeInteger(value) && value >= 0);
const sourcesForKind = {
  reference: ['cf-brti'],
  trade: ['coinbase-btc-usd', 'bybit-btcusdt'],
  heartbeat: ['coinbase-btc-usd'],
  candle: ['coinbase-btc-usd'],
  quote: ['coinbase-btc-usd', 'bybit-btcusdt'],
  ticker: ['coinbase-btc-usd', 'bybit-btcusdt'],
  depth: ['coinbase-btc-usd'],
  openInterest: ['bybit-btcusdt'],
  liquidation: ['bybit-btcusdt'],
  gap: Object.keys(marketSources),
};

const readLevels = (levels, withSide = false) => {
  if (!Array.isArray(levels) || levels.length > 50000) return null;
  const accepted = [];
  for (const level of levels) {
    if (
      !price(level?.price) ||
      !size(level.size) ||
      (withSide && !['buy', 'sell'].includes(level.side))
    )
      return null;
    accepted.push({
      price: level.price,
      size: level.size,
      ...(withSide ? { side: level.side } : {}),
    });
  }
  return accepted;
};

/** @typedef {{kind: string, sourceId: string, recordingId: string, instrument: string,
 * currency: string, eventAt: number, receivedAt: number, availableAt: number, id: string,
 * provenance: string, sequence: string|null}} MarketObservation
 */
// Construct each kind field by field; incoming archives and live payloads may also contain contract data.
export const projectMarketObservation = (row) => {
  const source = Object.hasOwn(marketSources, row?.sourceId) && marketSources[row.sourceId];
  const availableAt = row?.availableAt === undefined ? row?.receivedAt : row.availableAt;
  const isUntimedBook = row?.eventAt === null && row.kind === 'depth' && row.changes == null;
  if (
    !source ||
    !Object.hasOwn(sourcesForKind, row.kind) ||
    !sourcesForKind[row.kind].includes(row.sourceId) ||
    source.instrument !== row.instrument ||
    source.currency !== row.currency ||
    !isId(row.id) ||
    !isId(row.recordingId) ||
    !validSequence(row.sequence) ||
    !isMarketTime(row.receivedAt) ||
    !isMarketTime(availableAt) ||
    availableAt < row.receivedAt ||
    (!isUntimedBook && !isMarketTime(row.eventAt)) ||
    row.eventAt > row.receivedAt
  )
    return null;
  const base = {
    kind: row.kind === 'ticker' ? 'quote' : row.kind,
    sourceId: row.sourceId,
    instrument: source.instrument,
    currency: source.currency,
    recordingId: row.recordingId,
    id: row.id,
    provenance: row.provenance,
    eventAt: row.eventAt,
    receivedAt: row.receivedAt,
    availableAt,
    sequence: row.sequence == null ? null : String(row.sequence),
    receiptKind: ['batch', 'history-batch', 'per-message', 'local-only'].includes(row.receiptKind)
      ? row.receiptKind
      : null,
  };
  if (row.rawRecordId != null) {
    if (!isId(row.rawRecordId)) return null;
    base.rawRecordId = row.rawRecordId;
  }
  if (row.sourceEventId != null) {
    if (!isId(row.sourceEventId)) return null;
    base.sourceEventId = row.sourceEventId;
  }
  for (const field of ['captureSequence', 'ordinal']) {
    if (row[field] == null) continue;
    if (!Number.isSafeInteger(row[field]) || row[field] < 0) return null;
    base[field] = row[field];
  }
  for (const clock of [
    'sourcePublishedAt',
    'sourceReceivedAt',
    'providerSentAt',
    'responseServerAt',
  ]) {
    if (row[clock] == null) continue;
    if (!isMarketTime(row[clock]) || row[clock] < row.eventAt || row[clock] > row.receivedAt)
      return null;
    base[clock] = row[clock];
  }
  if (row.eventTimeNanoseconds != null) {
    if (
      typeof row.eventTimeNanoseconds !== 'string' ||
      !/^[1-9]\d{0,24}$/.test(row.eventTimeNanoseconds)
    )
      return null;
    const nanoseconds = BigInt(row.eventTimeNanoseconds);
    if (
      nanoseconds / 1000000n !== BigInt(row.eventAt) ||
      nanoseconds > BigInt(row.receivedAt) * 1000000n
    )
      return null;
    base.eventTimeNanoseconds = row.eventTimeNanoseconds;
  }
  if (row.connectionId != null) {
    if (!Number.isSafeInteger(row.connectionId) || row.connectionId < 0) return null;
    base.connectionId = row.connectionId;
  }
  if (row.kind === 'reference' || row.kind === 'candle') {
    if (row.revision != null && (!Number.isSafeInteger(row.revision) || row.revision < 1))
      return null;
    if (
      row.amendedAt != null &&
      (!isMarketTime(row.amendedAt) ||
        row.amendedAt < row.eventAt ||
        row.amendedAt > row.receivedAt)
    )
      return null;
    base.revision = row.revision ?? null;
    base.amendedAt = row.amendedAt ?? null;
    if (row.kind === 'reference') {
      if (
        !price(row.price) ||
        row.eventAt % 1000 ||
        (row.repeatOfPreviousValue != null && typeof row.repeatOfPreviousValue !== 'boolean')
      )
        return null;
      return {
        ...base,
        price: row.price,
        repeatOfPreviousValue: row.repeatOfPreviousValue === true,
      };
    }
    const { startAt, endAt, open, high, low, close, volume } = row;
    if (
      !isMarketTime(startAt) ||
      startAt % 60000 ||
      endAt !== startAt + 60000 ||
      endAt !== base.eventAt ||
      ![open, high, low, close].every(price) ||
      !size(volume) ||
      Number(low) > Math.min(Number(open), Number(close)) ||
      Number(high) < Math.max(Number(open), Number(close))
    )
      return null;
    return { ...base, startAt, endAt, open, high, low, close, volume };
  }
  if (row.kind === 'trade' || row.kind === 'heartbeat') {
    if (
      !isId(row.tradeId) ||
      (row.sourceId === 'coinbase-btc-usd' && !/^\d{1,30}$/.test(row.tradeId))
    )
      return null;
    base.tradeId = row.tradeId;
    if (row.kind === 'heartbeat') return base;
  }
  if (row.kind === 'trade' || row.kind === 'liquidation') {
    if (
      row.blockTrade === true ||
      !price(row.price) ||
      !price(row.size) ||
      (row.side != null && !['buy', 'sell', 'Buy', 'Sell'].includes(row.side))
    )
      return null;
    if (row.kind === 'liquidation' && row.positionSide != null) {
      if (!['long', 'short'].includes(row.positionSide)) return null;
      base.positionSide = row.positionSide;
    }
    return {
      ...base,
      price: row.price,
      size: row.size,
      quantityUnit: 'BTC',
      side: row.side?.toLowerCase() ?? null,
    };
  }
  if (base.kind === 'quote') {
    if (!price(row.price)) return null;
    base.price = row.price;
    for (const key of ['bid', 'ask', 'mark', 'index']) {
      if (row[key] == null) continue;
      if (!price(row[key])) return null;
      base[key] = row[key];
    }
    for (const key of ['bidSize', 'askSize']) {
      if (row[key] == null) continue;
      if (!size(row[key])) return null;
      base[key] = row[key];
    }
    if (base.bid != null && base.ask != null && Number(base.bid) > Number(base.ask)) return null;
    return base;
  }
  if (row.kind === 'openInterest')
    return size(row.openInterest)
      ? { ...base, openInterest: row.openInterest, quantityUnit: 'BTC' }
      : null;
  if (row.kind === 'gap') {
    if (typeof row.conflictingTradeId === 'string' && /^\d{1,30}$/.test(row.conflictingTradeId))
      base.conflictingTradeId = row.conflictingTradeId;
    return {
      ...base,
      reason: [
        'disconnect',
        'capture_stopped',
        'sequence_gap',
        'invalid_observation',
        'feed_unavailable',
        'clock_regression',
        'missing_source_timestamp',
        'conflicting_trade',
      ].includes(row.reason)
        ? row.reason
        : 'source_gap',
    };
  }
  if (row.changes != null) {
    const changes = readLevels(row.changes, true);
    return changes ? { ...base, changes } : null;
  }
  const bids = readLevels(row.bids);
  const asks = readLevels(row.asks);
  return bids && asks ? { ...base, bids, asks } : null;
};

// Original captures keep the WebSocket sequence in the raw envelope. The archive's
// capture sequence and ordinal describe local storage and cannot stand in for it.
const readBenchmarkSequence = (rawPayload) => {
  if (typeof rawPayload !== 'string') return null;
  try {
    const frame = JSON.parse(rawPayload);
    if (
      frame?.type === 'cfbenchmarks_value' &&
      frame.msg?.index_id === 'BRTI' &&
      Number.isSafeInteger(frame.seq) &&
      frame.seq >= 0
    )
      return frame.seq;
  } catch {
    // An archived value may have independently verifiable clocks but no usable sequence.
  }
  return null;
};

// event-source-record-v1 inputs have already passed the recording loader's integrity and
// normalization replay checks. Neither Kalshi contract metadata nor its binary book enters here.
export const projectCaptureRows = (record) => {
  if (
    record?.schemaVersion !== 'event-source-record-v1' ||
    !isId(record.sourceId) ||
    !isId(record.id) ||
    !isMarketTime(record.receivedAt) ||
    !isMarketTime(record.availableAt) ||
    record.receivedAt !== record.input?.receivedAt ||
    record.availableAt < record.receivedAt
  )
    return [];
  const sourceId = record.sourceKind === 'coinbase' ? 'coinbase-btc-usd' : 'cf-brti';
  const base = {
    sourceId,
    recordingId: record.sourceId,
    instrument: marketSources[sourceId].instrument,
    currency: marketSources[sourceId].currency,
    receivedAt: record.receivedAt,
    availableAt: record.availableAt,
    provenance: record.provenance,
    id: record.id,
    captureSequence: record.captureSequence,
    ordinal: record.ordinal,
  };
  const gap = (reason) => ({
    ...base,
    id: record.id + ':gap',
    kind: 'gap',
    eventAt: record.receivedAt,
    reason,
  });
  const input = record.input;
  const normalized = record.normalized;
  if (record.sourceKind === 'kalshi' || record.sourceKind === 'historical') {
    if (input.kind === 'capture-stopped') return [gap('capture_stopped')];
    if (
      input.kind === 'reference-status' &&
      ['stopped', 'unauthorized', 'unavailable', 'not-configured', 'stale'].includes(input.status)
    )
      return [gap('feed_unavailable')];
    if (
      !['benchmark-frame', 'benchmark-rest'].includes(input.kind) ||
      !['accepted', 'partial'].includes(normalized?.disposition) ||
      !Array.isArray(normalized?.observations)
    )
      return [];
    const streamIdentity =
      input.kind === 'benchmark-frame'
        ? {
            sequence: readBenchmarkSequence(input.rawPayload),
            connectionId:
              Number.isSafeInteger(input.connectionId) && input.connectionId > 0
                ? input.connectionId
                : null,
          }
        : {};
    return normalized.observations.flatMap((observation, index) => {
      if (
        observation?.source?.id !== sourceId ||
        observation.indexId !== 'BRTI' ||
        observation.canonicalSecond !== true ||
        observation.receivedAt !== record.receivedAt ||
        [
          'firstSeenAt',
          'sourcePublishedAt',
          'providerReceivedAt',
          'providerSentAt',
          'responseServerAt',
        ].some(
          (field) =>
            observation[field] != null &&
            (!isMarketTime(observation[field]) || observation[field] > record.receivedAt),
        )
      )
        return [];
      return [
        {
          ...base,
          ...streamIdentity,
          kind: 'reference',
          id: record.id + ':' + index,
          eventAt: observation.sourceCalculatedAt,
          price: observation.value,
          amendedAt: observation.sourceAmendedAt,
          revision: observation.revision,
          sourcePublishedAt: observation.sourcePublishedAt,
          sourceReceivedAt: observation.providerReceivedAt,
          providerSentAt: observation.providerSentAt,
          responseServerAt: observation.responseServerAt,
          repeatOfPreviousValue: observation.repeatOfPreviousValue,
          receiptKind: input.kind === 'benchmark-rest' ? 'batch' : 'per-message',
        },
      ];
    });
  }
  if (record.sourceKind !== 'coinbase' || !normalized) return [];
  const rows = [];
  if (input.kind === 'connection' && input.state !== 'connected') rows.push(gap('disconnect'));
  else if (
    normalized.gaps?.length ||
    ['invalid', 'out_of_order'].includes(normalized.disposition)
  ) {
    let signal = gap('sequence_gap');
    if (normalized.notes?.includes('conflicting_event_id') && typeof input.payload === 'string') {
      try {
        const message = JSON.parse(input.payload);
        if (message.type === 'match')
          signal = {
            ...signal,
            reason: 'conflicting_trade',
            conflictingTradeId: String(message.trade_id),
          };
      } catch {
        /* The malformed original frame still interrupts coverage. */
      }
    }
    rows.push(signal);
  }
  const observed = normalized.observation;
  if (
    observed?.source?.id !== sourceId ||
    observed.instrument !== base.instrument ||
    observed.receivedAt !== record.receivedAt ||
    normalized.disposition !== 'accepted'
  )
    return rows;
  if (observed.kind === 'snapshot' && observed.time == null)
    return [
      ...rows,
      {
        ...base,
        kind: 'depth',
        eventAt: null,
        connectionId: observed.connectionId,
        sequence: observed.sequence,
        receiptKind: 'local-only',
        bids: observed.bids,
        asks: observed.asks,
      },
    ];
  const kind = { match: 'trade', heartbeat: 'heartbeat', ticker: 'quote', l2update: 'depth' }[
    observed.kind
  ];
  if (!kind) return rows; // last_match is a subscription marker, never a new execution.
  if (
    kind === 'heartbeat' &&
    (normalized.health?.status !== 'connected' ||
      normalized.health.hasGap ||
      ![null, 'quote_missing_or_stale'].includes(normalized.health.reason))
  )
    return rows;
  rows.push({
    ...base,
    kind,
    connectionId: observed.connectionId,
    eventAt: observed.time,
    eventTimeNanoseconds: observed.eventTimeNanoseconds,
    sequence: observed.sequence,
    receiptKind: 'per-message',
    tradeId: observed.tradeId,
    price: observed.price,
    size: observed.size,
    side: observed.aggressorSide,
    bid: observed.bid,
    ask: observed.ask,
    bidSize: observed.bidSize,
    askSize: observed.askSize,
    changes: observed.changes,
  });
  return rows;
};
