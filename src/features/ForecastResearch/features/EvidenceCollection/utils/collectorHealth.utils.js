import { chartCollectorEventVersion } from './researchRecorder.utils';
export const COLLECTOR_HEARTBEAT_VERSION = 'collector-heartbeat-v1';
export const CURRENT_COLLECTOR_CODE_VERSION = 'coinbase-chart-collector-v1';
export const CURRENT_COLLECTOR_RESEARCH_VERSION = 'chart-price-forecast-v2';
export const COLLECTOR_HEALTH_POLICY = Object.freeze({
  heartbeatIntervalMs: 30_000,
  staleAfterMs: 90_000,
  reportingWindowMs: 86_400_000,
  maximumFeedAgeMs: 5000,
  maximumCandleAgeMs: 90_000,
  maximumMarketAgeMs: 60_000,
  maximumEvidenceSilenceMs: 900_000,
});
export const COLLECTOR_FAILURE_MESSAGES = Object.freeze({
  'state-invalid': 'Saved collector state needs repair; original records were retained.',
  'ownership-lost': 'State-file ownership changed; this collector must stop.',
  'storage-locked': 'The research database is locked; original pending events will retry.',
  'storage-permission':
    'The collector cannot write its state or archive; check access permissions.',
  'storage-full': 'The state or archive has no space for another write.',
  'storage-timeout': 'A storage operation has not finished; no overlapping write was started.',
  'storage-unavailable': 'State or archive recording failed; original pending events will retry.',
});

/** Only known error categories leave the process; raw error text can contain paths or credentials. */
export function getCollectorFailureCode(error) {
  if (error?.code === 'COLLECTOR_STATE_INVALID') return 'state-invalid';
  if (error?.code === 'COLLECTOR_LOCK_LOST') return 'ownership-lost';
  if (error?.code === 'COLLECTOR_OPERATION_TIMEOUT') return 'storage-timeout';
  if (/^SQLITE_(?:BUSY|LOCKED)(?:_|$)/.test(error?.code ?? '')) return 'storage-locked';
  if (['EPERM', 'EACCES', 'EROFS', 'SQLITE_READONLY'].includes(error?.code))
    return 'storage-permission';
  if (['ENOSPC', 'SQLITE_FULL'].includes(error?.code)) return 'storage-full';
  return 'storage-unavailable';
}
const timestamp = (value) => Number.isSafeInteger(value) && value > 0;
const exactFields = (value, fields) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === fields.length &&
  fields.every((field) => Object.hasOwn(value, field));
const feedNames = ['tradeAt', 'spotAt', 'futuresAt', 'marketAt'];
function isProgressHealth(value, heartbeatAt) {
  return (
    exactFields(value, ['lastSuccessfulTickAt', 'lastFailureAt', 'failureCode']) &&
    [value.lastSuccessfulTickAt, value.lastFailureAt].every(
      (time) => time === null || (timestamp(time) && time <= heartbeatAt),
    ) &&
    (value.failureCode === null || Object.hasOwn(COLLECTOR_FAILURE_MESSAGES, value.failureCode)) &&
    (value.failureCode === null || value.lastFailureAt !== null)
  );
}

/** Heartbeats expose operational timestamps, never host names, process IDs, paths or secrets. */
export function isCollectorHeartbeat(value) {
  return Boolean(
    exactFields(value, [
      'version',
      'collectorId',
      'codeVersion',
      'researchVersion',
      'startedAt',
      'heartbeatAt',
      'status',
      'feeds',
      'lastEvidenceAt',
      ...(Object.hasOwn(value ?? {}, 'progress') ? ['progress'] : []),
    ]) &&
    value.version === COLLECTOR_HEARTBEAT_VERSION &&
    typeof value.collectorId === 'string' &&
    /^[a-z0-9-]{1,100}$/.test(value.collectorId) &&
    typeof value.codeVersion === 'string' &&
    /^[a-z0-9-]{1,100}$/.test(value.codeVersion) &&
    typeof value.researchVersion === 'string' &&
    /^[a-z0-9-]{1,100}$/.test(value.researchVersion) &&
    timestamp(value.startedAt) &&
    timestamp(value.heartbeatAt) &&
    value.startedAt <= value.heartbeatAt &&
    (!Object.hasOwn(value, 'progress') || isProgressHealth(value.progress, value.heartbeatAt)) &&
    ['starting', 'running', 'stopped', 'error'].includes(value.status) &&
    exactFields(value.feeds, feedNames) &&
    [...Object.values(value.feeds), value.lastEvidenceAt].every(
      (time) => time === null || (timestamp(time) && time <= value.heartbeatAt),
    ),
  );
}

function getFeedStatus(time, now, maximumAgeMs) {
  return {
    observedAt: timestamp(time) && time <= now ? time : null,
    status:
      !timestamp(time) || time > now ? 'unknown' : now - time <= maximumAgeMs ? 'fresh' : 'stale',
  };
}

export function getCollectorHealth({ heartbeats = [], evidence = [], now = Date.now() } = {}) {
  if (!timestamp(now)) throw new Error('Collector health needs a valid observation time.');
  const unique = new Map();
  for (const original of heartbeats) {
    if (!original || typeof original !== 'object') continue;
    // An earlier heartbeat format attached recording details. Archived data is read only.
    const heartbeat = { ...original };
    delete heartbeat.recording;
    if (!isCollectorHeartbeat(heartbeat) || heartbeat.heartbeatAt > now) continue;
    if ((unique.get(heartbeat.collectorId)?.heartbeatAt ?? 0) <= heartbeat.heartbeatAt)
      unique.set(heartbeat.collectorId, heartbeat);
  }
  const collectors = [...unique.values()]
    .sort((left, right) => right.heartbeatAt - left.heartbeatAt)
    .map((heartbeat) => {
      const ageMs = now - heartbeat.heartbeatAt;
      const reportedActive = ['starting', 'running'].includes(heartbeat.status);
      return {
        status:
          reportedActive && ageMs > COLLECTOR_HEALTH_POLICY.staleAfterMs
            ? 'stale'
            : heartbeat.status,
        heartbeatAt: heartbeat.heartbeatAt,
        ageMs,
        startedAt: heartbeat.startedAt,
        codeVersion: heartbeat.codeVersion,
        researchVersion: heartbeat.researchVersion,
        isCurrentVersion:
          heartbeat.codeVersion === CURRENT_COLLECTOR_CODE_VERSION &&
          heartbeat.researchVersion === CURRENT_COLLECTOR_RESEARCH_VERSION,
        lastEvidenceAt: heartbeat.lastEvidenceAt,
        progress: {
          lastSuccessfulTickAt: heartbeat.progress?.lastSuccessfulTickAt ?? null,
          lastFailureAt: heartbeat.progress?.lastFailureAt ?? null,
          failureCode: heartbeat.progress?.failureCode ?? null,
          failureMessage: COLLECTOR_FAILURE_MESSAGES[heartbeat.progress?.failureCode] ?? null,
          evidenceOverdue:
            reportedActive &&
            heartbeat.heartbeatAt - (heartbeat.lastEvidenceAt ?? heartbeat.startedAt) >
              COLLECTOR_HEALTH_POLICY.maximumEvidenceSilenceMs &&
            getFeedStatus(
              heartbeat.feeds.marketAt,
              heartbeat.heartbeatAt,
              COLLECTOR_HEALTH_POLICY.maximumMarketAgeMs,
            ).status === 'fresh',
        },
        feeds: Object.fromEntries(
          feedNames.map((name) => [
            name,
            getFeedStatus(
              heartbeat.feeds[name],
              heartbeat.heartbeatAt,
              {
                marketAt: COLLECTOR_HEALTH_POLICY.maximumMarketAgeMs,
                tradeAt: 20_000,
                spotAt: COLLECTOR_HEALTH_POLICY.maximumCandleAgeMs,
              }[name] ?? COLLECTOR_HEALTH_POLICY.maximumFeedAgeMs,
            ),
          ]),
        ),
      };
    });
  const active = collectors.filter((collector) =>
    ['running', 'starting'].includes(collector.status),
  );
  const currentRows = evidence.filter(
    (row) =>
      row?.version === chartCollectorEventVersion &&
      timestamp(row.recordedAt) &&
      row.recordedAt <= now &&
      row.recordedAt >= now - COLLECTOR_HEALTH_POLICY.reportingWindowMs,
  );
  const forecasts = currentRows.filter((row) => row.event === 'forecast');
  const status = active.some((collector) => collector.status === 'running')
    ? 'running'
    : active.length
      ? 'starting'
      : (collectors[0]?.status ?? 'unknown');
  return {
    generatedAt: now,
    status,
    activeCollectors: active.length,
    lastHeartbeatAt: collectors[0]?.heartbeatAt ?? null,
    expectedCodeVersion: CURRENT_COLLECTOR_CODE_VERSION,
    expectedResearchVersion: CURRENT_COLLECTOR_RESEARCH_VERSION,
    needsRestart: active.some((collector) => !collector.isCurrentVersion),
    collectors,
    counts: {
      windowHours: 24,
      forecasts: forecasts.length,
      outcomes: currentRows.filter((row) => row.event === 'outcome').length,
      projected: forecasts.filter((row) => row.settlement?.status === 'available').length,
    },
  };
}
