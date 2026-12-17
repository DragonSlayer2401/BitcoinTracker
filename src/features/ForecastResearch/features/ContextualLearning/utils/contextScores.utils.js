import { validContextTiming } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import {
  nextRoundLeadMs,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils';
import { groupMetrics, hasSide } from '../../ProbabilisticLearning/utils/predictionAgreement.utils';
import {
  isProbability,
  mean,
  scoreProbabilities,
} from '../../ProbabilisticLearning/utils/probabilityScores.utils';
import { contextFeatureSchemaVersion, contextModelVersion } from './contextModels.config';
import { knownOutcome } from './contextRows.utils';

// Each control keeps its original issuance clock and its own entry and trade
// window. Later checkpoint prices cannot repair missing V2 or V3 execution.
export const readContextCall = (row, name, asOf) => {
  const { startsAt, expiresAt } = row;
  const control = name === 'A' || name === 'B';
  const forecast = control ? (name === 'A' ? row.v2 : row.v3) : row.predictions?.[name];
  if (!hasSide(forecast?.direction) || expiresAt !== startsAt + openingRoundDurationMs) return null;
  const { direction, modelVersion } = forecast;
  const { issuedAt, execution } = control ? forecast : row;
  if (!Number.isSafeInteger(issuedAt) || issuedAt > asOf) return null;
  if (control) {
    if (issuedAt < startsAt - nextRoundLeadMs || issuedAt >= startsAt) return null;
  } else if (
    !validContextTiming(row) ||
    row.valid === false ||
    modelVersion !== contextModelVersion ||
    row.featureSchemaVersion !== contextFeatureSchemaVersion ||
    !Number.isSafeInteger(forecast.publishedAt) ||
    forecast.publishedAt <= 0 ||
    forecast.publishedAt > row.decisionAt
  )
    return null;
  const probabilityUp = name === 'A' ? null : forecast.probabilityUp;
  if (
    name !== 'A' &&
    (!isProbability(probabilityUp) || probabilityUp >= 0.5 !== (direction === 'UP'))
  )
    return null;
  const outcome = knownOutcome(row, asOf);
  const trade = execution?.[direction];
  const entryPrice = isProbability(trade?.entryPrice) ? trade.entryPrice : null;
  return {
    startsAt,
    issuedAt,
    outcome,
    settledAt: row.settledAt,
    direction,
    probabilityUp,
    modelVersion: modelVersion ?? 'unknown',
    artifactId: control ? forecast.artifactId : row.artifactId,
    leadMs: startsAt - issuedAt,
    remainingMs: expiresAt - issuedAt,
    hit85: typeof trade?.hit85 === 'boolean' ? Number(trade.hit85) : null,
    entryPrice,
    net: outcome && entryPrice !== null && Number.isFinite(trade?.net) ? trade.net : null,
    regime: row.regime,
    maturity: row.maturity,
    setup: row.setup,
    transition: row.transition,
    conflict: row.conflict,
  };
};

const accuracy = (calls) => {
  const scored = calls.filter((call) => call.outcome);
  return getAccuracyScore(
    scored.filter((call) => call.direction === call.outcome).length,
    scored.length,
  );
};

export const scoreContextCalls = (calls, scheduled) => {
  const scores = scoreProbabilities(calls);
  const values = (key) => calls.map((row) => row[key]).filter(Number.isFinite);
  const hits = values('hit85');
  const entries = values('entryPrice');
  const returns = values('net');
  const breakdown = (key) => groupMetrics(calls, (row) => row[key] ?? 'unknown', accuracy);
  return {
    ...scores,
    ...accuracy(calls),
    calibration: scores.calibration.filter((bin) => bin.scored),
    issued: calls.length,
    coverage: scheduled ? calls.length / scheduled : null,
    upRate: mean(calls.map((row) => Number(row.direction === 'UP'))),
    leadMs: mean(values('leadMs')),
    remainingMs: mean(values('remainingMs')),
    hit85: mean(hits),
    hit85Count: hits.length,
    entryPrice: mean(entries),
    entryCount: entries.length,
    net: mean(returns),
    netCount: returns.length,
    totalNet: returns.length ? returns.reduce((sum, value) => sum + value, 0) : null,
    byRegime: breakdown('regime'),
    byMaturity: breakdown('maturity'),
    bySetup: breakdown('setup'),
    byConflict: breakdown('conflict'),
    byTransition: breakdown('transition'),
    byVersion: breakdown('modelVersion'),
    artifactCount: new Set(calls.map((row) => row.artifactId).filter(Boolean)).size,
  };
};
