import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { readRoundEvaluationEvidence } from '../../src/services/research/roundEvaluation/roundEvaluationArchive.service.js';
import { replayRoundReversals } from '../../src/features/ForecastResearch/features/EventDatasets/utils/roundReversalReplay.utils.js';

const { values } = parseArgs({
  options: {
    database: { type: 'string' },
    start: { type: 'string', default: '2026-12-02T06:00:00Z' },
    end: { type: 'string', default: '2026-12-05T06:00:00Z' },
    'as-of': { type: 'string', default: '2026-12-05T06:00:23Z' },
    focus: { type: 'string', default: '2026-12-03T05:15:00Z' },
  },
});
assert.ok(values.database, 'Supply --database LOCAL.sqlite (opened read-only).');
const evidence = await readRoundEvaluationEvidence({
  databasePath: values.database,
  startAt: Date.parse(values.start),
  endAt: Date.parse(values.end),
  asOf: Date.parse(values['as-of']),
});
const replay = replayRoundReversals({ ...evidence, focusAt: Date.parse(values.focus) });
console.log(
  JSON.stringify(
    {
      start: values.start,
      endExclusive: values.end,
      asOf: values['as-of'],
      evidenceSha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
      ...replay,
    },
    null,
    2,
  ),
);
