import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';

const compress = promisify(gzip);
const decompress = promisify(gunzip);

function stateError(message, code, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

async function readJson(filename, compressed = false) {
  try {
    const content = compressed
      ? (await decompress(await readFile(filename))).toString('utf8')
      : await readFile(filename, 'utf8');
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Invalid collector state.');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw stateError(
      'Collector state is unreadable. Existing data was retained; repair or restore the state file before retrying.',
      'COLLECTOR_STATE_INVALID',
      error,
    );
  }
}

export { readJson as readCollectorState };

export async function writeCollectorState(filename, value, compressed = false) {
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.${randomUUID()}.tmp`;
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    const json = JSON.stringify(value);
    await file.writeFile(compressed ? await compress(json, { level: 1 }) : json);
    await file.sync();
    await file.close();
    file = null;
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temporary, filename);
        break;
      } catch (error) {
        // Windows sync/antivirus scanners can briefly lock a closed file. Keep atomic replace;
        // never unlink the destination or fall back to a partially written state file.
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5) throw error;
        await delay(50 * 2 ** attempt);
      }
    }
  } finally {
    await file?.close();
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

/** A separate lock keeps two local processes from choosing competing targets for one recorder. */
export async function acquireCollectorLock(statePath) {
  const lockPath = `${statePath}.lock`;
  await mkdir(path.dirname(lockPath), { recursive: true });
  const identity = { pid: process.pid, host: hostname(), token: randomUUID() };
  let handle;
  try {
    handle = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(
      "Another collector lock exists. Stop the owning process first; after an unclean shutdown, remove only the selected state file's .lock file before restarting.",
    );
  }
  await handle.writeFile(JSON.stringify(identity));
  await handle.sync();
  await handle.close();
  const release = async () => {
    if ((await readJson(lockPath))?.token === identity.token) await unlink(lockPath);
  };
  release.assertOwned = async () => {
    if ((await readJson(lockPath))?.token !== identity.token)
      throw stateError(
        'Collector state ownership changed. This collector stopped without replacing another owner’s state.',
        'COLLECTOR_LOCK_LOST',
      );
  };
  return release;
}

/** State and exact pending rows commit together before the durable repository sees an event. */
export async function createCollectorStateStore({
  statePath,
  persistRows,
  createRecorder,
  assertOwnership = async () => {},
}) {
  let saved = await readJson(statePath);
  if (
    saved &&
    (!saved.state || !Array.isArray(saved.pendingRows) || saved.pendingRows.length > 100)
  ) {
    throw stateError(
      'Saved collector state is invalid. Recording is paused without resetting its target.',
      'COLLECTOR_STATE_INVALID',
    );
  }
  saved ??= { recorderId: randomUUID(), state: null, pendingRows: [] };
  // Validate the persisted recorder before attempting its outbox.
  const restore = () => {
    try {
      return createRecorder({
        recorderId: saved.recorderId,
        state: saved.state,
        pendingRows: saved.pendingRows,
      });
    } catch (error) {
      throw stateError(error.message, 'COLLECTOR_STATE_INVALID', error);
    }
  };
  restore();
  let running = false;

  async function advance(input) {
    if (running) throw new Error('Collector ticks cannot overlap.');
    running = true;
    try {
      await assertOwnership();
      if (saved.pendingRows.length) {
        await persistRows(saved.pendingRows);
        const flushed = { ...saved, pendingRows: [] };
        await assertOwnership();
        await writeCollectorState(statePath, flushed);
        saved = flushed;
      }
      const result = restore().advance(input);
      const pending = {
        recorderId: saved.recorderId,
        state: result.state,
        pendingRows: result.rows,
      };
      if (JSON.stringify(pending) !== JSON.stringify(saved)) {
        await assertOwnership();
        await writeCollectorState(statePath, pending);
        saved = pending;
      }
      if (saved.pendingRows.length) {
        await persistRows(saved.pendingRows);
        const flushed = { ...saved, pendingRows: [] };
        await assertOwnership();
        await writeCollectorState(statePath, flushed);
        saved = flushed;
      }
      return {
        status: result.status,
        rowsWritten: result.rows.length,
        recorderId: saved.recorderId,
      };
    } finally {
      running = false;
    }
  }
  return { advance, getState: () => saved.state };
}
