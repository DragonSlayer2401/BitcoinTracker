import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadEventDatasetSources } from '../eventDatasets/eventDatasetSources.service';
import { getSpotRecordingStatus } from '../../coinbase/recording/spotRecording.repository';
import { getKalshiReferenceRestTransport } from '../../kalshi/ingestion/kalshiReference.utils';
import { marketRecordingRepository, projectMarketRecord } from './marketRecording.service';
import { createMarketInventory, isMarketTime } from './marketInventory.service';
import { readSnapshotArchive } from './snapshotArchive.service';

const statIfPresent = async (location) => {
  try {
    return await lstat(location);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};
const kinds = {
  'coinbase-btc-usd': ['trade', 'quote', 'depth'],
  'cf-brti': ['reference'],
  'bybit-btcusdt': ['trade', 'liquidation', 'openInterest', 'quote'],
};
const kindOfSpot = {
  match: 'trade',
  last_match: 'trade-baseline',
  ticker: 'quote',
  heartbeat: 'heartbeat',
  snapshot: 'depth',
  l2update: 'depth',
};
const referenceGaps = new Set([
  'connecting',
  'warming',
  'reconnecting',
  'stopped',
  'unauthorized',
  'not-configured',
  'unavailable',
  'stale',
]);

const getCaptureGap = ({ sourceKind, input, normalized }) => {
  if (sourceKind === 'kalshi') {
    if (input.kind === 'reference-status' && referenceGaps.has(normalized.status))
      return { sourceId: 'cf-brti', reason: normalized.status };
    if (input.kind === 'capture-stopped') return { sourceId: 'cf-brti', reason: 'capture_stopped' };
    if (
      input.kind === 'read-error' &&
      normalized.disposition === 'read-unavailable' &&
      getKalshiReferenceRestTransport(input.resourcePath)
    )
      return {
        sourceId: 'cf-brti',
        reason: [401, 403].includes(normalized.status) ? 'unauthorized' : 'reference_read_failed',
      };
  }
  if (
    sourceKind === 'coinbase' &&
    input.kind === 'connection' &&
    normalized.disposition === 'accepted' &&
    ['connecting', 'stopped', 'unavailable'].includes(input.state)
  )
    return { sourceId: 'coinbase-btc-usd', reason: input.state };
  return null;
};

/** Opens local evidence only. DB market projection requires an explicit bounded time window. */
export const loadMarketFoundationSources = async ({
  dataDirectory = 'data',
  databasePath = path.join(dataDirectory, 'bitcoin-research.db'),
  database,
  configuredDatabaseUrl = process.env.TURSO_DATABASE_URL,
  spotFiles = [],
  kalshiDirectories = [],
  historicalFiles = [],
  rawFiles = [],
  synthetic = false,
  asOf = Date.now(),
  maxSequence,
  marketStartAt,
  marketEndAt,
} = {}) => {
  if (
    !isMarketTime(asOf) ||
    (maxSequence != null && (!Number.isSafeInteger(maxSequence) || maxSequence < 0)) ||
    ((marketStartAt != null || marketEndAt != null) &&
      (!isMarketTime(marketStartAt) || !isMarketTime(marketEndAt) || marketStartAt > marketEndAt))
  )
    throw new TypeError('Choose valid UTC cutoffs, a sequence and a bounded market window.');
  const inventory = createMarketInventory(),
    sources = [],
    issues = [],
    events = [];
  const addIssue = (sourceId, code, details = {}) => issues.push({ sourceId, code, ...details });
  const missing = (origin, sourceId, reason) => {
    for (const kind of kinds[sourceId] ?? ['archive'])
      inventory.record({
        origin,
        sourceId,
        kind,
        status: 'missing',
        reason,
        count: 0,
        interval: kind === 'candle' ? '1m' : kind === 'reference' ? '1s' : 'event',
      });
  };
  const spotDir = path.resolve(dataDirectory, 'coinbase-spot'),
    kalshiDir = path.resolve(dataDirectory, 'kalshi-market'),
    rawDir = path.resolve(dataDirectory, 'market-raw');
  const getFiles = async (directory, inspect, sourceIds) => {
    try {
      const status = await inspect(directory, { now: () => asOf });
      if (status.captures.length) return status.captures.map((capture) => capture.location);
      for (const sourceId of sourceIds)
        missing(
          'default-recording',
          sourceId,
          status.configured ? 'archive_empty' : 'archive_absent',
        );
    } catch {
      for (const sourceId of sourceIds) {
        missing('default-recording', sourceId, 'invalid_archive');
        addIssue(sourceId, 'invalid_archive');
      }
    }
    return [];
  };
  const defaultSpots = await getFiles(spotDir, getSpotRecordingStatus, ['coinbase-btc-usd']);
  const defaultRaw = await getFiles(rawDir, marketRecordingRepository.getStatus, ['bybit-btcusdt']);
  if (!defaultRaw.length)
    inventory.record({
      origin: 'default-minute-recording',
      sourceId: 'coinbase-btc-usd',
      kind: 'candle',
      interval: '1m',
      status: 'missing',
      reason: 'minute_archive_absent',
      count: 0,
    });
  const hasKalshi = Boolean(await statIfPresent(kalshiDir));
  if (!hasKalshi) missing('default-recording', 'cf-brti', 'archive_absent');
  const uniquePaths = (locations) =>
    [...new Set(locations.map((location) => path.resolve(location)))].sort();
  const verified = await loadEventDatasetSources({
    spotFiles: uniquePaths([...defaultSpots, ...spotFiles]),
    kalshiDirectories: uniquePaths([...(hasKalshi ? [kalshiDir] : []), ...kalshiDirectories]),
    historicalFiles: uniquePaths(historicalFiles),
    synthetic,
    includeArchiveMetadata: true,
  });
  issues.push(...verified.issues);
  for (const { requestedLocation, ...source } of verified.sources)
    sources.push({
      ...source,
      scope:
        requestedLocation === kalshiDir || defaultSpots.includes(requestedLocation)
          ? 'local-default'
          : 'explicit-archive',
    });
  const records = verified.records
    .filter((record) => record.receivedAt <= asOf)
    .map((record) =>
      record.sourceKind === 'historical'
        ? { ...record, provenance: 'retrospective-history' }
        : record,
    );
  for (const record of records) {
    const { sourceId: origin, sourceKind, normalized, receivedAt, provenance, input } = record;
    const observation = normalized.observation;
    const inventoryRow = {
      origin,
      receivedAt,
      receiptKind: provenance === 'retrospective-history' ? 'retrospective' : 'per-message',
      status: provenance === 'retrospective-history' ? 'excluded' : 'observed',
      reason: provenance === 'retrospective-history' ? 'original_availability_unknown' : null,
    };
    const captureGap = getCaptureGap(record);
    if (captureGap)
      inventory.record({
        ...inventoryRow,
        ...captureGap,
        kind: input.kind,
        receiptKind: 'local-only',
        status: 'gap',
      });
    if (sourceKind === 'coinbase' && observation) {
      inventory.record({
        ...inventoryRow,
        sourceId: 'coinbase-btc-usd',
        kind: kindOfSpot[observation.kind] ?? observation.kind,
        eventAt: observation.time,
        ...(observation.time == null
          ? { reason: 'exchange_time_unavailable', receiptKind: 'local-only' }
          : {}),
      });
    }
    for (const row of normalized.observations ?? []) {
      inventory.record({
        ...inventoryRow,
        sourceId: 'cf-brti',
        kind: 'reference',
        interval: '1s',
        eventAt: row.sourceCalculatedAt,
        receiptKind:
          provenance === 'retrospective-history'
            ? 'retrospective'
            : row.transport === 'kalshi-websocket'
              ? 'per-message'
              : 'batch',
        ...(row.repeatOfPreviousValue ? { status: 'excluded', reason: 'repeated_reference' } : {}),
      });
    }
    if (
      normalized.gaps?.length ||
      ['duplicate', 'out_of_order', 'invalid', 'partial'].includes(normalized.disposition)
    ) {
      inventory.record({
        ...inventoryRow,
        sourceId:
          sourceKind === 'coinbase'
            ? 'coinbase-btc-usd'
            : input.kind.startsWith('benchmark')
              ? 'cf-brti'
              : 'kalshi',
        kind: input.kind,
        status: 'excluded',
        reason: normalized.gaps?.[0]?.kind ?? normalized.disposition,
      });
    }
  }
  for (const source of verified.sources.filter((source) => source.status === 'excluded'))
    missing(
      source.sourceId,
      source.sourceKind === 'coinbase' ? 'coinbase-btc-usd' : 'cf-brti',
      source.issues[0]?.code ?? 'invalid_archive',
    );
  const rawById = new Map();
  for (const filename of uniquePaths([...defaultRaw, ...rawFiles])) {
    const recordingId = 'market-raw:' + path.basename(filename, '.jsonl');
    let previous = null,
      first = null,
      sourceKind = null,
      lastKind = null,
      count = 0;
    const digest = createHash('sha256'),
      projected = [];
    try {
      let retentionHours = null;
      const recording = marketRecordingRepository.readRecording(filename, {
        onManifest: (manifest) => {
          if (Number.isFinite(manifest.retentionHours) && manifest.retentionHours >= 0)
            retentionHours = manifest.retentionHours;
        },
      });
      for await (const record of recording) {
        if (
          (previous !== null && record.receivedAt < previous) ||
          (count && record.sourceId !== sourceKind) ||
          lastKind === 'stopped' ||
          (count === 0) !== (record.kind === 'started')
        )
          throw new Error('invalid_record_order');
        previous = record.receivedAt;
        first ??= previous;
        lastKind = record.kind;
        sourceKind = record.sourceId;
        count++;
        digest.update(JSON.stringify(record) + '\n');
        const rows = projectMarketRecord(record, recordingId, synthetic);
        if (record.receivedAt <= asOf) projected.push(...rows);
      }
      if (lastKind !== 'stopped') throw new Error('missing_terminal_record');
      const contentDigest = digest.digest('hex');
      const old = rawById.get(recordingId);
      if (old) {
        if (old.source.contentDigest !== contentDigest) {
          old.source.status = 'excluded';
          old.rows = [];
          addIssue(recordingId, 'conflicting_source_identity');
        }
        continue;
      }
      rawById.set(recordingId, {
        rows: projected,
        source: {
          sourceId: recordingId,
          sourceKind,
          scope: defaultRaw.includes(filename) ? 'local-default' : 'explicit-archive',
          provenance: synthetic ? 'synthetic-fixture' : 'original-recording',
          status: 'verified',
          recordCount: count,
          firstReceivedAt: first,
          lastReceivedAt: previous,
          contentDigest,
          schemaVersion: 'bitcoin-market-raw-v1',
          retentionHours,
        },
      });
      if (retentionHours === null) addIssue(recordingId, 'retention_policy_unknown');
    } catch {
      const old = rawById.get(recordingId);
      if (old) {
        old.source.status = 'excluded';
        old.rows = [];
      } else
        rawById.set(recordingId, {
          rows: [],
          source: { sourceId: recordingId, status: 'excluded', recordCount: 0 },
        });
      addIssue(recordingId, 'invalid_or_incomplete_raw_archive');
      missing(recordingId, sourceKind ?? 'market-raw', 'invalid_or_incomplete_raw_archive');
    }
  }
  for (const { rows, source } of rawById.values()) {
    sources.push(source);
    for (const event of rows) {
      inventory.record({
        origin: event.recordingId,
        sourceId: event.sourceId,
        kind: event.kind,
        interval: event.kind === 'candle' ? '1m' : 'event',
        eventAt: event.eventAt,
        receivedAt: event.receivedAt,
        receiptKind: event.receiptKind ?? 'per-message',
        status: event.kind === 'gap' ? 'gap' : 'observed',
        reason: event.reason ?? null,
      });
      events.push(event);
    }
  }
  if (defaultRaw.length) {
    const defaultSources = [...rawById.values()]
      .filter(({ source }) => source.scope === 'local-default' && source.status === 'verified')
      .map(({ source }) => source.sourceKind);
    if (!defaultSources.includes('bybit-btcusdt'))
      missing('default-recording', 'bybit-btcusdt', 'no_verified_futures_capture');
    if (!defaultSources.includes('coinbase-btc-usd'))
      inventory.record({
        origin: 'default-minute-recording',
        sourceId: 'coinbase-btc-usd',
        kind: 'candle',
        interval: '1m',
        status: 'missing',
        reason: 'no_verified_minute_capture',
        count: 0,
      });
  }
  const locations = new Map();
  if (databasePath) locations.set(path.resolve(databasePath), 'sqlite-selected');
  const defaultDb = path.resolve(dataDirectory, 'bitcoin-research.db');
  if (!locations.has(defaultDb)) locations.set(defaultDb, 'sqlite-default');
  if (configuredDatabaseUrl?.startsWith('file:')) {
    const configured = path.resolve(
      fileURLToPath(new URL(configuredDatabaseUrl, pathToFileURL(path.resolve('.') + path.sep))),
    );
    if (!locations.has(configured)) locations.set(configured, 'sqlite-configured');
  } else if (configuredDatabaseUrl) {
    sources.push({
      sourceId: 'sqlite-configured',
      sourceKind: 'remote-database',
      status: 'uninspected',
      reason: 'remote_not_read',
    });
    missing('sqlite-configured', 'sqlite', 'remote_not_read');
  }
  const archiveInventory = [];
  for (const [filename, origin] of locations) {
    const stat = await statIfPresent(filename);
    if (!stat) {
      missing(origin, 'sqlite', 'archive_absent');
      continue;
    }
    const hasSidecar = (
      await Promise.all(
        ['-wal', '-shm', '-journal'].map((suffix) => statIfPresent(filename + suffix)),
      )
    ).some(Boolean);
    if (hasSidecar || !stat.isFile() || stat.isSymbolicLink()) {
      missing(origin, 'sqlite', 'requires_offline_regular_file');
      addIssue(origin, 'requires_offline_regular_file');
      continue;
    }
    const selected = origin === 'sqlite-selected';
    const dbInventory = createMarketInventory();
    try {
      const archive = readSnapshotArchive({
        database: selected ? database : null,
        databasePath: filename,
        origin,
        inventory: dbInventory,
        asOf,
        maxSequence: selected ? maxSequence : null,
        marketStartAt: selected ? marketStartAt : null,
        marketEndAt,
        synthetic,
      });
      sources.push(archive.source);
      if (archive.source.status === 'missing') missing(origin, 'sqlite', archive.source.reason);
      archiveInventory.push(...dbInventory.getRows());
      for (const event of archive.events) events.push(event);
    } catch {
      addIssue(origin, 'snapshot_archive_unreadable');
      missing(origin, 'sqlite', 'snapshot_archive_unreadable');
      sources.push({
        sourceId: origin,
        sourceKind: 'sqlite-input-snapshots',
        status: 'excluded',
        reason: 'snapshot_archive_unreadable',
      });
    }
  }
  return {
    events,
    records,
    inventory: [...inventory.getRows(), ...archiveInventory],
    sources: sources.sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    issues: issues.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
};
