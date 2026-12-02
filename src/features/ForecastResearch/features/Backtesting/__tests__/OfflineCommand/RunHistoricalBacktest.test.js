/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const run = (...args) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'scripts/research/phase8Backtest.mjs', ...args], {
    encoding: 'utf8',
  });

it('publishes the reproducible protocol without a research archive', () => {
  const command = run('--protocol', '--registered-at', '2026-11-30T00:00:00.000Z');
  expect(command.stderr).toBe('');
  expect(command.status).toBe(0);
  const { protocol, protocolSha256, sourcePins, schedulePreview } = JSON.parse(command.stdout);
  expect(protocol.version).toBeTruthy();
  expect(protocolSha256).toBe(createHash('sha256').update(JSON.stringify(protocol)).digest('hex'));
  expect(sourcePins.directionalReports['v2-phase5-verified']).toMatch(/^[0-9a-f]{64}$/);
  expect(schedulePreview.final.startAt).toBeGreaterThan(schedulePreview.registeredAt);
  expect(run('--protocol', '--registered-at', '2026-11-31T00:00:00.000Z').status).toBe(1);
  expect(run('--protocol', '--benchmark').status).toBe(1);
});

it('rejects a substituted historical report before creating any output', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v2-phase8-'));
  const output = path.join(root, 'export');
  try {
    const development = path.join(root, 'v2-phase5-verified');
    mkdirSync(development);
    writeFileSync(path.join(development, 'report.json'), '{}');
    const command = run('--artifacts', root, '--output', output);
    expect(command.status).toBe(1);
    expect(command.stderr).toMatch(/digest|mismatch|sha-?256/i);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
