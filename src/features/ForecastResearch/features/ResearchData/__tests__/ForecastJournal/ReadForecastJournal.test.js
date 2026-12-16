/** @jest-environment node */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

it.each([
  [
    'reviews',
    'reviews wins, losses and missed rounds through a recorder restart without duplicating evidence',
  ],
  ['priceQueue', 'checks the final candle on close and shares retries with the live round'],
  ['guardPrices', 'collects both sides through close or two hits even if a comparison is missing'],
  [
    'prices',
    'tracks exact traded-price thresholds, live and historical, independently from settlement',
  ],
  ['writer', 'waits for the same local client to commit its opening before reading'],
  ['history', 'backfills original calls once and preserves all-time scoring on older pages'],
  [
    'settlement',
    'scores only matching verified final receipts through independent connections and reload',
  ],
])(
  '%s — %s',
  async (scenario) => {
    const dir = await mkdtemp(join(tmpdir(), 'forecast-journal-'));
    try {
      await promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          '--conditions=react-server',
          join(__dirname, 'helpers', 'readJournal.mjs'),
          scenario,
        ],
        {
          env: {
            ...process.env,
            TSX_TSCONFIG_PATH: resolve('jsconfig.json'),
            TURSO_DATABASE_URL: pathToFileURL(join(dir, 'isolated.db')).href,
            RESEARCH_API_USERNAME: '',
            RESEARCH_API_PASSWORD: '',
          },
        },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  15000,
);
