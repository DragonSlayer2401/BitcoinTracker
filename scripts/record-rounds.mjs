import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const runRecorder = async () => {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      'Record Bitcoin round predictions, settlements and journal prices on Windows. Press Ctrl+C to stop.',
    );
    return;
  }
  if (args.length || process.platform !== 'win32') {
    console.error(
      'The standalone round recorder runs on Windows and takes no arguments. Use --help for usage.',
    );
    process.exitCode = 1;
    return;
  }

  const shutdown = new AbortController();
  const requestStop = () => shutdown.abort();
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
  let commands;
  let stopRecorder;
  try {
    // Task Scheduler can start outside the project and without a terminal. EOF
    // also drains the worker if its supervisor exits before it can send "stop".
    if (process.env.BITCOIN_TRACKER_MANAGED_RECORDER === '1') {
      commands = createInterface({ input: process.stdin });
      commands.on('line', (line) => {
        if (line === 'stop') requestStop();
      });
      commands.once('close', requestStop);
    }
    const project = fileURLToPath(new URL('../', import.meta.url));
    process.chdir(project);
    process.env.TSX_TSCONFIG_PATH = path.join(project, 'jsconfig.json');
    for (const filename of ['.env.local', '.env']) {
      try {
        loadEnvFile(path.join(project, filename));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await import('tsx');
    const { startOpeningRoundScheduler } =
      await import('../src/services/research/openingRound/openingRoundScheduler.service.js');
    const { startOwnedRoundRecorder } =
      await import('../src/services/research/openingRound/openingRoundOwnership.service.js');
    if (shutdown.signal.aborted) return;
    stopRecorder = startOwnedRoundRecorder({ start: startOpeningRoundScheduler, keepAlive: true });
    await new Promise((resolve) =>
      shutdown.signal.addEventListener('abort', resolve, { once: true }),
    );
  } finally {
    await stopRecorder?.();
    commands?.close();
    process.removeListener('SIGINT', requestStop);
    process.removeListener('SIGTERM', requestStop);
  }
};

try {
  await runRecorder();
} catch {
  console.error(
    'The round recorder could not run. Check the local Node installation and database configuration.',
  );
  process.exitCode = 1;
}
