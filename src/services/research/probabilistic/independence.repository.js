import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { reconstructChart } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import {
  readHourlyMarket,
  readIndependentMarket,
} from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/independentMarket.utils';
import { hasSide } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/predictionAgreement.utils';
import { restoreCoinbaseHour } from '@/services/coinbase/coinbaseRecoveryCache.service';
import { readArchive } from './archive.repository';
import { readDataset } from './dataset.repository';
import { forecastPacket, readArtifact } from './forecast.service';
import { readShadow, replayOpening } from './opening.repository';
import { digest, readSource } from './receipts.repository';

const hour = 3_600_000;

// Do not open the normal cache service. Restoration there can prune, reserve
// or replace rows. A late download cannot stand in for a pre-cutoff receipt.
const readHours = async (cache, from, through) => {
  const hours = new Map();
  if (!cache) return hours;
  const { rows } = await cache.execute({
    sql: `SELECT * FROM coinbase_recovery_hours_v1
      WHERE fingerprint='public/coinbase-btc-usd/minute-v1'
      AND starts_at BETWEEN ? AND ? AND payload IS NOT NULL
      AND available_at<=? AND checked_at<=?`,
    args: [from - 2 * hour, through, through, through],
  });
  for (const row of rows) {
    const page = restoreCoinbaseHour(row);
    hours.set(page.endsAt, { page, digest: row.digest, checkedAt: row.checked_at });
  }
  return hours;
};

const marketAt = (hours, anchor, decisionAt) => {
  const receipt = hours.get(Math.floor(decisionAt / hour) * hour);
  if (
    !receipt ||
    !Number.isSafeInteger(receipt.checkedAt) ||
    receipt.checkedAt < receipt.page.availableAt ||
    receipt.checkedAt > decisionAt
  )
    return null;
  const market = readHourlyMarket(receipt.page, anchor, decisionAt);
  return market && { ...market, hourDigest: receipt.digest, availableAt: receipt.page.availableAt };
};

const readIncumbent = async (tx, row, asOf) => {
  const { key } = getOpeningRound(row.startsAt);
  const {
    rows: [record],
  } = await tx.execute({
    sql: `SELECT o.technical,o.content_hash,o.issued_at,d.decision
      FROM round_openings o JOIN round_opening_decisions d
      ON d.round_key=o.round_key AND d.issued_at=o.issued_at
      WHERE o.round_key=? AND o.issued_at<=? AND NOT EXISTS
      (SELECT 1 FROM round_opening_conflicts c WHERE c.round_key=o.round_key AND c.observed_at<=?)`,
    args: [key, asOf, asOf],
  });
  if (
    !record ||
    digest(record.technical) !== record.content_hash ||
    (row.category === 'reconstructed' && record.content_hash !== row.sourceHash)
  )
    throw new Error('Missing, conflicted or damaged incumbent opening.');
  const technical = JSON.parse(record.technical);
  const decision = JSON.parse(record.decision);
  if (
    key !== technical.roundKey ||
    key !== decision.roundKey ||
    decision.schemaVersion !== 'round-opening-decision-v2' ||
    decision.technicalDecisionAt !== row.decisionAt ||
    technical.decisionAt !== row.decisionAt ||
    record.issued_at !== decision.issuedAt ||
    record.issued_at < row.decisionAt ||
    record.issued_at >= row.startsAt ||
    decision.modelVersion !== technical.modelVersion ||
    !hasSide(decision.side) ||
    decision.side !== technical.trend?.side ||
    decision.reason !== technical.trend.method ||
    (row.snapshot &&
      (decision.side !== row.v2Direction ||
        decision.modelVersion !== row.v2Version ||
        decision.issuedAt !== row.issuedAt))
  )
    throw new Error('Inconsistent incumbent decision.');
  return {
    issuedAt: record.issued_at,
    v2Direction: decision.side,
    v2Version: decision.modelVersion,
    technical,
    chartRegime: technical.chart?.roundHorizon?.marketRegime,
    regime: technical.marketRegime?.regime,
  };
};

const verifyHistory = async (tx, history, asOf, hours) => {
  const archive = await readArchive(tx, asOf);
  const current = new Map(archive.map((row) => [row.startsAt, row]));
  const observations = [];
  for (const original of history) {
    const row = current.get(original.startsAt);
    if (
      row?.category !== 'reconstructed' ||
      ['sourceHash', 'settlementHash', 'decisionAt', 'settledAt', 'outcome'].some(
        (key) => original[key] !== row[key],
      ) ||
      JSON.stringify(original.features) !== JSON.stringify(row.features)
    )
      throw new Error(
        'Archive evidence changed since publication. Review the affected cohort before comparison.',
      );
    const incumbent = await readIncumbent(tx, row, asOf);
    observations.push({
      ...row,
      ...incumbent,
      market: marketAt(hours, incumbent.technical.anchor, row.decisionAt),
    });
  }
  return { reviewed: archive.length, observations };
};

// Synthetic probes never enter the comparison population. Hold the V2
// record fixed while moving one measurement either side of its training mean.
const probeArtifact = (packet, artifact) => {
  const simulate = (z) => {
    const copy = structuredClone(packet);
    const { issue } = copy.sample;
    const chart = issue.forecasts.find((row) => row.horizonSeconds === 900);
    const price = issue.anchor.price;
    for (const column of artifact.model.columns) {
      const name = column.key.slice('chart_'.length);
      const value = column.center + (name === 'ema9Change' ? z * column.scale : 0);
      if (name === 'vwapDistance') chart.confirmations.candleVwap = price / Math.exp(value);
      else chart.confirmations[name] = name === 'obvChange' ? value : value * price;
    }
    const { direction, probabilityUp, v2Direction } = forecastPacket(copy, artifact);
    return { z, direction, probabilityUp, v2Direction };
  };
  const stripped = structuredClone(packet);
  stripped.technical = null;
  stripped.marketRegime = null;
  const chart = stripped.sample.issue.forecasts.find((row) => row.horizonSeconds === 900);
  Object.assign(chart, {
    primaryPattern: null,
    expectedPrice: null,
    outlook: null,
    hypothesis: null,
    supportingEvidence: [],
    contradictoryEvidence: [],
  });
  return {
    startsAt: packet.round.startsAt,
    unchangedWithoutSelections:
      forecastPacket(stripped, artifact).probabilityUp ===
      forecastPacket(packet, artifact).probabilityUp,
    probes: [-2, 2].map(simulate),
  };
};

export const readIndependenceEvidence = async (tx, cache, asOf) => {
  const {
    rows: [registration],
  } = await tx.execute({
    sql: 'SELECT artifact_id,effective_open FROM probabilistic_pretraining WHERE artifact_id IS NOT NULL AND published_at<=? ORDER BY sequence DESC LIMIT 1',
    args: [asOf],
  });
  if (!registration) throw new Error('No published historical V3 artifact.');
  const artifactId = registration.artifact_id;
  const artifact = await readArtifact(tx, artifactId, asOf);
  const hours = await readHours(cache, artifact.history[0].decisionAt, asOf);
  const archive = await verifyHistory(tx, artifact.history, asOf, hours);
  const schedule = await readDataset(tx, asOf);
  const live = [];
  const prepublication = [];
  const exclusions = {};
  const controls = [];
  for (const row of schedule) {
    // A complete native packet can predate the first artifact. Preserve the
    // absence of an issued V3 call even when a retrospective comparison exists.
    const unissued =
      row.snapshot &&
      row.valid &&
      !row.artifactId &&
      !row.direction &&
      row.reason === 'insufficient_training_history' &&
      hasSide(row.v2Direction) &&
      row.decisionAt < artifact.model.publishedAt;
    const reason =
      !row.snapshot || !hasSide(row.direction)
        ? (row.reason ?? 'no_forecast')
        : row.artifactId !== artifactId
          ? 'other_artifact'
          : null;
    if (reason) {
      exclusions[reason] = (exclusions[reason] ?? 0) + 1;
      if (!unissued) continue;
    }
    const saved = await readShadow(tx, row.startsAt, asOf);
    const replay = await replayOpening(tx, row.startsAt);
    const packet = await readSource(tx, row.sourceHash);
    if (
      !row.valid ||
      replay.status !== 'exact' ||
      !saved ||
      (!unissued && row.startsAt < registration.effective_open) ||
      packet.round.startsAt !== row.startsAt ||
      packet.decisionAt !== row.decisionAt ||
      saved.direction !== row.direction ||
      saved.probabilityUp !== row.probabilityUp ||
      row.artifactId !== saved.artifactId ||
      saved.role !== 'shadow'
    )
      throw new Error('Live opening failed replay, clock or display checks.');
    const issue = packet.sample.issue;
    const bars = packet.observedPrices.snapshot.bars[60];
    const incumbent = row.v2Direction ? await readIncumbent(tx, row, asOf) : {};
    if (!isDeepStrictEqual(packet.technical ?? null, incumbent.technical ?? null))
      throw new Error('The V2 opening and frozen V3 technical evidence differ.');
    if (!unissued && row.v2Direction) controls.push(probeArtifact(packet, artifact));
    const features = reconstructChart(issue, row.decisionAt);
    if (!features && unissued) continue;
    const cohort = unissued ? prepublication : live;
    cohort.push({
      ...row,
      ...incumbent,
      stage: unissued ? 'prepublication' : 'live',
      bars,
      regime: saved.evidence?.regime,
      chartRegime: issue.forecasts.find((item) => item.horizonSeconds === 900)?.marketRegime,
      features,
      market: marketAt(hours, issue.anchor, row.decisionAt),
      fresh: readIndependentMarket(bars, row.decisionAt),
      skipReason: saved.v2Reason,
      sourceHash: row.sourceHash,
    });
  }
  return {
    asOf,
    artifactId,
    model: artifact.model,
    effectiveOpen: registration.effective_open,
    archive,
    prepublication,
    live,
    controls,
    scheduled: schedule.length,
    exclusions,
  };
};
