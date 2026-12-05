/** @jest-environment node */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

// Use the production Node driver in a separate process. Its native prepared
// statements can retain a Windows file handle until the process releases them.
it.each([
  [
    'supportTrial',
    'promotes once on a complete fresh block and rolls future calls back to the incumbent',
  ],
  ['warmup', 'keeps the latest pre-opening evidence across server instances'],
  ['upgrade', 'records new openings and recognizes finalized rounds on an older archive'],
  [
    'preRound',
    'freezes the pre-round call across writers, reference linking, restart and settlement',
  ],
])('%s — %s', async (scenario) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bitcoin-round-opening-'));
  try {
    await promisify(execFile)(
      process.execPath,
      [
        '--import',
        'tsx',
        '--conditions=react-server',
        path.join(__dirname, 'helpers', 'replayOpeningWrites.mjs'),
        scenario,
        pathToFileURL(path.join(directory, 'research.db')).href,
      ],
      { env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') } },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
