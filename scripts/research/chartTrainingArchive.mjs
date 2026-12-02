// @ts-check
import { createHash } from 'node:crypto';
import { mkdir, open, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';

/** Create an exclusive local export. Only a complete export has a report. Rollback
 * touches the specific files this writer successfully created inside its new directory.
 */
export const createChartTrainingArchive = async (directory) => {
  await mkdir(directory);
  const files = new Map();
  const append = async (name, row) => {
    if (!files.has(name)) {
      const handle = await open(path.join(directory, name), 'wx');
      files.set(name, { handle, hash: createHash('sha256'), rows: 0 });
    }
    const file = files.get(name);
    const line = JSON.stringify(row) + '\n';
    await file.handle.writeFile(line);
    file.hash.update(line);
    file.rows++;
  };
  const close = async () => {
    for (const file of files.values()) await file.handle.close();
  };
  const finish = async (report) => {
    report.files = Object.fromEntries(
      Array.from(files, ([name, { hash, rows }]) => [name, { rows, sha256: hash.digest('hex') }]),
    );
    await append('report.json', report);
    await close();
  };
  const abort = async () => {
    await close();
    for (const name of files.keys()) await unlink(path.join(directory, name));
    await rmdir(directory);
  };
  return { append, finish, abort };
};
