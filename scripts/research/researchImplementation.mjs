// @ts-check
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';

export const getResearchImplementation = async (root) => {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  const files = git(
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'src',
    'scripts',
    'package.json',
    'pnpm-lock.yaml',
    'jsconfig.json',
  )
    .split('\0')
    .filter(
      (file) =>
        file && !file.includes('/__tests__/') && /\.(?:js|jsx|mjs|cjs|json|yaml)$/.test(file),
    )
    .sort();
  const digest = createHash('sha256');
  for (const file of files) {
    const fileHash = createHash('sha256');
    if (existsSync(path.join(root, file))) {
      for await (const chunk of createReadStream(path.join(root, file))) fileHash.update(chunk);
      digest.update(file).update('\0').update(fileHash.digest()).update('\n');
    }
  }
  return {
    gitCommit: git('rev-parse', 'HEAD'),
    sourceSha256: digest.digest('hex'),
    node: process.versions.node,
  };
};
