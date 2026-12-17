import {
  contextFeatureSchemaVersion,
  contextModelVersion,
} from '../../../utils/contextModels.config';

const start = Date.UTC(2025, 0, 1);
const minute = 60_000;
export const publication = start + 9 * 24 * 60 * minute;
export const testPrediction = (probabilityUp) => ({
  modelVersion: contextModelVersion,
  probabilityUp,
  probabilityDown: 1 - probabilityUp,
  publishedAt: start - minute * 2,
  direction: probabilityUp >= 0.5 ? 'UP' : 'DOWN',
});

export const contextRow = (i, checkpoint = 'T-60', offsetSeconds = -60) => {
  const startsAt = start + i * 15 * minute;
  const decisionAt = startsAt + offsetSeconds * 1000;
  const sign = i % 2 ? 1 : -1;
  const direction = sign > 0 ? 'UP' : 'DOWN';
  return {
    featureSchemaVersion: contextFeatureSchemaVersion,
    studyStartsAt: start,
    startsAt,
    expiresAt: startsAt + 15 * minute,
    decisionAt,
    issuedAt: decisionAt + 50,
    settledAt: startsAt + 16 * minute,
    checkpoint,
    provenance: 'prospective',
    direction,
    features: {
      momentum_return1: Math.cos(i),
      momentum_return5: Math.sin(i),
      trend_emaSpread: i % 3 ? i / 10000 : null,
      legProgress: sign,
      trendAge: Math.cos(i * 3),
      correctionDepth: i % 4,
      trendEfficiency: i % 7,
      structuralRisk: Math.sin(i * 4),
      boundaryResponse: i % 6,
      breakAcceptance: i % 3,
      opposingVelocity: i % 7,
      higherPersistence: Math.cos(i),
      shortImpulse: i % 5,
      frameTransition: i % 8,
      frameCompression: i % 3,
      objectiveBalance: i % 9,
      targetDistance: null,
      invalidationBalance: i % 6,
      velocityBudget: Math.cos(i),
      rawReturn: Math.cos(i * 2),
      rawDrift: Math.cos(i * 5),
      rawVolatility: i % 3,
      rawVolumeChange: Math.sin(i),
      spotResponse: i % 13,
      absorptionRisk: i % 17,
      futuresDivergence: i % 5,
      analogUp: (i % 23) / 23,
      analogContinuation: (i % 19) / 19,
      analogReversal: (i % 13) / 13,
      futureDirection: sign,
    },
    regime: 'trend',
    maturity: 'established',
    setup: 'continuation',
    transition: 'range',
    conflict: false,
    v2: { modelVersion: 'v2', direction: 'DOWN', issuedAt: startsAt - 50_000 },
    v3: { modelVersion: 'v3', direction: 'UP', probabilityUp: 0.55, issuedAt: startsAt - 50_000 },
  };
};

export const observations = (n) => Array.from({ length: n }, (_, i) => contextRow(i));
