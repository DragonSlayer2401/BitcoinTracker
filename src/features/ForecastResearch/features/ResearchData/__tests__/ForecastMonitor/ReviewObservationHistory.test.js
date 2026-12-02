/** @jest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

jest.mock('server-only', () => ({}));

it('returns saved observations unchanged and has no endpoint to add a new one', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'chart-archive-test-'));
  const filename = path.join(directory, 'monitor.sqlite');
  const db = new DatabaseSync(filename);
  const record = { asOf: 1750000000000, snapshot: { archived: true }, changes: [] };
  try {
    db.exec(
      'CREATE TABLE forecast_presentations (id INTEGER PRIMARY KEY, stream TEXT, ticker TEXT, as_of INTEGER, payload TEXT, error_count, issued, scheduled, settlement_issued, incumbent_available)',
    );
    db.prepare('INSERT INTO forecast_presentations VALUES(1, ?, ?, ?, ?, 0, 0, 10, 0, 1)').run(
      'original',
      'KXBTC15M-ARCHIVE',
      record.asOf,
      JSON.stringify(record),
    );
  } finally {
    db.close();
  }
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        '--import',
        'tsx',
        '--conditions=react-server',
        path.join(__dirname, 'helpers', 'readArchive.mjs'),
      ],
      {
        env: {
          ...process.env,
          TSX_TSCONFIG_PATH: path.resolve('jsconfig.json'),
          RESEARCH_API_USERNAME: '',
          RESEARCH_API_PASSWORD: '',
          FORECAST_V2_MONITOR_DIRECTORY: directory,
        },
      },
    );
    expect(JSON.parse(stdout)).toEqual({
      status: 200,
      records: [record],
      invalidFilter: 400,
      allowsPost: false,
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
