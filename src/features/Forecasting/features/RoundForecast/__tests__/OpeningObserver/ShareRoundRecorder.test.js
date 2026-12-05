/** @jest-environment node */
import { fork } from 'node:child_process';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const launch = (database, slow = false) => {
  const child = fork(join(__dirname, 'helpers', 'holdRoundRecorder.mjs'), slow ? ['slow'] : [], {
    execArgv: ['--import', 'tsx', '--conditions=react-server'],
    env: {
      ...process.env,
      TSX_TSCONFIG_PATH: resolve('jsconfig.json'),
      TURSO_DATABASE_URL: pathToFileURL(database).href,
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    windowsHide: true,
  });
  const events = new EventEmitter();
  const messages = [];
  child.on('message', (message) => {
    messages.push(message);
    events.emit(message);
  });
  const exited = once(child, 'exit');
  const wait = async (message) => {
    if (messages.includes(message)) return;
    const signal = AbortSignal.timeout(8000);
    await Promise.race([
      once(events, message, { signal }),
      exited.then(() => {
        if (!messages.includes(message)) throw new Error('Recorder exited before ' + message + '.');
      }),
    ]);
  };
  return { child, exited, messages, wait };
};

const windows = process.platform === 'win32' ? it : it.skip;
windows(
  'keeps one recorder per database until its work drains, and takes over after a crash',
  async () => {
    const folder = await mkdtemp(join(tmpdir(), 'bitcoin-recorder-ownership-'));
    const database = join(folder, 'isolated.db');
    const children = [];
    const start = (name, slow = false) => {
      const worker = launch(name, slow);
      children.push(worker);
      return worker;
    };
    try {
      const leader = start(database, true);
      await leader.wait('leading');
      const standby = start(database.toUpperCase());
      const cancelled = start(database);
      const independent = start(join(folder, 'other.db'));
      await Promise.all([
        standby.wait('ready'),
        cancelled.wait('ready'),
        independent.wait('leading'),
      ]);
      cancelled.child.send('stop');
      await cancelled.wait('stopped');
      await cancelled.exited;
      leader.child.send('stop');
      await leader.wait('draining');
      await delay(1150);
      expect(standby.messages).not.toContain('leading');
      expect(cancelled.messages).not.toContain('leading');
      leader.child.send('finish');
      await leader.wait('stopped');
      await standby.wait('leading');
      const next = start(database);
      await next.wait('ready');
      standby.child.kill();
      await standby.exited;
      await next.wait('leading');
      expect(next.messages.filter((message) => message === 'leading')).toHaveLength(1);
    } finally {
      children.forEach(({ child }) => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      });
      await Promise.all(children.map(({ exited }) => exited));
      await rm(folder, { recursive: true, force: true });
    }
  },
  25000,
);
