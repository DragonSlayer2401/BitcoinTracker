import 'server-only';
import { extractForecastFeatures } from '@/features/Forecasting/features/ProbabilisticForecast/utils/forecastFeatures.utils';
import {
  reconstructChart,
  reconstructedSchema,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import { forecastTiming } from '@/features/Forecasting/features/ProbabilisticForecast/utils/forecastTiming.utils';
import { estimateDistribution } from '@/features/Forecasting/features/ProbabilisticForecast/utils/scenarios.utils';
import {
  openingFeatureVersion,
  predictProbability,
} from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { chartPriceSeries } from '@/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils';
import { openingTradeSeries } from '@/features/Forecasting/features/RoundForecast/utils/roundTradeTrend.utils';
import { digest, readSource } from './receipts.repository';

export const modelVersion = 'bitcoin-probabilistic-v3';

export const readArtifact = async (tx, id, cutoff) => {
  const { rows } = await tx.execute({
    sql: 'SELECT artifact,cohort_hash,published_at FROM probabilistic_training WHERE artifact_id=? AND published_at<=?',
    args: [id, cutoff],
  });
  const pretraining = !rows.length;
  const row =
    rows[0] ??
    (
      await tx.execute({
        sql: 'SELECT artifact,cohort_hash,published_at FROM probabilistic_pretraining WHERE artifact_id=? AND published_at<=?',
        args: [id, cutoff],
      })
    ).rows[0];
  if (!row || digest(row.artifact) !== id) throw new Error('Missing, late or damaged model.');
  const model = JSON.parse(row.artifact);
  if (
    pretraining !== (model.origin === 'reconstructed') ||
    (pretraining && model.reconstructedSchema !== reconstructedSchema) ||
    model.modelVersion !== modelVersion ||
    model.featureSchemaVersion !== openingFeatureVersion ||
    model.publishedAt !== row.published_at ||
    model.trainingEnd >= model.publishedAt ||
    model.cohortHash !== row.cohort_hash
  )
    throw new Error('Incompatible training receipt.');
  return { model, history: await readSource(tx, row.cohort_hash) };
};

// The initial collection build used signed level distances and excluded
// reference-grid trades from the anchor. It never published a fitted model.
// Replay that calculation from its own inputs without editing the receipt.
const replayInitialFeatures = (packet) => {
  const input = extractForecastFeatures({ ...packet, openingSamples: undefined });
  if (!input.anchor) return input;
  const {
    features,
    evidence: { support, resistance },
    anchor: { price },
  } = input;
  const movement = features.momentum_return5;
  delete features.timing_proxySamples;
  features.conflict_approachingSupport = support && movement < 0 ? (price - support) / price : null;
  features.conflict_approachingResistance =
    resistance && movement > 0 ? (resistance - price) / price : null;
  return input;
};

export const forecastPacket = (packet, artifact) => {
  const { round, technical, decisionAt } = packet;
  const initial = packet.featureSchemaVersion === 'opening-features-v3.1' && !artifact;
  if (!initial && packet.featureSchemaVersion !== openingFeatureVersion)
    throw new Error('Incompatible opening feature schema.');
  const input = initial ? replayInitialFeatures(packet) : extractForecastFeatures(packet);
  const brti = packet.openingSamples.brti;
  const samples = new Map(brti.map((row) => [row.eventAt, Number(row.value)]));
  if (input.anchor) {
    input.features.timing_referenceSamples = samples.size;
    input.features.timing_referenceDistance =
      samples.size && brti.every((row) => samples.get(row.eventAt) === Number(row.value))
        ? Math.log(
            [...samples.values()].reduce((sum, v) => sum + v, 0) /
              samples.size /
              input.anchor.price,
          )
        : null;
  }
  const timing = forecastTiming(round, decisionAt, input.anchor);
  const reason = input.reason ?? (!timing ? 'invalid_observation_time' : null);
  const { model, history } = artifact ?? {};
  const receipt = {
    recentBars: (packet.observedPrices?.snapshot?.bars?.[60] ?? [])
      .filter(
        (bar) =>
          bar.state === 'complete' &&
          bar.reason === null &&
          bar.endAt <= bar.availableAt &&
          bar.availableAt <= decisionAt &&
          bar.endAt === bar.startAt + 60000,
      )
      .slice(-32)
      .map(({ startAt, endAt, open, high, low, close, availableAt }) => ({
        startAt,
        endAt,
        open,
        high,
        low,
        close,
        availableAt: Math.max(availableAt, decisionAt),
      })),
    modelVersion,
    featureSchemaVersion: packet.featureSchemaVersion,
    timing,
    features: input.features ?? {},
    evidence: initial
      ? input.evidence
      : {
          ...input.evidence,
          pressure: {
            spot: input.features.pressure_spot,
            book: input.features.pressure_book,
            futures: input.features.pressure_futures,
          },
        },
    anchor: input.anchor ?? null,
    v2Direction: technical?.trend?.side ?? null,
    v2Version: technical?.modelVersion ?? packet.evaluatedVersion ?? null,
    v2Reason: packet.reason ?? null,
    marketProbability: packet.quote ? (packet.quote.ask + packet.quote.bid) / 2 : null,
    valid: !reason,
    reason: reason ?? (model ? null : 'insufficient_training_history'),
    direction: null,
    probabilityUp: null,
    probabilityDown: null,
    calibrationStatus: 'unavailable',
    distribution: null,
  };
  if (reason || !model) return receipt;
  const reconstructed = model.origin === 'reconstructed';
  const features = reconstructed
    ? reconstructChart(packet.sample?.issue, decisionAt)
    : receipt.features;
  if (!features) return { ...receipt, reason: 'incompatible_archive_chart' };
  const forecast = predictProbability(model, features, decisionAt);
  if (
    !Number.isFinite(forecast.probabilityUp) ||
    forecast.probabilityUp < 0 ||
    forecast.probabilityUp > 1 ||
    forecast.probabilityDown !== 1 - forecast.probabilityUp ||
    forecast.direction !== (forecast.probabilityUp >= 0.5 ? 'UP' : 'DOWN')
  )
    throw new Error('Unusable probability forecast.');
  const distribution = reconstructed ? null : estimateDistribution(history, input);
  return {
    ...receipt,
    ...forecast,
    distribution,
    training: {
      ...(reconstructed ? { origin: model.origin, schema: reconstructedSchema } : {}),
      algorithm: model.algorithm,
      start: model.trainingStart,
      end: model.trainingEnd,
      count: model.trainingExamples,
      publishedAt: model.publishedAt,
    },
  };
};

export const createProductionCall = (packet, forecast, issuedAt) => {
  const { round, decisionAt } = packet;
  const { direction: side, anchor, evidence, distribution } = forecast;
  const paths = packet.technical?.pricePaths;
  const method = 'official_settlement_probability';
  const chartSide = { bullish: 'UP', bearish: 'DOWN' }[evidence.chartDirection];
  const agrees = chartSide === side;
  const technical = {
    ...packet.technical,
    schemaVersion: 'round-opening-technical-v3',
    modelVersion,
    roundKey: round.key,
    provenance: 'original-recording',
    decisionAt,
    anchor,
    series:
      anchor.construction === 'native-minutes'
        ? chartPriceSeries['coinbase-btc-usd']
        : openingTradeSeries,
    trend: {
      method,
      side,
      targetStartsAt: round.startsAt,
      targetExpiresAt: round.expiresAt,
      projectedThrough: round.expiresAt,
    },
    thesis: {
      outlook: side === 'UP' ? 'bullish' : 'bearish',
      reason: method,
      scenario: null,
      primaryPathId: null,
      supporting: chartSide ? ((agrees ? evidence.supporting : evidence.opposing) ?? []) : [],
      contradicting: chartSide ? ((agrees ? evidence.opposing : evidence.supporting) ?? []) : [],
    },
    marketRegime: packet.marketRegime,
    dataQuality: { anchorAgeMs: forecast.timing.observationAgeMs },
    artifactId: forecast.artifactId,
  };
  const decision = {
    schemaVersion: 'round-opening-decision-v3',
    modelVersion,
    roundKey: round.key,
    technicalDecisionAt: decisionAt,
    issuedAt,
    remainingMs: round.expiresAt - issuedAt,
    side,
    method,
    reason: method,
    reference: null,
    pathIssueId: paths?.id ?? null,
    primaryPathId: null,
    expectedSettlement: distribution?.closing?.mean ?? null,
    probability: side === 'UP' ? forecast.probabilityUp : forecast.probabilityDown,
    probabilityUp: forecast.probabilityUp,
    probabilityDown: forecast.probabilityDown,
    calibrationStatus: forecast.calibrationStatus,
    artifactId: forecast.artifactId,
  };
  return { technical, decision };
};
