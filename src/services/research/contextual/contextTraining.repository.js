import 'server-only';
import { getResearchReadTransaction, getResearchWriteTransaction } from '../research.connection';
import { digest, storeSource } from '../probabilistic/receipts.repository';
import {
  contextCheckpoints,
  contextFeatureSchemaVersion,
  trainContextModels,
  compareContextModels,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.utils';
import { latestContextRun } from './contextual.repository';
import { reconstructContext, readContextDataset } from './contextDataset.repository';
import { addExpandedFits } from '../featureIntelligence/expandedTraining.service';

const compactHistory = ({
  startsAt,
  expiresAt,
  decisionAt,
  issuedAt,
  checkpoint,
  featureSchemaVersion,
  settledAt,
  signature,
  scale,
  price,
  direction,
  regime,
  trendDirection,
  breakDirection,
  target,
  pattern,
  events,
  difference,
  closingMove,
  path,
  pathAvailableAt,
  maximumUp,
  maximumDown,
}) => ({
  startsAt,
  expiresAt,
  decisionAt,
  issuedAt,
  checkpoint,
  featureSchemaVersion,
  settledAt,
  signature,
  scale,
  price,
  direction,
  regime,
  trendDirection,
  breakDirection,
  target,
  pattern,
  events,
  difference,
  closingMove,
  path,
  pathAvailableAt,
  maximumUp,
  maximumDown,
});

// Fit in the recorder's child process, after releasing the read transaction.
// The independent training ledger can never enter the deployment selector.
export const advanceContextLearning = async (client, now = Date.now) => {
  const reconstruction = await reconstructContext(client, now);
  const asOf = now();
  const read = await getResearchReadTransaction(client);
  let prior, study;
  try {
    prior = await latestContextRun(read, asOf);
    study = await readContextDataset(read, asOf);
  } finally {
    read.close();
  }
  const { rows, from, damaged } = study;
  const eligible = rows.filter((row) => row.valid && row.direction && row.settledAt <= asOf);
  const manifest = eligible.map((row) => [
    row.checkpoint,
    row.startsAt,
    row.receiptHash,
    row.settlementHash,
    row.pathAvailableAt ?? null,
  ]);
  const cohortKey = digest(JSON.stringify(manifest));
  const training = trainContextModels(rows, asOf);
  await addExpandedFits(client, training, rows, asOf);
  const performance = compareContextModels(rows, asOf);
  const histories = {};
  for (const checkpoint of contextCheckpoints) {
    const examples = eligible.filter((row) => row.checkpoint === checkpoint);
    if (!examples.length) continue;
    // Freeze analog references in daily blocks once the initial evidence
    // accumulates. Preserve late path arrivals on the next reference refresh.
    const length = examples.length < 96 ? examples.length : Math.floor(examples.length / 96) * 96;
    histories[checkpoint] = examples.slice(Math.max(0, length - 1920), length).map(compactHistory);
  }
  const report = {
    asOf,
    from,
    damaged,
    reconstruction,
    training: training.report,
    performance,
    status: training.status,
  };
  // Compress large sources before acquiring the short publication lock.
  const historyHashes = {};
  for (const [checkpoint, history] of Object.entries(histories))
    historyHashes[checkpoint] = await storeSource(client, history);
  const manifestHash = await storeSource(client, manifest);
  const reportHash = await storeSource(client, { ...report, manifestHash });
  const tx = await getResearchWriteTransaction(client);
  try {
    const last = await latestContextRun(tx, now());
    if (last?.sequence !== prior?.sequence) return { status: 'superseded' };
    const publishedAt = now();
    if (publishedAt < asOf) throw new Error('The context worker clock moved backwards.');
    const artifactId = training.artifact
      ? await storeSource(tx, { ...training.artifact, publishedAt, asOf, manifestHash })
      : null;
    await tx.execute({
      sql: `INSERT INTO contextual_runs(published_at,schema_version,artifact_id,history_hashes,report_hash,cohort_key)
 VALUES(?,?,?,?,?,?)`,
      args: [
        publishedAt,
        contextFeatureSchemaVersion,
        artifactId,
        JSON.stringify(historyHashes),
        reportHash,
        cohortKey,
      ],
    });
    await tx.commit();
    return {
      status: training.status,
      asOf,
      publishedAt,
      artifactId,
      reconstruction,
      damaged,
      eligible: eligible.length,
    };
  } finally {
    tx.close();
  }
};
