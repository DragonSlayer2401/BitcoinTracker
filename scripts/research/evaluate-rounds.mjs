import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '../../src/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils.js';
import { evaluateRoundOpenings } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundOpeningEvaluation.utils.js';
import { getRoundMonitoringEvaluation } from '../../src/features/ForecastResearch/features/EventDatasets/utils/roundMonitoringEvaluation.utils.js';
import { getResearchImplementation } from './researchImplementation.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const policyBytes = await readFile(
  path.join(root, 'docs/bitcoin-forecast-v2/round-evaluation-protocol.json'),
);
const policy = JSON.parse(policyBytes.toString());
const policySha256 = sha256(policyBytes.toString().replaceAll('\r\n', '\n'));
const startAt = Date.parse(policy.development.start);
const endAt = Date.parse(policy.development.endExclusive);
const asOf = Date.parse(policy.development.asOf);
const usage = [
  'pnpm research:evaluate-rounds freeze --database LOCAL.sqlite --output NEW_SNAPSHOT.json',
  'pnpm research:evaluate-rounds score --snapshot SNAPSHOT.json --sha256 DIGEST',
  'Freeze reads the registered development window. Score reads only the frozen snapshot.',
].join('\n');

const verifySchedule = (evidence) => {
  assert.equal(evidence.startAt, startAt, 'Unknown cohort start');
  assert.equal(evidence.endAt, endAt, 'Unknown cohort end');
  assert.equal(evidence.asOf, asOf, 'Unknown outcome cutoff');
  assert.equal(
    evidence.rounds.length,
    (endAt - startAt) / openingRoundDurationMs,
    'Incomplete schedule',
  );
  evidence.rounds.forEach((entry, i) =>
    assert.deepEqual(entry.opening.round, getOpeningRound(startAt + i * openingRoundDurationMs)),
  );
};

const freeze = async (databasePath, output) => {
  assert.ok(databasePath && output, usage);
  assert.ok(Date.now() >= asOf, 'Development outcome cutoff has not passed');
  const { readRoundEvaluationEvidence } =
    await import('../../src/services/research/roundEvaluation/roundEvaluationArchive.service.js');
  const evidence = await readRoundEvaluationEvidence({ databasePath, startAt, endAt, asOf });
  verifySchedule(evidence);
  const bytes = Buffer.from(
    JSON.stringify({
      version: policy.version,
      policySha256,
      implementation: await getResearchImplementation(root),
      evidence,
    }) + '\n',
  );
  // Publish complete bytes exclusively. An interrupted or concurrent freeze cannot replace a snapshot.
  const temporary = output + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await link(temporary, output);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  return {
    snapshot: path.resolve(output),
    sha256: sha256(bytes),
    policySha256,
    scheduled: evidence.rounds.length,
    bytes: bytes.length,
  };
};

const score = async (snapshotPath, expectedDigest) => {
  assert.ok(snapshotPath && /^[a-f0-9]{64}$/i.test(expectedDigest ?? ''), usage);
  const bytes = await readFile(snapshotPath);
  assert.equal(
    sha256(bytes),
    expectedDigest.toLowerCase(),
    'Snapshot SHA-256 differs from the freeze receipt',
  );
  const snapshot = JSON.parse(bytes.toString());
  assert.equal(snapshot.version, policy.version);
  assert.equal(snapshot.policySha256, policySha256, 'Evaluation protocol changed');
  verifySchedule(snapshot.evidence);
  const { rounds } = snapshot.evidence;
  const folds = policy.development.folds.map(({ name, start, endExclusive }) => {
    const first = Date.parse(start),
      last = Date.parse(endExclusive);
    const group = rounds.filter(
      ({ opening }) => opening.round.startsAt >= first && opening.round.startsAt < last,
    );
    const priorRounds = rounds.filter(({ opening }) => opening.round.startsAt < first);
    return {
      name,
      start,
      endExclusive,
      scheduled: group.length,
      openings: evaluateRoundOpenings({ rounds: group, priorRounds, asOf }),
      monitoring: getRoundMonitoringEvaluation({ rounds: group, asOf }),
    };
  });
  return {
    version: policy.version,
    snapshotSha256: expectedDigest.toLowerCase(),
    policySha256,
    capturedImplementation: snapshot.implementation,
    scoringImplementation: await getResearchImplementation(root),
    startAt,
    endAt,
    asOf,
    scheduled: rounds.length,
    source: {
      storage: snapshot.evidence.source.storage,
      tables: snapshot.evidence.source.tables.filter(
        (name) => name.startsWith('round_') || name === 'chart_evidence_events',
      ),
    },
    openings: evaluateRoundOpenings({ rounds, asOf }),
    monitoring: getRoundMonitoringEvaluation({ rounds, asOf }),
    embargoRounds: rounds.length - folds.reduce((sum, fold) => sum + fold.scheduled, 0),
    folds,
    untouched: policy.untouched,
  };
};
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: 'string' },
    output: { type: 'string' },
    snapshot: { type: 'string' },
    sha256: { type: 'string' },
    help: { type: 'boolean' },
  },
});
if (values.help) console.log(usage);
else {
  assert.equal(positionals.length, 1, usage);
  const [command] = positionals;
  assert.ok(command === 'freeze' || command === 'score', usage);
  if (command === 'freeze') assert.ok(!values.snapshot && !values.sha256, usage);
  else assert.ok(!values.database && !values.output, usage);
  const result =
    command === 'freeze'
      ? await freeze(values.database, values.output)
      : await score(values.snapshot, values.sha256);
  console.log(JSON.stringify(result, null, 2));
}
