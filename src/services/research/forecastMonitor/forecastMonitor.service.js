import 'server-only';
import { createClient } from '@libsql/client';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getResearchReadTransaction } from '../research.connection';
import { ResearchDataError } from '../researchDataError';

const getArchivePath = () => {
  const directory = process.env.FORECAST_V2_MONITOR_DIRECTORY;
  if (
    !directory &&
    (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY)
  )
    throw new ResearchDataError(
      'Configure a durable FORECAST_V2_MONITOR_DIRECTORY to read comparison history on this host.',
      503,
    );
  return path.resolve(directory || path.join('data', 'forecast-v2-monitor'), 'monitor.sqlite');
};

const openMonitor = (filename) => createClient({ url: pathToFileURL(filename).href });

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
      records: selected.map((row) => JSON.parse(row.payload)),
      totals: summary.rows[0],
      nextCursor: page.rows.length > limit ? last.as_of + '.' + last.id : null,
    };
  } finally {
    transaction?.close();
    client.close();
  }
};
