/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const start = Date.parse('2026-11-06T12:00:00Z');
const receipt = start + 1000;
const close = start + 900_000;
let directory;
let database;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'recovery-capture-'));
  database = path.join(directory, 'rounds.db');
  const db = new DatabaseSync(database);
  try {
    db.exec(
      'CREATE TABLE round_openings (round_key TEXT, issued_at INTEGER, observed_at INTEGER, content_hash TEXT, technical TEXT)',
    );
  } finally {
    db.close();
  }
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const invoke = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const replay = (...args) =>
  invoke(
    'node_modules/tsx/dist/cli.mjs',
    '--tsconfig',
    'jsconfig.json',
    '--conditions=react-server',
    'scripts/research/replay-recovery-warnings.mjs',
    '--database',
    database,
    '--start',
    new Date(start).toISOString(),
    '--end',
    new Date(close).toISOString(),
    '--as-of',
    new Date(close).toISOString(),
    ...args,
  );

test.each([false, true])(
  'captures published responses for offline replay with --published=%s',
  async (legacyFlag) => {
    const filename = path.join(directory, 'published.ndjson');
    const preload = `let now = ${receipt}; Date.now = () => now;
    globalThis.fetch = async (url) => {
      if (url !== 'http://127.0.0.1:3000/api/research/round-monitoring?startsAt=${start}') throw Error('Wrong endpoint');
      now++;
      return Response.json({assessment: null});
    };`;
    const capture = invoke(
      '--import',
      'data:text/javascript,' + encodeURIComponent(preload),
      'scripts/research/capture-recovery-observations.mjs',
      '--until',
      new Date(receipt + 1).toISOString(),
      '--output',
      filename,
      ...(legacyFlag ? ['--published'] : []),
    );
    expect(capture.status).toBe(0);
    expect(JSON.parse(await readFile(filename, 'utf8'))).toEqual({
      kind: 'published-assessment',
      requestedAt: receipt,
      at: receipt + 1,
      payload: { assessment: null },
    });
    const report = replay('--published', filename);
    expect(report.stderr).not.toContain('Error:');
    expect(report.status).toBe(0);
    expect(JSON.parse(report.stdout)).toMatchObject({
      files: [{ reads: 1 }],
      localReader: { reads: 1, publishedChecks: 0 },
    });
  },
);

test('reports failed and outside-window reads and rejects incompatible raw ticker input', async () => {
  const filename = path.join(directory, 'mixed.ndjson');
  await writeFile(
    filename,
    [start - 1, receipt, close + 1]
      .map((at) =>
        JSON.stringify({
          kind: 'published-assessment-error',
          at,
          requestedAt: at,
          reason: 'Synthetic timeout',
        }),
      )
      .join('\n'),
  );
  const report = replay('--published', filename);
  expect(report.status).toBe(0);
  expect(JSON.parse(report.stdout).files[0]).toMatchObject({
    reads: 0,
    failedRequests: 1,
    beforeStart: 1,
    afterCutoff: 1,
  });
  await writeFile(filename, JSON.stringify({ kind: 'coinbase-ticker', at: receipt }));
  const invalid = replay('--published', filename);
  expect(invalid.status).toBe(1);
  expect(invalid.stderr).toMatch(/raw (Coinbase )?tickers?/i);
});
