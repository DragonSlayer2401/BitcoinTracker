import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import {
  classifyRoundOpening,
  resolveRoundOutcome,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils.js';
import { readRoundEvaluationEvidence } from '../../src/services/research/roundEvaluation/roundEvaluationArchive.service.js';
import {
  evaluateRecoveryWarnings,
  readDeliveredRecoveryChecks,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/recoveryWarningEvaluation.utils.js';

const { values } = parseArgs({
  options: {
    database: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    'as-of': { type: 'string' },
    'outcomes-as-of': { type: 'string' },
    published: { type: 'string' },
    details: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
if (values.help) {
  console.log(
    'Replay recorded recovery warnings from --database LOCAL.sqlite (read-only).\n' +
      'Use --published FILE for current captures with matching --start, --end and --as-of UTC times.\n' +
      'Add --details for individual rounds.',
  );
  process.exit(0);
}
assert.ok(
  values.database && values.start && values.end && values['as-of'],
  'Supply --database LOCAL.sqlite, --start, --end and --as-of UTC times.',
);
const readLines = async (path, visit) => {
  const stream = createReadStream(path);
  const hash = createHash('sha256');
  stream.on('data', (chunk) => hash.update(chunk));
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    if (line) visit(JSON.parse(line));
  }
  return hash.digest('hex');
};
const evidence = await readRoundEvaluationEvidence({
  databasePath: values.database,
  startAt: Date.parse(values.start),
  endAt: Date.parse(values.end),
  asOf: Date.parse(values['as-of']),
});
const run = (readChecks) => {
  const { details, ...totals } = evaluateRecoveryWarnings({ ...evidence, readChecks });
  return { ...totals, ...(values.details && { details }) };
};
const output = {
  start: values.start,
  endExclusive: values.end,
  asOf: values['as-of'],
  evidenceSha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
  archived: run(),
  files: [],
};
if (values.published) {
  const deliveries = [];
  const counts = { reads: 0, failedRequests: 0, afterCutoff: 0, beforeStart: 0 };
  let lastAt = 0;
  const sha256 = await readLines(values.published, (r) => {
    assert.ok(
      ['published-assessment', 'published-assessment-error'].includes(r.kind),
      'Use --published with published round assessments. Raw tickers cannot reproduce an assessment.',
    );
    assert.ok(
      Number.isSafeInteger(r.at) &&
        Number.isSafeInteger(r.requestedAt) &&
        r.requestedAt > 0 &&
        r.requestedAt <= r.at &&
        r.at >= lastAt,
      'Invalid or out-of-order assessment receipt timestamps.',
    );
    lastAt = r.at;
    if (r.kind === 'published-assessment')
      assert.ok(
        r.payload && Object.hasOwn(r.payload, 'assessment'),
        'Missing assessment response.',
      );
    if (r.at > evidence.asOf) {
      counts.afterCutoff++;
      return;
    }
    if (r.at < evidence.startAt) {
      counts.beforeStart++;
      return;
    }
    if (r.kind === 'published-assessment-error') counts.failedRequests++;
    else counts.reads++;
    deliveries.push(r);
  });
  assert.ok(lastAt, 'The published assessment capture is empty.');
  output.files.push({ path: values.published, sha256, ...counts });
  output.localReader = {
    firstReceipt: deliveries[0]?.at,
    lastReceipt: deliveries.at(-1)?.at,
    reads: counts.reads,
    failedRequests: counts.failedRequests,
    ...run((row, assessments) => readDeliveredRecoveryChecks(row, assessments, deliveries)),
  };
}
if (values['outcomes-as-of']) {
  const cutoff = Date.parse(values['outcomes-as-of']);
  assert.ok(cutoff >= evidence.asOf, 'Outcome cutoff must follow the observation cutoff.');
  const later = await readRoundEvaluationEvidence({
    databasePath: values.database,
    startAt: Date.parse(values.start),
    endAt: Date.parse(values.end),
    asOf: cutoff,
  });
  output.laterOutcomes = {
    asOf: values['outcomes-as-of'],
    evidenceSha256: createHash('sha256').update(JSON.stringify(later)).digest('hex'),
    rounds: later.rounds
      .filter((row) => classifyRoundOpening(row, evidence.asOf).status === 'issued')
      .map((row) => {
        const result = resolveRoundOutcome(row, cutoff);
        return {
          startsAt: row.opening.round.startsAt,
          side: row.opening.decision.side,
          status: result.status,
          result: result.outcome?.result ?? null,
          settledAt: result.outcome?.settledAt ?? null,
          observedPrice: result.outcome?.observedPrice ?? null,
          availableAt: result.availableAt,
        };
      }),
  };
}
console.log(JSON.stringify(output, null, 2));
