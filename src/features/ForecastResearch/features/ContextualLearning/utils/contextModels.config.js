export const contextModelVersion = 'bitcoin-contextual-v3.1';
export const contextFeatureSchemaVersion = 'context-features-v1.1';
export const contextCheckpoints = Object.freeze([
  'T-60',
  'T-30',
  'T-15',
  'T-5',
  'T',
  'target',
  'T+5',
  'T+15',
  'T+30',
]);

// An explicit feature list prevents newly attached observation metadata,
// settlement labels and the output of another model from becoming inputs.
export const CONTEXT_FAMILIES = Object.freeze({
  C: ['legProgress', 'trendAge', 'correctionDepth', 'trendEfficiency'],
  D: ['structuralRisk', 'boundaryResponse', 'breakAcceptance', 'opposingVelocity'],
  E: ['higherPersistence', 'frameTransition', 'shortImpulse', 'frameCompression'],
  F: [
    'objectiveBalance',
    'targetDistance',
    'openingOfficialDistance',
    'openingProxyDistance',
    'invalidationBalance',
    'velocityBudget',
    'caseConflict',
  ],
  H: ['rawReturn', 'rawDrift', 'rawVolatility', 'rawVolumeChange'],
  pressure: ['spotResponse', 'absorptionRisk', 'futuresDivergence'],
  analog: ['analogUp', 'analogContinuation', 'analogReversal'],
});
export const COMBINED_FAMILIES = Object.freeze(['C', 'D', 'E', 'F']);
export const CONTEXT_MODELS = Object.freeze([
  ...COMBINED_FAMILIES,
  'G',
  'H',
  'base',
  'boosted',
  'pressure',
  'analog',
]);
