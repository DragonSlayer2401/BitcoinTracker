// These are candidate definitions for shadow research. Neither the sufficiency
// floor nor a validation score authorizes a change to the opening model.
export const TRAINING_POLICY = Object.freeze({
  version: 'opening-learning-v3.2',
  initialRows: 192,
  blockRows: 96,
  maximumFolds: 3,
  rollingRows: 192,
  halfLifeMs: 2 * 24 * 60 * 60_000,
  minimumClassCount: 12,
  ridge: 0.05,
  iterations: 40,
  trees: 20,
  treeDepth: 2,
  treeBins: 12,
  leafPenalty: 2,
  minimumLeaf: 12,
  shrinkage: 0.1,
});

export const BASELINE_FEATURES = Object.freeze([
  'momentum_return1',
  'momentum_return5',
  'momentum_return15',
  'volatility_realizedVolatility30',
  'trend_emaSpread',
  'efficiency_erSlow',
  'volume_relativeVolume5To30',
  'timing_observationAge',
  'timing_forecastLead',
]);
