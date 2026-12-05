/** @jest-environment node */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

it('restores saved Coinbase candles and verifies retired source evidence in isolation', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'btc-recovery-history-'));
  try {
    // Release all native Windows SQLite handles before removing the test directory.
    await promisify(execFile)(
      process.execPath,
      [
        '--import',
        'tsx',
        '--conditions=react-server',
        '--test',
        path.join(__dirname, 'helpers', 'verifyRecoveryCache.mjs'),
      ],
      {
        env: {
          ...process.env,
          MARKET_HISTORY_TEST_DIRECTORY: directory,
          TSX_TSCONFIG_PATH: path.resolve('jsconfig.json'),
        },
      },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
