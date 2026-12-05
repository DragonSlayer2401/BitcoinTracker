/** @jest-environment node */
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// This replay needs an original Coinbase recording with its receipt timestamps.
const panel = process.env.CHART_STRUCTURE_REPLAY_PANEL;
(panel ? it : it.skip)(
  'replays receipt-dated structure identically across a checkpoint restart on a verified historical panel',
  () => {
    const helper = path.join(__dirname, 'helpers', 'replayRecordedStructure.mjs');
    const result = spawnSync(process.execPath, ['--import', 'tsx', helper, panel], {
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') },
    });
    if (result.status !== 0)
      throw new Error(result.stderr || 'Historical structure replay failed.');
    const summary = JSON.parse(result.stdout);
    expect(summary.comparedCutoffs).toBeGreaterThan(0);
    expect(summary.observedRanges).toBeGreaterThan(0);
  },
);
