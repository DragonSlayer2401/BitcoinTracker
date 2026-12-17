import 'server-only';
import {
  createProductionCall,
  forecastPacket,
  readArtifact,
  modelVersion,
} from './forecast.service';
import { digest, freezePacket, readSource, storeSource } from './receipts.repository';
import { assessNextRoundOpening } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { INCUMBENT_OPENING_VERSION } from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';

export const currentDeployment = async (tx, decisionAt, startsAt) =>
  (
    await tx.execute({
      sql: `SELECT * FROM probabilistic_deployments WHERE recorded_at<=? AND effective_open<=? ORDER BY sequence DESC LIMIT 1`,
      args: [decisionAt, startsAt],
    })
  ).rows[0];

const receiptHash = (row) =>
  digest(
    JSON.stringify([
      row.starts_at,
      row.expires_at,
      row.decision_at,
      row.issued_at,
      row.source_hash,
      row.artifact_id,
      row.payload,
    ]),
  );

export const writeProbabilisticOpening = async (
  tx,
  {
    round,
    decisionAt,
    issuedAt,
    evidence,
    evaluatedVersion = null,
    technical = null,
    reason = null,
  },
) => {
  if (!evidence || issuedAt >= round.startsAt) return null;
  const existing = await tx.execute({
    sql: `SELECT 1 FROM probabilistic_openings WHERE starts_at=?
 UNION ALL SELECT 1 FROM round_openings WHERE round_key=? UNION ALL SELECT 1 FROM round_opening_gaps WHERE round_key=?`,
    args: [round.startsAt, round.key, round.key],
  });
  if (existing.rows.length) return null;
  const packet = freezePacket(round, decisionAt, evidence, technical, reason);
  if (!technical) packet.evaluatedVersion = evaluatedVersion ?? INCUMBENT_OPENING_VERSION;
  const deployment = await currentDeployment(tx, decisionAt, round.startsAt);
  // A reconstructed fit lives outside the deployment ledger. Any full trial
  // (including a rollback) permanently retires this early experiment.
  const early = !deployment
    ? (
        await tx.execute({
          sql: 'SELECT artifact_id FROM probabilistic_pretraining WHERE published_at<=? AND effective_open<=? ORDER BY sequence DESC LIMIT 1',
          args: [decisionAt, round.startsAt],
        })
      ).rows[0]
    : null;
  const id = ['shadow', 'promoted'].includes(deployment?.action)
    ? deployment.artifact_id
    : (early?.artifact_id ?? null);
  let forecast;
  let artifact;
  try {
    artifact = id ? await readArtifact(tx, id, decisionAt) : null;
    forecast = forecastPacket(packet, artifact);
  } catch {
    // Corruption, incompatible artifacts or extraction errors cannot suppress the incumbent.
    forecast = {
      modelVersion,
      reason: artifact || !id ? 'feature_or_inference_error' : 'artifact_verification_failed',
      valid: false,
      direction: null,
      v2Direction: technical?.trend?.side ?? null,
    };
  }
  const active =
    deployment?.action === 'promoted' &&
    artifact?.model.origin !== 'reconstructed' &&
    Boolean(forecast.direction);
  const payload = {
    ...forecast,
    role: active ? 'active' : 'shadow',
    artifactId: id,
    decisionAt,
    issuedAt,
  };
  const source = await storeSource(tx, packet);
  const row = {
    starts_at: round.startsAt,
    expires_at: round.expiresAt,
    decision_at: decisionAt,
    issued_at: issuedAt,
    source_hash: source,
    artifact_id: id,
    payload: JSON.stringify(payload),
  };
  await tx.execute({
    sql: `INSERT INTO probabilistic_openings(starts_at,expires_at,decision_at,issued_at,source_hash,artifact_id,payload,content_hash) VALUES(?,?,?,?,?,?,?,?)`,
    args: [...Object.values(row), receiptHash(row)],
  });
  const { features, recentBars, ...display } = payload;
  return {
    payload: display,
    production: active ? createProductionCall(packet, payload, issuedAt) : null,
  };
};

export const readShadow = async (tx, startsAt, asOf) => {
  const { rows } = await tx.execute({
    sql: 'SELECT * FROM probabilistic_openings WHERE starts_at=? AND issued_at<=?',
    args: [startsAt, asOf],
  });
  const row = rows[0];
  if (!row || receiptHash(row) !== row.content_hash) return null;
  const { features, recentBars, ...display } = JSON.parse(row.payload);
  return display;
};

export const replayOpening = async (tx, startsAt) => {
  const { rows } = await tx.execute({
    sql: 'SELECT * FROM probabilistic_openings WHERE starts_at=?',
    args: [startsAt],
  });
  const row = rows[0];
  if (!row) {
    const attempt = (
      await tx.execute({
        sql: 'SELECT * FROM probabilistic_attempts WHERE starts_at=? ORDER BY decision_at DESC LIMIT 1',
        args: [startsAt],
      })
    ).rows[0];
    if (attempt) {
      const packet = await readSource(tx, attempt.source_hash);
      return { status: 'input_unavailable', reason: packet.reason, decisionAt: packet.decisionAt };
    }
    return { status: 'no_original_receipt' };
  }
  if (receiptHash(row) !== row.content_hash) throw new Error('Damaged opening receipt.');
  const packet = await readSource(tx, row.source_hash);
  const artifact = row.artifact_id
    ? await readArtifact(tx, row.artifact_id, row.decision_at)
    : null;
  const saved = JSON.parse(row.payload);
  const forecast = forecastPacket(packet, artifact);
  const prices = packet.observedPrices;
  const v2 = assessNextRoundOpening(
    packet.round,
    packet.sample,
    packet.sample?.structure,
    prices && { ...prices, readTrendPrices: () => prices.trendPrices },
    packet.technical?.modelVersion ?? packet.evaluatedVersion ?? INCUMBENT_OPENING_VERSION,
  );
  const match = Object.entries(forecast).every(
    ([key, value]) => JSON.stringify(saved[key]) === JSON.stringify(value),
  );
  const sameV2 =
    (v2.technical?.trend?.side ?? null) === saved.v2Direction &&
    (!v2.technical || v2.technical.trend.method === packet.technical?.trend?.method);
  return {
    status: match && sameV2 ? 'exact' : 'mismatch',
    featureSchemaVersion: packet.featureSchemaVersion,
    decisionAt: row.decision_at,
    v2Matches: sameV2,
    v3Matches: match,
    direction: forecast.direction,
    probabilityUp: forecast.probabilityUp,
  };
};
export const isIntactOpening = (row) => receiptHash(row) === row.content_hash;
