import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

import { getResearchImplementation } from './researchImplementation.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const help = `Build the offline Bitcoin V2 market inventory and paired baseline report.

pnpm research:market-foundation --start UTC --end UTC --as-of UTC [options]

--start and --end are inclusive UTC minutes for the independent BRTI decision grid
(1–1440 minutes per run). --as-of freezes the archive and label revision cutoff.
The settlement panel includes every archived contract observed by --as-of.
--data-directory PATH   Defaults to data. Contains default recording directories and SQLite archive.
--database PATH        Select a stable local SQLite copy for observed evidence.
--max-sequence N       Freeze the highest allowed evidence_events sequence.
--spot-file PATH       Original Coinbase capture file (repeatable).
--kalshi-directory PATH Original Kalshi archive (repeatable).
--history-file PATH    Retrospective supplement for inventory (repeatable).
--raw-file PATH        Additional market recording (repeatable).
--output PATH          Write artifacts into a new directory; its parent must exist.
--synthetic            Evaluate isolated fixture sources; requires --data-directory.
--json                 Print full quality and manifest as JSON. Default prints the summary.
`;

const readConfiguration = () => {
  if (process.env.TURSO_DATABASE_URL) return process.env.TURSO_DATABASE_URL;
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (existsSync(file)) {
      const configured = parseEnv(readFileSync(file, 'utf8')).TURSO_DATABASE_URL;
      if (configured) return configured;
    }
  }
  return null;
};

const parseTime = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value ?? ''))
    throw new Error('Provide --start, --end and --as-of as UTC ISO timestamps ending in Z.');
  const time = Date.parse(value);
  const isoValue = value.includes('.') ? value : value.replace('Z', '.000Z');
  if (!Number.isSafeInteger(time) || new Date(time).toISOString() !== isoValue)
    throw new Error('Invalid UTC date.');
  return time;
};

const databaseStamp = (filename) => {
  if (['-wal', '-shm', '-journal'].some((suffix) => existsSync(filename + suffix)))
    throw new Error('Use a consistent offline SQLite copy without journal sidecars.');
  if (!existsSync(filename)) return null;
  const info = statSync(filename, { bigint: true });
  return [info.dev, info.ino, info.mtimeNs, info.size].join('/');
};

const run = async () => {
  const { values } = parseArgs({
    options: {
      start: { type: 'string' },
      end: { type: 'string' },
      'as-of': { type: 'string' },
      database: { type: 'string' },
      'data-directory': { type: 'string' },
      'max-sequence': { type: 'string' },
      output: { type: 'string' },
      'spot-file': { type: 'string', multiple: true },
      'kalshi-directory': { type: 'string', multiple: true },
      'history-file': { type: 'string', multiple: true },
      'raw-file': { type: 'string', multiple: true },
      synthetic: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(help);
  const grid = {
    startAt: parseTime(values.start),
    endAt: parseTime(values.end),
    asOf: parseTime(values['as-of']),
  };
  const requested = values['max-sequence'];
  if (
    requested !== undefined &&
    (!/^\d+$/.test(requested) || !Number.isSafeInteger(Number(requested)))
  )
    throw new Error('--max-sequence must be a nonnegative integer.');
  if (values.synthetic && !values['data-directory'])
    throw new Error('Specify an isolated fixture data directory.');
  process.env.TSX_TSCONFIG_PATH = path.join(root, 'jsconfig.json');
  await import('tsx');
  const { validateMarketGrid } =
    await import('../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js');
  validateMarketGrid(grid);
  const { loadMarketFoundationSources } =
    await import('../../src/services/research/marketFoundation/marketFoundationSources.service.js');
  const { readSettlementBenchmarks } =
    await import('../../src/services/research/settlementBenchmarks/settlementBenchmarks.service.js');
  const { buildMarketBenchmarkReport } =
    await import('../../src/services/research/eventDatasets/marketBenchmarkReport.service.js');
  const configured = values.synthetic ? null : readConfiguration();
  const configuredDatabaseUrl = configured?.startsWith('file:')
    ? new URL(configured, pathToFileURL(path.resolve('.') + path.sep)).href
    : configured;
  const dataDirectory = path.resolve(values['data-directory'] ?? path.join(root, 'data'));
  const defaultArchive = path.join(dataDirectory, 'bitcoin-research.db');
  const databasePath = path.resolve(
    values.database ??
      (configuredDatabaseUrl?.startsWith('file:')
        ? fileURLToPath(configuredDatabaseUrl)
        : defaultArchive),
  );
  const implementation = await getResearchImplementation(root);
  const before = databaseStamp(databasePath);
  const database = before
    ? new DatabaseSync(pathToFileURL(databasePath).href + '?mode=ro&immutable=1', {
        readOnly: true,
      })
    : null;
  let sources, settlement;
  try {
    database?.exec('PRAGMA query_only = ON; BEGIN');
    const maximum =
      database?.prepare('SELECT MAX(sequence) AS n FROM evidence_events').get().n ?? 0;
    const maxEvidenceSequence = requested === undefined ? maximum : Number(requested);
    if (maxEvidenceSequence > maximum)
      throw new Error('--max-sequence exceeds the available archive.');
    const archive = { database, databasePath, asOf: grid.asOf, maxEvidenceSequence };
    sources = await loadMarketFoundationSources({
      ...archive,
      configuredDatabaseUrl,
      dataDirectory,
      maxSequence: maxEvidenceSequence,
      marketStartAt: Math.max(1, grid.startAt - 3_605_001),
      marketEndAt: Math.min(grid.asOf, grid.endAt + 25 * 60_000),
      spotFiles: values['spot-file'],
      kalshiDirectories: values['kalshi-directory'],
      historicalFiles: values['history-file'],
      rawFiles: values['raw-file'],
      synthetic: values.synthetic ?? false,
    });
    settlement = await readSettlementBenchmarks(archive);
    if (databaseStamp(databasePath) !== before)
      throw new Error('Archive changed during inventory. Use an offline SQLite copy.');
  } finally {
    database?.close();
  }
  const report = buildMarketBenchmarkReport({
    sources,
    settlement,
    ...grid,
    implementation,
    directory: values.output ? path.resolve(values.output) : null,
    synthetic: values.synthetic ?? false,
  });
  if (values.json) return console.log(JSON.stringify(report));
  console.log('Market foundation', report.manifest.datasetId);
  console.log('Source inventory (' + report.quality.inventory.length + ' coverage rows)');
  console.table(report.quality.sources.map(({ sourceId, status }) => ({ sourceId, status })));
  const inventoryTotals = new Map();
  for (const { sourceId, kind, receiptKind, status, reason, count } of report.quality.inventory) {
    const key = JSON.stringify([sourceId, kind, receiptKind, status, reason]);
    const total = inventoryTotals.get(key) ?? {
      sourceId,
      kind,
      receiptKind,
      status,
      reason,
      occurrences: 0,
    };
    total.occurrences += count;
    inventoryTotals.set(key, total);
  }
  console.table([...inventoryTotals.values()]);
  console.table(
    report.quality.movement.map(
      ({ horizonSeconds, scheduled, anchors, warm, endpoints, paired }) => ({
        horizonSeconds,
        scheduled,
        anchors,
        warm,
        endpoints,
        paired: paired.rows,
        zeroMaeUsd: paired.zeroChange.displacementMaeUsd,
        momentumMaeUsd: paired.momentum.displacementMaeUsd,
      }),
    ),
  );
  console.log('Archived settlement checkpoints');
  console.table(
    report.quality.settlement.byCheckpoint.map(({ minutes, baselines }) => ({
      minutes,
      scheduled: baselines.production.scheduled,
      issued: baselines.production.available,
      currentSideScored: baselines.currentSide.scored,
      zeroDriftScored: baselines.zeroDrift.scored,
      productionScored: baselines.production.scored,
      productionBrier: baselines.production.metrics.brier.value,
    })),
  );
  console.log(
    values.output
      ? 'Wrote ' + path.resolve(values.output)
      : 'Use --json for the full report or --output to save rows and hashes.',
  );
};

try {
  await run();
} catch (error) {
  console.error('Market foundation report failed.', error.message);
  process.exitCode = 1;
}
