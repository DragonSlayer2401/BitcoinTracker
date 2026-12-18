import 'server-only';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { getResearchWriteTransaction, runResearchConnectionOperation } from './research.connection';
import { initializeResearchSchema } from './research.schema';
import { createRoundOpeningStore } from './openingRound/openingRound.repository';
import { createContextWriter } from './contextual/contextual.repository';
import { readTrainingProgress } from './probabilistic/progress.repository';
import { readModelReport } from './probabilistic/learning.repository';
import { readFeatureIntelligence } from './featureIntelligence/featureIntelligence.repository';
import { createRoundMonitoringStore } from './roundMonitoring/roundMonitoring.repository';
import { createForecastJournalStore } from './forecastJournal/forecastJournal.repository';
import { isCollectorHeartbeat } from '@/features/ForecastResearch/features/EvidenceCollection/utils/collectorHealth.utils';
import { isChartCollectorEvent } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import {
  ResearchDataError,
  getCanonicalResearchJson,
  getResearchPage,
  isResearchTimestamp,
  validateResearchBatch,
  MAXIMUM_RESEARCH_INPUT_BYTES,
} from './research.validation';

export function getResearchDatabaseConfiguration(environment = process.env) {
  const isHosted = Boolean(
    environment.VERCEL || environment.AWS_LAMBDA_FUNCTION_NAME || environment.NETLIFY,
  );
  const configuredUrl = environment.TURSO_DATABASE_URL;
  if (isHosted && (!configuredUrl || configuredUrl.startsWith('file:'))) {
    throw new ResearchDataError(
      'Durable research storage requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN on hosted serverless deployments.',
      503,
    );
  }
  if (configuredUrl && !/^(?:libsql|https|file):/.test(configuredUrl)) {
    throw new ResearchDataError(
      'TURSO_DATABASE_URL must use libsql, https, or a local file URL.',
      503,
    );
  }
  const url =
    configuredUrl || pathToFileURL(path.resolve(process.cwd(), 'data/bitcoin-research.db')).href;
  const isLocal = url.startsWith('file:');
  if (!isLocal && !environment.TURSO_AUTH_TOKEN) {
    throw new ResearchDataError(
      'Set TURSO_AUTH_TOKEN for the configured remote research database.',
      503,
    );
  }
  return {
    url,
    authToken: isLocal ? undefined : environment.TURSO_AUTH_TOKEN,
    mode: isLocal ? 'local-database' : 'remote-database',
  };
}

function getPageResult(result, limit) {
  const selected = result.rows.slice(0, limit);
  return {
    rows: selected.map((row) => JSON.parse(row.payload)),
    nextCursor: result.rows.length > limit ? String(selected.at(-1).sequence) : null,
  };
}

const prepareChartEvent = (row) => {
  if (!isChartCollectorEvent(row, row?.recorderId)) {
    throw new ResearchDataError(
      'Recording requires a chart forecast or verified outcome for the original contract.',
    );
  }
  const { eventId, event, recordedAt } = row;
  const payload = getCanonicalResearchJson(row, MAXIMUM_RESEARCH_INPUT_BYTES);
  return {
    eventId,
    event,
    recordedAt,
    payload,
    hash: createHash('sha256').update(payload).digest('hex'),
  };
};

export const createResearchRepository = ({ client, mode = 'local-database', now = Date.now }) => {
  let schemaInitialization;
  let pendingWrite = Promise.resolve();

  /** @template T @param {() => Promise<T>} operation @returns {Promise<T>} */
  function runWriteOperation(operation) {
    const result = pendingWrite.then(operation);
    // A rejected batch must not prevent later uploads from using the queue.
    pendingWrite = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  async function initialize() {
    if (!schemaInitialization) {
      schemaInitialization = initializeResearchSchema(client).catch((error) => {
        schemaInitialization = null;
        throw error;
      });
    }
    await schemaInitialization;
  }

  async function getWriteAvailability() {
    if (mode !== 'local-database')
      return { writeAvailable: null, writeStatus: 'not-checked', writeReason: null };
    try {
      // A single pooled connection acquires and immediately releases the lock, without
      // changing any rows. The driver's finally cleanup rolls back on an interrupted probe.
      await runResearchConnectionOperation(client, () =>
        client.executeMultiple('BEGIN EXCLUSIVE; ROLLBACK;'),
      );
      return { writeAvailable: true, writeStatus: 'available', writeReason: null };
    } catch (error) {
      const locked = /^SQLITE_(?:BUSY|LOCKED)(?:_|$)/.test(error?.code ?? '');
      const readOnly = /^SQLITE_READONLY(?:_|$)/.test(error?.code ?? '');
      return {
        writeAvailable: false,
        writeStatus: locked ? 'locked' : readOnly ? 'read-only' : 'unavailable',
        writeReason: locked
          ? 'The database is locked. Finish or close the open transaction in your database viewer, then retry. Existing data is retained.'
          : readOnly
            ? 'The database is read-only. Restore write access before recording new evidence. Existing data is retained.'
            : 'The database is readable, but write access could not be verified. Existing data is retained.',
      };
    }
  }

  const hasTable = async (name) =>
    (
      await client.execute({
        sql: "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        args: [name],
      })
    ).rows.length > 0;

  const readChartPage = async (parameters, event = null) => {
    const { after, limit } = getResearchPage(parameters);
    if (!(await hasTable('chart_evidence_events'))) return { rows: [], nextCursor: null };
    const result = await client.execute({
      sql: `SELECT sequence, payload FROM chart_evidence_events WHERE sequence > ? ${event ? 'AND event = ?' : ''} ORDER BY sequence LIMIT ?`,
      args: event ? [after, event, limit + 1] : [after, limit + 1],
    });
    return getPageResult(result, limit);
  };

  return {
    initialize,
    ...createForecastJournalStore({ client, initialize, hasTable, now }),
    ...createRoundOpeningStore({ client, initialize, hasTable, runWriteOperation, now }),
    recordContextCheckpoint: createContextWriter({ client, initialize, runWriteOperation, now }),
    recordTrainingFailure: async ({ startedAt, recordedAt, retryAt, status = 'failed' }) => {
      await initialize();
      await runResearchConnectionOperation(client, () =>
        client.execute({
          sql: 'INSERT INTO probabilistic_reviews(started_at,recorded_at,status,retry_at) VALUES(?,?,?,?)',
          args: [startedAt, recordedAt, status, retryAt],
        }),
      );
    },
    readTrainingProgress: () => readTrainingProgress(client, now()),
    readProbabilisticReport: () => readModelReport(client, now()),
    featureIntelligence: (parameters) => readFeatureIntelligence(client, parameters),
    ...createRoundMonitoringStore({ client, initialize, hasTable, runWriteOperation, now }),
    async writeCollectorHeartbeat(heartbeat) {
      if (!isCollectorHeartbeat(heartbeat))
        throw new ResearchDataError('Invalid collector heartbeat.');
      return runWriteOperation(async () => {
        await initialize();
        const result = await runResearchConnectionOperation(client, () =>
          client.execute({
            sql: `INSERT INTO collector_heartbeats(collector_id, heartbeat_at, payload) VALUES (?, ?, ?)
            ON CONFLICT(collector_id) DO UPDATE SET heartbeat_at = excluded.heartbeat_at, payload = excluded.payload
            WHERE (collector_heartbeats.heartbeat_at < excluded.heartbeat_at OR
              (collector_heartbeats.heartbeat_at = excluded.heartbeat_at AND
               json_extract(collector_heartbeats.payload, '$.status') IN ('starting', 'running') AND
               json_extract(excluded.payload, '$.status') IN ('stopped', 'error')))
              AND json_extract(collector_heartbeats.payload, '$.startedAt') = json_extract(excluded.payload, '$.startedAt')`,
            args: [
              heartbeat.collectorId,
              heartbeat.heartbeatAt,
              getCanonicalResearchJson(heartbeat),
            ],
          }),
        );
        return { written: result.rowsAffected > 0 };
      });
    },
    async readCollectorHeartbeats() {
      if (!(await hasTable('collector_heartbeats'))) return [];
      const result = await client.execute(
        'SELECT payload FROM collector_heartbeats ORDER BY heartbeat_at DESC LIMIT 100',
      );
      return result.rows.map((row) => JSON.parse(row.payload));
    },

    async getCollectorHealthRows({ since, now }) {
      if (!Number.isSafeInteger(since) || since < 0 || !isResearchTimestamp(now) || since > now)
        throw new ResearchDataError('Invalid collector health time range.');
      if (!(await hasTable('chart_evidence_events'))) return { evidence: [] };
      const result = await client.execute({
        sql: `SELECT json_extract(payload, '$.version') AS version, event, recorded_at, json_extract(payload, '$.settlement.status') AS status FROM chart_evidence_events WHERE recorded_at BETWEEN ? AND ? ORDER BY sequence`,
        args: [since, now],
      });
      return {
        evidence: result.rows.map(({ version, event, recorded_at, status }) => ({
          version,
          event,
          recordedAt: Number(recorded_at),
          settlement: status ? { status } : null,
        })),
      };
    },

    async persistChartEvidence(rows) {
      validateResearchBatch(rows);
      const entries = rows.map(prepareChartEvent);
      if (!entries.length) return { inserted: 0, duplicates: 0 };
      return runWriteOperation(async () => {
        await initialize();
        const transaction = await getResearchWriteTransaction(client);
        let inserted = 0;
        try {
          for (const { eventId, event, recordedAt, hash, payload } of entries) {
            const result = await transaction.execute({
              sql: 'INSERT INTO chart_evidence_events(event_id,event,recorded_at,content_hash,payload) VALUES (?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING',
              args: [eventId, event, recordedAt, hash, payload],
            });
            if (result.rowsAffected === 1) {
              inserted++;
              continue;
            }
            const existing = await transaction.execute({
              sql: 'SELECT content_hash FROM chart_evidence_events WHERE event_id=?',
              args: [eventId],
            });
            if (existing.rows[0]?.content_hash !== hash)
              throw new ResearchDataError(
                'A different chart event has already been recorded at this cutoff.',
                409,
              );
          }
          await transaction.commit();
          return { inserted, duplicates: entries.length - inserted };
        } finally {
          transaction.close();
        }
      });
    },

    readChartEvidence: (parameters) => readChartPage(parameters),
    readChartForecasts: (parameters) => readChartPage(parameters, 'forecast'),

    async getResearchStatus() {
      const counts = (await hasTable('chart_evidence_events'))
        ? (
            await client.execute(
              "SELECT COUNT(*) AS events, COUNT(CASE WHEN event='forecast' THEN 1 END) AS forecasts, MAX(recorded_at) AS last_at FROM chart_evidence_events",
            )
          ).rows[0]
        : {};
      return {
        available: true,
        ...(await runWriteOperation(getWriteAvailability)),
        mode,
        evidenceCount: Number(counts.events ?? 0),
        forecastCount: Number(counts.forecasts ?? 0),
        lastRecordedAt: counts.last_at == null ? null : Number(counts.last_at),
      };
    },
  };
};

let defaultRepository;
async function getDefaultRepository() {
  if (!defaultRepository) {
    defaultRepository = (async () => {
      const configuration = getResearchDatabaseConfiguration();
      if (configuration.mode === 'local-database')
        await mkdir(path.dirname(fileURLToPath(configuration.url)), { recursive: true });
      return createResearchRepository({
        client: createClient(configuration),
        mode: configuration.mode,
      });
    })().catch((error) => {
      defaultRepository = null;
      throw error;
    });
  }
  return defaultRepository;
}

export const persistChartEvidence = async (rows) =>
  (await getDefaultRepository()).persistChartEvidence(rows);
export const readChartEvidence = async (parameters) =>
  (await getDefaultRepository()).readChartEvidence(parameters);
export const readForecastJournal = async (parameters) =>
  (await getDefaultRepository()).readForecastJournal(parameters);
export const recordTrainingFailure = async (input) =>
  (await getDefaultRepository()).recordTrainingFailure(input);
export const getTrainingProgress = async () =>
  (await getDefaultRepository()).readTrainingProgress();
export const readProbabilisticReport = async () =>
  (await getDefaultRepository()).readProbabilisticReport();

export const getFeatureIntelligence = async (parameters) =>
  (await getDefaultRepository()).featureIntelligence(parameters);
export const recordForecastJournalPrices = async (input) =>
  (await getDefaultRepository()).recordForecastJournalPrices(input);
export const nextForecastJournalPriceCheck = async () =>
  (await getDefaultRepository()).nextForecastJournalPriceCheck();
export const maintainRoundReviews = async () =>
  (await getDefaultRepository()).maintainRoundReviews();
export const readChartForecasts = async (parameters) =>
  (await getDefaultRepository()).readChartForecasts(parameters);
export const observeOpeningRound = async (input) =>
  (await getDefaultRepository()).observeOpeningRound(input);
export const recordContextCheckpoint = async (packet, checkpoint) =>
  (await getDefaultRepository()).recordContextCheckpoint(packet, checkpoint);
export const recordOpeningWait = async (input) =>
  (await getDefaultRepository()).recordOpeningWait(input);
export const readOpeningRound = async (round, asOf = Date.now()) =>
  (await getDefaultRepository()).readOpeningRound(round, asOf);
export const readRoundAssessment = async (round, asOf = Date.now()) =>
  (await getDefaultRepository()).readRoundAssessment(round, asOf);
export const readRoundAssessmentHistory = async (round, parameters, options = {}) =>
  (await getDefaultRepository()).readRoundAssessmentHistory(round, parameters, options);
export const appendRoundAssessment = async (input) =>
  (await getDefaultRepository()).appendRoundAssessment(input);
export const recordRecoveryObservation = async (input) =>
  (await getDefaultRepository()).recordRecoveryObservation(input);
export const hasRecoveryOpening = async (round, asOf) =>
  (await getDefaultRepository()).hasRecoveryOpening(round, asOf);
export const nextRoundForSettlement = async (asOf, beforeStart) =>
  (await getDefaultRepository()).nextRoundForSettlement(asOf, beforeStart);
export const saveOpeningWarmup = async (input) =>
  (await getDefaultRepository()).saveOpeningWarmup(input);
export const readOpeningWarmup = async (round) =>
  (await getDefaultRepository()).readOpeningWarmup(round);
export const writeCollectorHeartbeat = async (input) =>
  (await getDefaultRepository()).writeCollectorHeartbeat(input);
export const readCollectorHeartbeats = async () =>
  (await getDefaultRepository()).readCollectorHeartbeats();
export const getCollectorHealthRows = async (options) =>
  (await getDefaultRepository()).getCollectorHealthRows(options);
export const getResearchStatus = async () => (await getDefaultRepository()).getResearchStatus();
