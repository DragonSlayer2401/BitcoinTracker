import 'server-only';
import { createClient } from '@libsql/client';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { getForecastObservationChanges } from '@/features/Forecasting/features/LiveEstimates/utils/forecastPresentationChanges.utils';
import { directionalHorizons } from '@/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils';
import { getResearchReadTransaction, getResearchWriteTransaction } from '../research.connection';
import { ResearchDataError } from '../researchDataError';
import { readStoredMonitorIssue, validateMonitorIssue } from './forecastMonitorValidation.service';

const schema = `
  CREATE TABLE IF NOT EXISTS forecast_presentations (
    id INTEGER PRIMARY KEY,
    stream TEXT NOT NULL,
    ticker TEXT NOT NULL,
    as_of INTEGER NOT NULL,
    payload TEXT NOT NULL,
    error_count INTEGER NOT NULL,
    issued INTEGER NOT NULL,
    scheduled INTEGER NOT NULL,
    settlement_issued INTEGER NOT NULL,
    incumbent_available INTEGER NOT NULL,
    UNIQUE (stream, ticker, as_of)
  );
  CREATE INDEX IF NOT EXISTS forecast_presentations_history ON forecast_presentations(as_of DESC, id DESC);
  CREATE INDEX IF NOT EXISTS forecast_presentations_ticker ON forecast_presentations(ticker, as_of DESC, id DESC);
`;

const getArchivePath = () => {
  const directory = process.env.FORECAST_V2_MONITOR_DIRECTORY;
  if (
    !directory &&
    (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY)
  )
    throw new ResearchDataError(
      'Configure a durable FORECAST_V2_MONITOR_DIRECTORY to save and read comparison history on this host.',
      503,
    );
  return path.resolve(directory || path.join('data', 'forecast-v2-monitor'), 'monitor.sqlite');
};

const openMonitor = (filename) => createClient({ url: pathToFileURL(filename).href });

/** Each browser session has its own as-of chain for each contract. The previous
 * lookup, immutable duplicate check, change attribution and insert share a write lock. */
export const saveForecastMonitorIssue = async (body, recordedAt = Date.now()) => {
  const issue = validateMonitorIssue(body, recordedAt);
  const { streamId, ticker, asOf, snapshot } = issue;
  const filename = getArchivePath();
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const client = openMonitor(filename);
  let transaction;
  try {
    transaction = await getResearchWriteTransaction(client);
    await transaction.executeMultiple(schema);
    const args = [streamId, ticker ?? '', asOf];
    const existing = await transaction.execute({
      sql: 'SELECT payload FROM forecast_presentations WHERE stream=? AND ticker=? AND as_of=?',
      args,
    });
    if (existing.rows.length) {
      const record = readStoredMonitorIssue(existing.rows[0].payload);
      if (record.errorCode !== issue.errorCode || !isDeepStrictEqual(record.snapshot, snapshot))
        throw new ResearchDataError(
          'Different evidence already exists at this observation cutoff.',
          409,
        );
      return { record, duplicate: true };
    }
    const latest = await transaction.execute({
      sql: 'SELECT payload FROM forecast_presentations WHERE stream=? AND ticker=? ORDER BY as_of DESC LIMIT 1',
      args: [streamId, ticker ?? ''],
    });
    const prior = latest.rows.length ? readStoredMonitorIssue(latest.rows[0].payload) : null;
    if (prior && prior.asOf >= asOf)
      throw new ResearchDataError('This stream has already recorded a later observation.', 409);
    const record = {
      ...issue,
      previousAsOf: prior?.asOf ?? null,
      recordedAt,
      endToEndMs: recordedAt >= asOf ? recordedAt - asOf : null,
      ...getForecastObservationChanges(prior, issue),
    };
    const shadow = snapshot?.settlement.shadow;
    const prospective =
      shadow?.status === 'available' && shadow.quality !== 'complete-local-window';
    await transaction.execute({
      sql: `INSERT INTO forecast_presentations
        (stream,ticker,as_of,payload,error_count,issued,scheduled,settlement_issued,incumbent_available)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      args: [
        ...args,
        JSON.stringify(record),
        Number(Boolean(issue.errorCode)),
        snapshot?.coverage.issued ?? 0,
        snapshot?.coverage.scheduled ?? directionalHorizons.length,
        Number(prospective),
        Number(snapshot?.settlement.incumbent.available === true),
      ],
    });
    await transaction.commit();
    return { record, duplicate: false };
  } finally {
    transaction?.close();
    client.close();
  }
};

const emptyTotals = () => ({
  records: 0,
  errors: 0,
  issuedHorizons: 0,
  scheduledHorizons: 0,
  settlementIssued: 0,
  incumbentAvailable: 0,
});

export const readForecastMonitorHistory = async ({ ticker, streamId, asOf, limit, before }) => {
  const filename = getArchivePath();
  try {
    await stat(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return { records: [], totals: emptyTotals(), nextCursor: null };
    throw error;
  }
  const client = openMonitor(filename);
  let transaction;
  try {
    transaction = await getResearchReadTransaction(client);
    const table = await transaction.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='forecast_presentations'",
    );
    if (!table.rows.length) return { records: [], totals: emptyTotals(), nextCursor: null };

    const filter = [];
    const args = [];
    for (const [column, value] of [
      ['ticker', ticker],
      ['stream', streamId],
      ['as_of', asOf],
    ]) {
      if (value == null) continue;
      filter.push(column + '=?');
      args.push(value);
    }
    const where = () => (filter.length ? ' WHERE ' + filter.join(' AND ') : '');
    const summary = await transaction.execute({
      sql:
        `SELECT COUNT(*) AS records, COALESCE(SUM(error_count),0) AS errors,
        COALESCE(SUM(issued),0) AS issuedHorizons, COALESCE(SUM(scheduled),0) AS scheduledHorizons,
        COALESCE(SUM(settlement_issued),0) AS settlementIssued,
        COALESCE(SUM(incumbent_available),0) AS incumbentAvailable FROM forecast_presentations` +
        where(),
      args,
    });
    if (before) {
      filter.push('(as_of,id) < (?,?)');
      args.push(before.asOf, before.id);
    }
    const page = await transaction.execute({
      sql:
        'SELECT id,as_of,payload FROM forecast_presentations' +
        where() +
        ' ORDER BY as_of DESC,id DESC LIMIT ?',
      args: [...args, limit + 1],
    });
    const selected = page.rows.slice(0, limit);
    const last = selected.at(-1);
    return {
      records: selected.map((row) => readStoredMonitorIssue(row.payload)),
      totals: summary.rows[0],
      nextCursor: page.rows.length > limit ? last.as_of + '.' + last.id : null,
    };
  } finally {
    transaction?.close();
    client.close();
  }
};
