import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { projectCaptureRows } from '../../../features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { getSpotRecordingStatus } from '../../coinbase/recording/spotRecording.repository';
import { replaySpotRecording } from '../../coinbase/recording/spotRecording.service';
import { getKalshiRecordingStatus } from '../../kalshi/recording/kalshiRecording.repository';
import { visitKalshiArchive } from '../eventDatasets/eventDatasetSources.service';
import { isMarketTime } from './marketInventory.service';
import { marketRecordingRepository, projectMarketRecord } from './marketRecording.service';

const archives = [
  { name: 'coinbase-spot', inspect: getSpotRecordingStatus, venueId: 'coinbase-btc-usd' },
  { name: 'kalshi-market', inspect: getKalshiRecordingStatus, venueId: 'cf-brti' },
  { name: 'market-raw', inspect: marketRecordingRepository.getStatus, venueId: null },
];

const recordingStamp = async (filename) => {
  const stat = await lstat(filename, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error('Expected a regular recording file.');
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
};

const createCaptureInventory = async ({
  archive,
  manifest,
  sourceId,
  provenance,
  observations,
}) => {
  const stamp = await recordingStamp(manifest.location);
  const source = {
    archive,
    captureId: manifest.captureId,
    captureSequence: manifest.captureSequence ?? null,
    sourceId,
    provenance,
    status: 'verified',
    recordCount: 0,
    observationCount: 0,
    firstReceivedAt: null,
    lastReceivedAt: null,
    firstObservationAvailableAt: null,
    lastObservationAvailableAt: null,
  };
  const append = (receivedAt, rows) => {
    if (!isMarketTime(receivedAt) || receivedAt < source.lastReceivedAt)
      throw new Error('Invalid or decreasing recording receipt time.');
    source.recordCount++;
    source.firstReceivedAt ??= receivedAt;
    source.lastReceivedAt = receivedAt;
    for (const row of rows) {
      // Replay owns rejection, deduplication and revision conflicts. Discarding an invalid
      // candidate before replay could silently qualify a pressure window.
      observations.push(row);
      source.observationCount++;
      source.firstObservationAvailableAt ??= row.availableAt;
      source.lastObservationAvailableAt = row.availableAt;
    }
  };
  const appendCapture = (record, sourceKind) => {
    const { receivedAt } = record.input;
    const rows = projectCaptureRows({
      schemaVersion: 'event-source-record-v1',
      id: [sourceId, manifest.captureId, record.ordinal].join(':'),
      sourceId,
      sourceKind,
      captureSequence: manifest.captureSequence ?? 1,
      ordinal: record.ordinal,
      receivedAt,
      availableAt: receivedAt,
      input: record.input,
      normalized: record.normalized,
      provenance,
    });
    append(receivedAt, rows);
  };
  const finish = async (venueId) => {
    if (!source.recordCount || source.recordCount !== manifest.recordCount)
      throw new Error('Recording count differs from the completed manifest.');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(manifest.location)) hash.update(chunk);
    if ((await recordingStamp(manifest.location)) !== stamp)
      throw new Error('Recording changed during verification.');
    return { ...source, venueId, bytes: manifest.bytesRecorded, contentDigest: hash.digest('hex') };
  };
  return { append, appendCapture, finish };
};

const readVenueCapture = async ({ archive, manifest, provenance, synthetic, observations }) => {
  const spot = archive === 'coinbase-spot';
  const sourceId = (spot ? 'coinbase:' : 'market-raw:') + manifest.captureId;
  const inventory = await createCaptureInventory({
    archive,
    manifest,
    sourceId,
    provenance,
    observations,
  });
  if (spot) {
    await replaySpotRecording(manifest.location, {
      onRecord: (record) => inventory.appendCapture(record, 'coinbase'),
    });
    return inventory.finish('coinbase-btc-usd');
  }
  let venueId = null;
  let stopped = false;
  for await (const record of marketRecordingRepository.readRecording(manifest.location)) {
    venueId ??= record.sourceId;
    if (
      venueId !== record.sourceId ||
      stopped ||
      (record.ordinal === 1) !== (record.kind === 'started')
    )
      throw new Error('Invalid raw market recording sequence.');
    stopped = record.kind === 'stopped';
    inventory.append(record.receivedAt, projectMarketRecord(record, sourceId, synthetic));
  }
  if (!stopped) throw new Error('Raw market recording is missing its terminal stop.');
  return inventory.finish(venueId);
};

const readKalshiCaptures = async ({ directory, captures, provenance, observations }) => {
  const inventories = new Map();
  for (const manifest of captures) {
    const inventory = await createCaptureInventory({
      archive: 'kalshi-market',
      manifest,
      sourceId: 'kalshi:' + manifest.directoryId,
      provenance,
      observations,
    });
    inventories.set(manifest.captureId, {
      inventory,
      sequence: manifest.captureSequence,
      stopped: false,
    });
  }
  let previousReceivedAt = null;
  await visitKalshiArchive(directory, ({ captureId, captureSequence, record }) => {
    const capture = inventories.get(captureId);
    if (
      !capture ||
      capture.sequence !== captureSequence ||
      capture.stopped ||
      record.input.receivedAt < previousReceivedAt
    )
      throw new Error('Kalshi capture identity or receive order changed.');
    previousReceivedAt = record.input.receivedAt;
    capture.inventory.appendCapture(record, 'kalshi');
    capture.stopped = record.input.kind === 'capture-stopped';
  });
  const sources = [];
  for (const { inventory, stopped } of inventories.values()) {
    if (!stopped) throw new Error('Kalshi recording is missing its terminal stop.');
    sources.push(await inventory.finish('cf-brti'));
  }
  return sources;
};

/** Read finalized native archives. Unrelated Kalshi book frames are verified and discarded. */
export const readAbsorptionRecordings = async ({ directory, synthetic = false }) => {
  if (typeof directory !== 'string' || !directory || typeof synthetic !== 'boolean')
    throw new TypeError('Choose a recording directory and a boolean fixture flag.');
  const provenance = synthetic ? 'synthetic-fixture' : 'original-recording';
  const observations = [];
  const sources = [];
  for (const { name, inspect, venueId } of archives) {
    const location = path.join(directory, name);
    const status = await inspect(location);
    if (status.configured) {
      const indexed = new Set(status.captures.map((capture) => capture.filename));
      if ((await readdir(location)).some((file) => file.endsWith('.jsonl') && !indexed.has(file)))
        throw new Error('Unindexed recording in ' + name + '.');
    }
    if (!status.captures.length) {
      sources.push({
        archive: name,
        venueId,
        provenance,
        status: 'missing',
        reason: status.configured ? 'archive_empty' : 'archive_absent',
        recordCount: 0,
        observationCount: 0,
        firstReceivedAt: null,
        lastReceivedAt: null,
        firstObservationAvailableAt: null,
        lastObservationAvailableAt: null,
        contentDigest: null,
      });
    } else if (name === 'kalshi-market') {
      const verified = await readKalshiCaptures({
        directory: location,
        captures: status.captures,
        provenance,
        observations,
      });
      sources.push(...verified);
    } else {
      for (const manifest of status.captures) {
        sources.push(
          await readVenueCapture({ archive: name, manifest, provenance, synthetic, observations }),
        );
      }
    }
  }
  return { observations, sources };
};
