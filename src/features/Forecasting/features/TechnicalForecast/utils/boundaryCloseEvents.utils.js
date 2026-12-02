/** The frozen zone already includes the detector's volatility tolerance. First break and
 * reclaim follow the Phase B outside-close rule. A second consecutive outside close
 * measures persistence separately. Each bar closes on the boundary's own UTC grid. */
export const getBoundaryCloseEvents = (anchor, boundary, bars) => {
  const resistance = boundary.role === 'resistance';
  const edge = resistance ? boundary.upper : boundary.lower;
  const distance = (price) => (resistance ? price - edge : edge - price);
  let previouslyBeyond = distance(anchor) > 0;
  let activeBreak = false;
  let firstCloseBeyondMs = null;
  let rejectionMs = null;
  let closingBreakMs = null;
  let sustainedBreakMs = null;
  let reclaimMs = null;
  let heldRetestMs = null;
  let failedBreakDurationMs = null;
  let activeSince = null;
  let maxCloseDisplacement = 0;
  for (const bar of bars) {
    const displacement = distance(bar.close);
    maxCloseDisplacement = Math.max(maxCloseDisplacement, displacement);
    const beyond = displacement > 0;
    const overlaps = bar.low <= boundary.upper && bar.high >= boundary.lower;
    const rejected = resistance ? bar.close < boundary.lower : bar.close > boundary.upper;
    if (!previouslyBeyond && overlaps && rejected) rejectionMs ??= bar.endMs;
    if (beyond) {
      firstCloseBeyondMs ??= bar.endMs;
      if (!previouslyBeyond) {
        activeBreak = true;
        activeSince = bar.endMs;
        closingBreakMs ??= bar.endMs;
      } else if (activeBreak) {
        sustainedBreakMs ??= bar.endMs;
        if (distance(bar.open) > 0 && bar.low <= boundary.upper && bar.high >= boundary.lower)
          heldRetestMs ??= bar.endMs;
      }
    } else if (activeBreak) {
      reclaimMs ??= bar.endMs;
      failedBreakDurationMs ??= bar.endMs - activeSince;
      activeBreak = false;
    }
    previouslyBeyond = beyond;
  }
  return {
    eligibleCloses: bars.length,
    firstCloseBeyondMs,
    rejectionMs,
    closingBreakMs,
    sustainedBreakMs,
    reclaimMs,
    heldRetestMs,
    failedBreakDurationMs,
    maxCloseDisplacement,
    maxCloseDisplacementAtr:
      Number.isFinite(boundary.atr) && boundary.atr > 0
        ? maxCloseDisplacement / boundary.atr
        : null,
  };
};

export const isKnownBoundary = (boundary, decisionAt) =>
  typeof boundary?.id === 'string' &&
  boundary.id.length > 0 &&
  Number.isSafeInteger(boundary.version) &&
  boundary.version > 0 &&
  ['support', 'resistance'].includes(boundary.role) &&
  Number.isFinite(boundary.lower) &&
  boundary.lower > 0 &&
  Number.isFinite(boundary.upper) &&
  boundary.upper >= boundary.lower &&
  Number.isSafeInteger(boundary.intervalSeconds) &&
  boundary.intervalSeconds > 0 &&
  Number.isSafeInteger(boundary.availableAt) &&
  boundary.availableAt > 0 &&
  boundary.availableAt <= decisionAt;
