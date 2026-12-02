import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { buildSettlementBenchmarks } from '@/features/ForecastResearch/features/EventDatasets/utils/settlementBenchmarks.utils';
import { replayResearchInputSnapshot } from '@/features/ForecastResearch/utils/researchExperiments.utils';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const getSnapshotProof = (event, archived) => {
  if (!archived) return { replayStatus: 'input-snapshot-missing' };
  const contentHash = digest(archived.payload);
  if (
    event.researchReplay?.snapshotId !== event.eventId ||
    archived.forecast_id !== event.forecastId ||
    archived.captured_at !== event.featureCutoffAt ||
    contentHash !== archived.content_hash ||
    contentHash !== event.researchReplay.contentHash
  )
    return { contentHash, replayStatus: 'input-snapshot-identity-or-hash-mismatch' };
  const snapshot = JSON.parse(archived.payload);
  if (
    snapshot.capturedAt !== event.featureCutoffAt ||
    snapshot.input?.now !== event.featureCutoffAt ||
    !isDeepStrictEqual(snapshot.expectedExperiment, event.researchExperiment)
  )
    return { contentHash, replayStatus: 'input-snapshot-experiment-mismatch' };
  const proof = {
    contentHash,
    benchmarkReceivedAt: snapshot.input.benchmark?.receivedAt ?? null,
    activeArtifactIds: [
      snapshot.models?.active?.id,
      snapshot.models?.challengers?.active?.id,
      snapshot.models?.patterns?.active?.id,
    ].filter(Boolean),
  };
  if (snapshot.timing?.replayable !== true || event.researchReplay.replayable !== true)
    return { ...proof, replayStatus: 'capture-marked-unreplayable' };
  try {
    replayResearchInputSnapshot(snapshot);
    return { ...proof, replayStatus: 'matched' };
  } catch {
    return { ...proof, replayStatus: 'deterministic-replay-mismatch' };
  }
};

const readFrozenDatabase = (database, { asOf, startAt, endAt, maxEvidenceSequence }) => {
  const latestSequence =
    database.prepare('SELECT MAX(sequence) AS n FROM evidence_events').get().n ?? 0;
  const cutoff = maxEvidenceSequence ?? latestSequence;
  if (!Number.isSafeInteger(cutoff) || cutoff < 0 || cutoff > latestSequence)
    throw new RangeError('The evidence sequence cutoff must exist within this archive.');
  const content = createHash('sha256');
  const hasSnapshots = database
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_input_snapshots'")
    .get();
  const readSnapshot =
    hasSnapshots &&
    database.prepare(
      'SELECT forecast_id,captured_at,content_hash,payload FROM research_input_snapshots WHERE snapshot_id = ?',
    );
  const events = [];
  const snapshots = new Map();
  const replayCounts = {};
  for (const row of database
    .prepare(
      'SELECT sequence,event_id,forecast_id,recorded_at,content_hash,payload FROM evidence_events WHERE sequence <= ? AND recorded_at <= ? ORDER BY sequence',
    )
    .iterate(cutoff, asOf)) {
    const event = JSON.parse(row.payload);
    if (
      digest(row.payload) !== row.content_hash ||
      row.event_id !== event.eventId ||
      row.forecast_id !== event.forecastId ||
      row.recorded_at !== event.recordedAt
    )
      throw new Error('Archived evidence identity or checksum mismatch.');
    content.update(JSON.stringify([row.sequence, row.event_id, row.content_hash]) + '\n');
    if (event.event === 'decision' && event.researchReplay && event.checkpointMinutes) {
      const proof = getSnapshotProof(event, readSnapshot?.get(event.eventId));
      snapshots.set(event.eventId, proof);
      replayCounts[proof.replayStatus] = (replayCounts[proof.replayStatus] ?? 0) + 1;
      content.update(
        JSON.stringify([event.eventId, proof.contentHash ?? null, proof.replayStatus]) + '\n',
      );
    }
    // The original record hash binds the entire payload. Keep only the evidence
    // required for checkpoint comparison in memory during a large local read.
    events.push({
      ...event,
      archiveHash: row.content_hash,
      features: undefined,
      tradeFlow: undefined,
      learningFeatures: undefined,
      chartPatterns: undefined,
      patternLearningFeatures: undefined,
      patternShadowPredictions: undefined,
      researchExperiment: event.researchExperiment && {
        ...event.researchExperiment,
        variants: { 'settlement-only': event.researchExperiment.variants?.['settlement-only'] },
      },
      kalshi: event.kalshi && {
        ...event.kalshi,
        benchmarkConditions: undefined,
        parameters: undefined,
      },
      derivatives: event.derivatives && { applied: event.derivatives.applied },
      pressure: event.pressure && { applied: event.pressure.applied },
    });
  }
  const report = buildSettlementBenchmarks(events, { asOf, startAt, endAt, snapshots });
  return {
    ...report,
    manifest: {
      archiveStatus: 'present',
      contentHash: content.digest('hex'),
      asOf,
      maxEvidenceSequence: cutoff,
      evidenceRecords: events.length,
      referencedSnapshots: snapshots.size,
      replayCounts,
    },
  };
};

/** Use a coherent offline archive. Optional handles belong to the caller's open read transaction. */
export const readSettlementBenchmarks = ({
  databasePath,
  database,
  asOf,
  startAt,
  endAt,
  maxEvidenceSequence,
}) => {
  if (!Number.isSafeInteger(asOf) || asOf <= 0)
    throw new TypeError('A fixed label revision cutoff is required.');
  const options = { asOf, startAt, endAt, maxEvidenceSequence };
  if (database) return readFrozenDatabase(database, options);
  if (!databasePath || !existsSync(databasePath))
    return {
      ...buildSettlementBenchmarks([], options),
      manifest: {
        archiveStatus: 'absent',
        asOf,
        maxEvidenceSequence: maxEvidenceSequence ?? null,
        contentHash: null,
        evidenceRecords: 0,
        referencedSnapshots: 0,
        replayCounts: {},
      },
    };
  const location = path.resolve(databasePath);
  if (
    !statSync(location).isFile() ||
    ['-wal', '-shm', '-journal'].some((suffix) => existsSync(location + suffix))
  )
    throw new Error(
      'Settlement benchmarks require a consistent offline SQLite file without journal sidecars.',
    );
  // SQLite can create sidecars even for a regular read-only WAL connection.
  const archive = new DatabaseSync(pathToFileURL(location).href + '?mode=ro&immutable=1', {
    readOnly: true,
  });
  try {
    archive.exec('PRAGMA query_only=ON');
    archive.exec('BEGIN');
    return readFrozenDatabase(archive, options);
  } finally {
    archive.close();
  }
};
