/** @jest-environment node */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const run = (...args) =>
  execFileSync(
    process.execPath,
    [
      'node_modules/tsx/dist/cli.mjs',
      '--tsconfig',
      'jsconfig.json',
      'scripts/research/evaluate-rounds.mjs',
      ...args,
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_OPTIONS: [
          process.env.NODE_OPTIONS,
          '--import=data:text/javascript,Date.now%3D()%3D%3E1800000000000',
        ]
          .filter(Boolean)
          .join(' '),
      },
    },
  );

const sqliteTest = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync ? it : it.skip;
sqliteTest(
  'freezes the complete registered schedule, scores the pinned bytes offline and protects the reserved window',
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'round-evaluation-test-'));
    const database = path.join(dir, 'fixture.sqlite'),
      snapshot = path.join(dir, 'snapshot.json');
    try {
      execFileSync(process.execPath, [
        '-e',
        `const { DatabaseSync }=require('node:sqlite');
      const db=new DatabaseSync(process.argv[1]);db.exec('CREATE TABLE chart_evidence_events(sequence INTEGER, event_id TEXT, event TEXT, recorded_at INTEGER, payload TEXT, content_hash TEXT)');db.close();`,
        database,
      ]);
      const sourceHash = sha256(readFileSync(database));
      const frozen = JSON.parse(run('freeze', '--database', database, '--output', snapshot));
      expect(frozen.scheduled).toBe(34);
      expect(frozen.sha256).toBe(sha256(readFileSync(snapshot)));
      expect(sha256(readFileSync(database))).toBe(sourceHash);
      expect(() => run('freeze', '--database', database, '--output', snapshot)).toThrow();
      expect(sha256(readFileSync(snapshot))).toBe(frozen.sha256);
      rmSync(database);
      const report = JSON.parse(run('score', '--snapshot', snapshot, '--sha256', frozen.sha256));
      expect(report.openings.accuracy).toMatchObject({ n: 0, accuracy: null });
      expect(report.folds.map((fold) => fold.scheduled)).toEqual([16, 7, 9]);
      expect(report.embargoRounds).toBe(2);
      expect(report.untouched.status).toBe('reserved');
      const altered = JSON.parse(readFileSync(snapshot, 'utf8'));
      altered.evidence.startAt = Date.parse(report.untouched.start);
      writeFileSync(snapshot, JSON.stringify(altered));
      expect(() => run('score', '--snapshot', snapshot, '--sha256', frozen.sha256)).toThrow(
        /SHA-256/,
      );
      expect(() =>
        run('score', '--snapshot', snapshot, '--sha256', sha256(readFileSync(snapshot))),
      ).toThrow(/cohort start/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);
