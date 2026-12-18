import 'server-only';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { reconstructChart } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import {
  contextFeatureSchemaVersion,
  contextModelVersion,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config';
import { contextFeaturesForFit } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureRegistry.utils';
import { auditArchive } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/archiveAudit.utils';
import { readDataset } from '../probabilistic/dataset.repository';
import { readArtifact } from '../probabilistic/forecast.service';
import { readArchive } from '../probabilistic/archive.repository';
import { readSource } from '../probabilistic/receipts.repository';
import { readContextDataset } from '../contextual/contextDataset.repository';
import { compactContext, latestContextRun } from '../contextual/contextual.repository';
import { projectionReader } from './featureIntelligence.repository';

const readArchiveEvidence = async (client, asOf, artifact) => {
  const rows = await readArchive(client, asOf, { includeDiagnostics: true });
  const rulesHistory = rows.filter((row) => row.rule).map((row) => row.rule);
  if (!artifact) return { archive: [], rulesHistory };
  const index = new Map(rows.map((row) => [row.startsAt, row]));
  const archive = [];
  const exclusions = {};
  for (const row of rows)
    if (row.reason) exclusions[row.reason] = (exclusions[row.reason] ?? 0) + 1;
  for (const entry of artifact.history) {
    const row = index.get(entry.startsAt);
    if (
      !row ||
      !Object.keys(entry).every((key) => JSON.stringify(row[key]) === JSON.stringify(entry[key]))
    )
      continue;
    archive.push(row);
  }
  if (archive.length !== artifact.history.length)
    return {
      archive: [],
      rulesHistory,
      audit: {
        reviewed: rows.length,
        exclusions,
        refitExact: false,
        reason: 'Archived sources or verified outcomes changed.',
      },
    };
  const { audit, training } = auditArchive(artifact.model, archive);
  return {
    rulesHistory,
    archive: archive.map(({ rule, ...row }) => ({
      ...row,
      features: { ...row.features, ...row.chart },
    })),
    training,
    audit: { ...audit, reviewed: rows.length, exclusions },
  };
};

const readModels = async (client, asOf, detailSince) => {
  const artifacts = new Map();
  const { rows } = await client.execute({
    sql: `SELECT artifact_id,published_at,'archive' AS kind FROM probabilistic_pretraining WHERE artifact_id IS NOT NULL AND published_at<=:at
    UNION ALL SELECT artifact_id,published_at,'v3' FROM probabilistic_training WHERE artifact_id IS NOT NULL AND published_at<=:at
    UNION ALL SELECT artifact_id,published_at,'context' FROM contextual_runs WHERE artifact_id IS NOT NULL AND published_at<=:at AND schema_version=:schema
    AND (sequence=(SELECT MAX(sequence) FROM contextual_runs WHERE schema_version=:schema AND published_at<=:at)
      OR artifact_id IN (SELECT DISTINCT artifact_id FROM contextual_snapshots WHERE starts_at>=:since AND recorded_at<=:at AND schema_version=:schema))
    ORDER BY published_at`,
    args: { at: asOf, schema: contextFeatureSchemaVersion, since: detailSince },
  });
  for (const { artifact_id: id, kind, published_at: publishedAt } of rows) {
    if (kind === 'context') {
      const model = await readSource(client, id);
      if (
        model.publishedAt !== publishedAt ||
        model.modelVersion !== contextModelVersion ||
        model.featureSchemaVersion !== contextFeatureSchemaVersion
      )
        throw new Error('Incompatible checkpoint model.');
      // Many publications reuse a fit between 96-round boundaries.
      const prior = [...artifacts.values()].at(-1)?.model?.checkpoints;
      for (const [key, head] of Object.entries(model.checkpoints)) {
        if (prior?.[key] && JSON.stringify(prior[key]) === JSON.stringify(head))
          model.checkpoints[key] = prior[key];
      }
      artifacts.set(id, { id, kind, model });
    } else {
      const { model, history } = await readArtifact(client, id, publishedAt);
      artifacts.set(id, { id, kind, model, ...(kind === 'archive' && { history }) });
    }
  }
  return artifacts;
};

const readFollowUp = async (client, from, asOf) => {
  const monitoring = new Map();
  const prices = new Map();
  for (let start = from; start <= asOf; start += 86400000) {
    const args = { start, end: start + 86400000, at: asOf };
    const observations = await client.execute({
      sql: `SELECT starts_at,observed_at,json_extract(payload,'$.features.regime') AS regime,
      json_extract(payload,'$.features.flow') AS flow FROM recovery_observations
      WHERE starts_at>=:start AND starts_at<:end AND issued_at<=:at ORDER BY starts_at,observed_at`,
      args,
    });
    for (const row of observations.rows) {
      if (!monitoring.has(row.starts_at)) monitoring.set(row.starts_at, []);
      monitoring.get(row.starts_at).push(row);
    }
    const trades = await client.execute({
      sql: `SELECT p.* FROM forecast_journal_prices p
      JOIN round_learning_reviews r ON r.starts_at=p.starts_at AND r.expires_at=p.expires_at
      AND json_extract(r.payload,'$.officialReceipt.marketTicker')=p.ticker
      WHERE p.starts_at>=:start AND p.starts_at<:end AND p.through_at<=:at`,
      args,
    });
    for (const row of trades.rows) prices.set(row.starts_at, row);
  }
  return { prices, monitoring };
};

const checkSource = async (client, hash, row) => {
  const packet = await readSource(client, hash);
  if (
    packet.decisionAt !== row.decisionAt ||
    packet.round?.startsAt !== row.startsAt ||
    packet.round?.expiresAt !== row.expiresAt
  )
    throw new Error('Forecast packet does not match its receipt.');
  return packet;
};

// Independent bounded reads, no reader transaction held over computation.
// Every join is by hash and clock. Never call recorder initialization here.
export const readFeatureEvidence = async (client, asOf) => {
  // Keep rich, per-call comparisons bounded across the 99 checkpoint heads.
  // Older predictions remain individually addressable in the immutable store.
  const detailSince = asOf - 3 * 86400000;
  const artifacts = await readModels(client, asOf, detailSince);
  const prior = [...artifacts.values()].findLast((item) => item.kind === 'archive');
  const historical = await readArchiveEvidence(client, asOf, prior);
  const openings = await readDataset(client, asOf, { includeContext: true, checkpointStudy: true });
  const first = openings[0]?.startsAt ?? getOpeningRound(asOf).startsAt;
  const followUp = await readFollowUp(client, historical.rulesHistory[0]?.startsAt ?? first, asOf);
  for (const row of openings) {
    if (!row.snapshot || !row.sourceHash || !row.valid) continue;
    const packet = await checkSource(client, row.sourceHash, row);
    const chart = reconstructChart(packet.sample?.issue, row.decisionAt);
    const confirmations = packet.sample?.issue?.forecasts?.find(
      (item) => item.horizonSeconds === 900,
    )?.confirmations;
    row.chart = chart && {
      ...chart,
      chart_recentMoveInTrueRanges: confirmations?.recentMoveInTrueRanges ?? null,
      chart_anchorAgeSeconds: (row.decisionAt - packet.sample.issue.anchor.eventAt) / 1000,
    };
    row.contradictions = packet.technical?.thesis?.contradicting ?? [];
    row.regime = row.evidence?.regime;
    row.volatility = row.evidence?.volatility;
    row.setup = row.evidence?.primaryPath ?? row.evidence?.pattern;
  }
  const cached = await projectionReader(client);
  const projections = new Map();
  const expand = async (row, record, prior) => {
    try {
      const features =
        prior || contextFeaturesForFit(row, await checkSource(client, record.source_hash, row));
      const compact = compactContext(row);
      // Only frozen inputs may reconstruct an issued forecast. Enrichment
      // supplies research columns, never a replacement for a fitted input.
      if (!Object.keys(features).length) return null;
      if (!prior) projections.set(record.content_hash, features);
      return {
        ...compact,
        features: { ...features, ...compact.features },
        hypotheses: row.hypotheses,
        sourceHash: record.source_hash,
      };
    } catch {
      return null;
    }
  };
  const context = await readContextDataset(client, asOf, { openings, expand, detailSince, cached });
  const byStart = new Map(openings.map((row) => [row.startsAt, row]));
  for (const row of context.rows) {
    const opening = byStart.get(row.startsAt);
    if (opening && row.v3?.execution) opening.execution = row.v3.execution;
  }
  const run = await latestContextRun(client, asOf);
  const latest = artifacts.get(run?.artifact_id);
  const native = [...artifacts.values()].findLast((item) => item.kind === 'v3');
  if (latest) latest.manifest = await readSource(client, latest.model.manifestHash);
  const validation = {};
  const attempts = {};
  if (run) {
    const report = await readSource(client, run.report_hash);
    for (const [key, checkpoint] of Object.entries(report.training.checkpoints)) {
      const scores = checkpoint.folds.at(-1)?.scores ?? {};
      validation[key] = Object.fromEntries(
        Object.entries(scores).map(([name, entry]) => [name, entry.test.scored]),
      );
      validation[key].expanded = checkpoint.expanded?.test?.scored ?? null;
      attempts[key] = {
        reason: checkpoint.reason,
        heldOut: Object.fromEntries(
          Object.entries({ ...scores, expanded: checkpoint.expanded }).map(([name, entry]) => [
            name,
            entry?.test?.warnings ?? [],
          ]),
        ),
        expanded: checkpoint.expanded?.reason
          ? { reason: checkpoint.expanded.reason, required: checkpoint.expanded.required }
          : null,
      };
    }
    if (latest) latest.validation = validation;
  }
  if (native?.model.trainingCohortHash)
    native.manifest = await readSource(client, native.model.trainingCohortHash);
  return {
    asOf,
    artifacts,
    openings,
    detailSince,
    projections,
    currentContext: latest?.id ?? null,
    attempts,
    context: context.rows,
    damaged: context.damaged,
    ...historical,
    ...followUp,
  };
};
