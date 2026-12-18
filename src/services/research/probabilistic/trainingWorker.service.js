import 'server-only';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Never persist a child command line, error message, credential or stack.
export const trainingFailureStatus = (error) => {
  if (error?.killed) return 'failed_timeout';
  if (error?.code === 'ENOENT') return 'failed_launch';
  const diagnostic = String(error?.stderr ?? '');
  if (/\bSQLITE_(BUSY|LOCKED)\b/.test(diagnostic)) return 'failed_busy';
  if (/\b(SQLITE_\w+|HRANA_\w+|LIBSQL_\w+)\b/.test(diagnostic)) return 'failed_storage';
  if (/\b(ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b/.test(diagnostic)) return 'failed_launch';
  return 'failed';
};

// Keep fitting off the server event loop. The recorder's owner runs this
// process with the same configuration and never passes credentials via argv.
export const runTrainingWorker = async () => {
  // The recorder reload test emulates development. Its child would otherwise
  // load the project's database settings independently of the test repository.
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
  // Stagger reads and publication away from the other ten-second writers.
  await delay(1500);
  const executeTraining = async (script) =>
    promisify(execFile)(
      process.execPath,
      [
        '--conditions=react-server',
        '--import',
        'tsx',
        path.resolve(process.cwd(), 'scripts/research', script),
        'train',
      ],
      {
        windowsHide: true,
        timeout: 10 * 60_000,
        env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve(process.cwd(), 'jsconfig.json') },
      },
    );
  try {
    await executeTraining('probabilistic.mjs');
  } finally {
    // A contextual failure cannot change V3's training status or deployment.
    await executeTraining('contextual.mjs').catch((error) =>
      console.error('Context research worker', trainingFailureStatus(error)),
    );
  }
};
