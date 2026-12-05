/** @jest-environment node */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
const windowsTest = process.platform === 'win32' && DatabaseSync ? it : it.skip;
const cli = path.resolve('scripts/record-rounds.mjs');
const preload = pathToFileURL(path.join(__dirname, 'helpers/offlineRoundFeeds.mjs')).href;
const minute = 60_000;

windowsTest(
  'keeps a standby CLI available, records the next call after takeover, and drains on stop or EOF',
  async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'round-recorder-cli-'));
    const filename = path.join(directory, 'research.db');
    const url = pathToFileURL(filename).href;
    const rateUrl = pathToFileURL(path.join(directory, 'rates.db')).href;
    const children = [];
    const launch = (nextOpen) => {
      const child = spawn(
        process.execPath,
        ['--conditions=react-server', '--import', preload, cli],
        {
          cwd: directory,
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'pipe'],
          env: {
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            TEMP: directory,
            TMP: directory,
            TURSO_DATABASE_URL: url,
            KALSHI_RATE_LIMIT_DATABASE_URL: rateUrl,
            BITCOIN_TRACKER_MANAGED_RECORDER: '1',
            TEST_ROUND_CLOCK: String(nextOpen - minute),
          },
        },
      );
      let stderr = '';
      child.stderr.setEncoding('utf8').on('data', (chunk) => {
        stderr += chunk;
      });
      const exited = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => resolve(code));
      });
      children.push({ child, exited });
      return { child, exited, error: () => stderr };
    };
    const row = (startsAt) => {
      if (!existsSync(filename)) return null;
      const db = new DatabaseSync(filename, { readOnly: true, timeout: 1000 });
      try {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='round_opening_decisions'").get())
          return null;
        return (
          db
            .prepare('SELECT issued_at,decision FROM round_opening_decisions WHERE round_key=?')
            .get(`kalshi/KXBTC15M/BTC-USD/${startsAt}/${startsAt + 15 * minute}`) ?? null
        );
      } finally {
        db.close();
      }
    };
    const awaitCall = async (worker, startsAt) => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && worker.child.exitCode === null) {
        const saved = row(startsAt);
        if (saved) return saved;
        await delay(30);
      }
      throw new Error('Recorder did not save an opening. ' + worker.error());
    };
    try {
      const firstOpen = Date.UTC(2026, 11, 2, 12, 15);
      const secondOpen = firstOpen + 15 * minute;
      const owner = launch(firstOpen);
      const original = await awaitCall(owner, firstOpen);
      expect(JSON.parse(original.decision)).toMatchObject({
        side: 'UP',
        issuedAt: firstOpen - minute,
      });
      const standby = launch(secondOpen);
      await delay(1_500);
      expect(standby.child.exitCode).toBeNull();
      expect(row(secondOpen)).toBeNull();
      owner.child.stdin.write('stop\n');
      expect(await owner.exited).toBe(0);
      const next = await awaitCall(standby, secondOpen);
      expect(JSON.parse(next.decision)).toMatchObject({
        side: 'UP',
        issuedAt: secondOpen - minute,
      });
      standby.child.stdin.end();
      expect(await standby.exited).toBe(0);
      expect(row(firstOpen)).toEqual(original);
    } finally {
      for (const { child } of children) if (child.exitCode === null) child.kill();
      await Promise.allSettled(children.map(({ exited }) => exited));
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  },
  30_000,
);
