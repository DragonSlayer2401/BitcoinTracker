import 'server-only';
import { predictContextModels } from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.utils';
import { predictExpandedModel } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/expandedModel.utils';
import { hasSide } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/predictionAgreement.utils';
import {
  explainEvent,
  explainPrediction,
} from '@/features/ForecastResearch/features/FeatureIntelligence/utils/predictionExplanation.utils';
import { eventFeatures } from '@/features/ForecastResearch/features/ContextualLearning/utils/contextEvents.utils';
import { predictProbability } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { settlementReview } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/settlementReview.utils';
import { getJournalTradeScore } from '../forecastJournal/forecastJournalPrices.repository';
import { digest } from '../probabilistic/receipts.repository';

const tradeHit = (row, side, prices) => {
  if (row.issuedAt >= row.startsAt) return row.execution?.[side]?.hit85 ?? null;
  const score = getJournalTradeScore(side, prices.get(row.startsAt));
  return score === 'pending' ? (row.execution?.[side]?.hit85 ?? null) : score === 'correct';
};

const contradictory = (row, direction) => {
  const side = direction === 'UP' ? 'bullish' : 'bearish';
  if (row.hypotheses) return row.hypotheses[side].contradicting;
  const opposite = side === 'bullish' ? 'bearish' : 'bullish';
  const evidence = row.evidence;
  return [
    ...new Set([
      ...(row.v2Direction && row.v2Direction !== direction
        ? ['V2 selected ' + row.v2Direction + '.']
        : []),
      ...(evidence?.chartDirection === side ? (evidence.opposing ?? []) : []),
      ...(evidence?.chartDirection === opposite ? (evidence.supporting ?? []) : []),
      ...(row.v2Direction === direction ? (row.contradictions ?? []) : []),
    ]),
  ];
};

export const contextId = (checkpoint, name) => 'context-' + checkpoint + '-' + name;
export const rulesId = (version) => 'v2-' + version;
export const predictionLabel = (kind, version, checkpoint, name) => {
  if (kind === 'rules') return 'V2 · ' + version;
  if (kind === 'context') return 'V3.1 · ' + checkpoint + ' · ' + name;
  return kind === 'archive' ? 'V3 · reconstructed' : 'V3 · native';
};

export const readPredictions = ({
  openings,
  context,
  artifacts,
  monitoring,
  prices,
  detailSince = 0,
  rulesHistory = [],
}) => {
  const calls = [];
  const timing = { explanationMs: 0, inferenceMs: 0, explained: 0 };
  const record = (row, forecast, kind, modelId, name) => {
    const rules = kind === 'rules';
    const contextual = kind === 'context';
    const artifactId = rules ? null : row.artifactId;
    const artifact = artifacts.get(artifactId)?.model;
    const version = rules ? row.v2Version : artifact.modelVersion;
    const { startsAt, issuedAt, decisionAt, regime, setup, maturity, v2Direction } = row;
    const checkpoint = row.checkpoint ?? null;
    const label = predictionLabel(kind, version, checkpoint, name);
    const { direction, probabilityUp = null } = forecast;
    const contradictions = rules ? row.contradictions : contradictory(row, direction);
    const features = kind === 'archive' ? { ...row.features, ...row.chart } : row.features;
    const outcome = (contextual ? row.direction : row.outcome) ?? null;
    const source = row.receiptHash ?? row.sourceHash;
    const id = digest(JSON.stringify([modelId, source, artifactId, issuedAt]));
    const call = {
      id,
      source,
      artifactId,
      version,
      checkpoint,
      name,
      kind,
      modelId,
      label,
      startsAt,
      issuedAt,
      decisionAt,
      direction,
      probabilityUp,
      outcome,
      regime,
      setup,
      maturity,
      v2Direction: rules
        ? null
        : contextual
          ? row.v2?.issuedAt <= decisionAt
            ? row.v2.direction
            : null
          : v2Direction,
      events: row.eventEstimates,
      marketProbability: row.marketProbability,
      evidence: row.evidence && {
        chartDirection: row.evidence.chartDirection,
        primaryPath: row.evidence.primaryPath,
        hypothesis: row.evidence.hypothesis,
      },
      contradictions,
      features,
      explanation: null,
    };
    if (!rules) {
      const fit = contextual ? artifact.checkpoints[checkpoint].models[name] : artifact;
      if (
        artifact.publishedAt > decisionAt ||
        (forecast.modelVersion && forecast.modelVersion !== version) ||
        (contextual && forecast.publishedAt !== artifact.publishedAt) ||
        (kind === 'archive' && !row.chart)
      )
        throw new Error('Incorrect prediction artifact or incompatible input.');
      if (!contextual) {
        const begin = performance.now();
        const replay = predictProbability(fit, features, decisionAt);
        timing.inferenceMs += performance.now() - begin;
        if (replay.probabilityUp !== probabilityUp) throw new Error('Opening prediction mismatch.');
      }
      const at = performance.now();
      call.explanation = explainPrediction(fit, features, forecast, contradictions);
      timing.explanationMs += performance.now() - at;
      timing.explained++;
    }
    call.review = settlementReview(
      call,
      row,
      monitoring.get(startsAt),
      tradeHit(row, direction, prices),
    );
    calls.push(call);
  };
  for (const row of rulesHistory)
    if (hasSide(row.v2Direction))
      record(row, { direction: row.v2Direction }, 'rules', rulesId(row.v2Version));
  for (const row of openings) {
    if (!row.valid || !row.snapshot) continue;
    if (hasSide(row.v2Direction))
      record(row, { direction: row.v2Direction }, 'rules', rulesId(row.v2Version));
    if (!hasSide(row.direction)) continue;
    const kind = artifacts.get(row.artifactId)?.kind;
    if (!['archive', 'v3'].includes(kind)) throw new Error('Missing V3 artifact.');
    record(row, row, kind, kind);
  }
  for (const row of context) {
    if (
      !row.valid ||
      row.provenance !== 'prospective' ||
      !row.artifactId ||
      row.startsAt < detailSince
    )
      continue;
    const artifact = artifacts.get(row.artifactId)?.model;
    const at = performance.now();
    const replay = predictContextModels(artifact, row);
    const expanded = artifact?.checkpoints[row.checkpoint]?.models.expanded;
    if (expanded) replay.expanded = predictExpandedModel(expanded, row.features);
    timing.inferenceMs += performance.now() - at;
    const eventEstimates = Object.entries(row.predictions.events ?? {}).map(([name, forecast]) => {
      if (
        replay.events?.[name]?.probability !== forecast.probability ||
        forecast.publishedAt !== artifact.publishedAt ||
        forecast.modelVersion !== artifact.modelVersion
      )
        throw new Error('Event model mismatch.');
      const fit = artifact.checkpoints[row.checkpoint].events[name];
      const inputs = eventFeatures(row, name);
      return {
        name,
        base: explainEvent(fit.base, inputs, forecast.baselineProbability),
        ridge: explainEvent(fit.ridge, inputs, forecast.probability),
      };
    });
    const observation = eventEstimates.length ? { ...row, eventEstimates } : row;
    for (const [name, forecast] of Object.entries(row.predictions)) {
      if (name === 'events') continue;
      if (replay[name]?.probabilityUp !== forecast.probabilityUp || !hasSide(forecast.direction))
        throw new Error('Checkpoint prediction mismatch.');
      record(observation, forecast, 'context', contextId(row.checkpoint, name), name);
    }
  }
  return { calls, timing };
};
