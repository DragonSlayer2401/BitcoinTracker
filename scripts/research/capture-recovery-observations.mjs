import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    output: { type: 'string' },
    until: { type: 'string' },
    published: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
if (values.help) {
  console.log(
    'Capture published round assessments every two seconds from the local app.\n' +
      'Use --output NEW_FILE --until ISO_UTC_END. The optional --published flag selects the same capture.\n' +
      'Replay this file with replay-recovery-warnings.mjs --published FILE and matching UTC cutoffs.',
  );
  process.exit(0);
}
const stop = Date.parse(values.until);
assert.ok(
  values.output && stop > Date.now(),
  'Supply --output NEW_FILE and a future --until ISO time.',
);
const file = await open(values.output, 'wx');
try {
  while (Date.now() < stop) {
    const requestedAt = Date.now();
    const route =
      '/api/research/round-monitoring?startsAt=' + Math.floor(requestedAt / 900000) * 900000;
    let row;
    try {
      const response = await fetch('http://127.0.0.1:3000' + route, {
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const payload = await response.json();
      assert.ok(
        payload && Object.hasOwn(payload, 'assessment'),
        'Unexpected round assessment response.',
      );
      row = { kind: 'published-assessment', at: Date.now(), requestedAt, payload };
    } catch (error) {
      row = {
        kind: 'published-assessment-error',
        at: Date.now(),
        requestedAt,
        reason: error.message,
      };
    }
    await file.writeFile(JSON.stringify(row) + '\n');
    await setTimeout(Math.max(0, Math.min(stop, requestedAt + 2000) - Date.now()));
  }
} finally {
  await file.close();
}
