// Distances are in trailing ATR units unless a local range fraction is specified.
export const ZONE_DETECTION = Object.freeze({
  atrBars: 14,
  minimumBars: 3,
  maximumWidthAtr: 0.45,
  maximumRangeFraction: 0.12,
  minimumPivotReactionAtr: 0.4,
  minimumRejectionAtr: 0.25,
  acceptanceAtr: 0.15,
  maximumUnrespectedBreaks: 3,
  dominancePoints: 18,
});

// Relative heuristic evidence weights for the forecast. These are not fitted probabilities.
export const ZONE_PREDICTION = Object.freeze({
  provisionalWeight: 0.4,
  contestedProximityAtr: 0.25,
  minimumReversalWeight: 0.35,
});
