// @ts-check
const directionOf = (value, center, scale) => {
  if (!Number.isFinite(value)) return null;
  const difference = value - center;
  if (Math.abs(difference) <= 16 * Number.EPSILON * scale) return 'neutral';
  return difference > 0 ? 'bullish' : 'bearish';
};

const selectWindow = (windows, intervalSeconds) =>
  Object.keys(windows)
    .map(Number)
    .findLast((seconds) => seconds <= intervalSeconds) ?? null;

/** Build one set of evidence references per timeframe. Multiple hypotheses can
 * cite it without treating correlated features or overlapping windows as votes. */
export const collectConfirmationEvidence = (frame, indicators, pressure, parent) => {
  const { intervalSeconds } = frame;
  const { features, divergences } = indicators;
  const priceScale = frame.regime?.close ?? 1;
  const cues = [];
  const add = (family, key, direction, details = {}) => {
    if (direction !== null)
      cues.push({
        id: family + '.' + key,
        family,
        key,
        direction,
        quality: 'verified',
        ...details,
      });
  };
  for (const [key, center, scale] of [
    ['emaSpread', 0, priceScale],
    ['histogram', 0, priceScale],
    ['awesomeOscillator', 0, priceScale],
    ['kst', 0, Math.max(1, Math.abs(features.kst.value ?? 0))],
    ['diSpread', 0, 100],
    ['rsi', 50, 100],
  ]) {
    add('momentum', key, directionOf(features[key].value, center, scale));
  }
  // Loss of bullish momentum can weaken a bullish hypothesis without supporting
  // a bearish one. The analogous rule applies to loss of bearish momentum.
  const fading = indicators.momentum.histogramExhaustion;
  if (
    fading?.endsWith('-fading') &&
    directionOf(features.histogram.change, 0, priceScale) !== 'neutral' &&
    directionOf(features.histogram.value, 0, priceScale) !== 'neutral'
  )
    add('momentum', 'histogramExhaustion', fading.startsWith('bullish') ? 'bullish' : 'bearish', {
      effect: 'weakens',
    });
  for (const divergence of divergences) {
    if (divergence.barsSinceConfirmation <= 2)
      add('momentum', 'rsiDivergence.' + divergence.kind, divergence.direction, {
        pivotId: divergence.pivotId,
        availableAt: divergence.availableAt,
      });
  }
  const relativeVolume = features.relativeVolume5To30.value;
  if (relativeVolume !== null && features.obv.change !== null) {
    if (relativeVolume < 1) add('volume', 'belowBaselineVolume', 'neutral');
    else
      add(
        'volume',
        'obvChange',
        directionOf(features.obv.change, 0, Math.abs(features.obv.change)),
      );
  }
  const spot = pressure.venues['coinbase-btc-usd'];
  const selectedSeconds = selectWindow(spot.windows, intervalSeconds);
  const vwapSeconds = selectWindow(spot.vwap, intervalSeconds);
  for (const cue of pressure.cues) {
    if (cue.seconds !== (cue.family === 'vwap' ? vwapSeconds : selectedSeconds)) continue;
    const family =
      cue.family === 'cross-venue'
        ? 'crossVenue'
        : cue.sourceId === 'coinbase-btc-usd'
          ? 'spot'
          : 'futures';
    add(family, cue.family + '.' + cue.metric, cue.direction, {
      sourceId: cue.sourceId,
      seconds: cue.seconds,
      quality: cue.quality,
    });
  }
  if (parent)
    add('timeframe', 'parentRegime', parent.higher.direction, {
      intervalSeconds: parent.higher.intervalSeconds,
      availableAt: parent.higher.availableAt,
    });
  return {
    intervalSeconds,
    pressureSeconds: selectedSeconds,
    vwapSeconds,
    chartCoverage: {
      status: frame.status,
      reason: frame.reason,
      historyBoundary: frame.historyBoundary,
      availableAt: frame.availableAt,
      endAt: frame.endAt,
      awaitingPublication: frame.awaitingPublication,
    },
    cues,
  };
};

const families = ['momentum', 'volume', 'spot', 'futures', 'crossVenue', 'timeframe'];
const isDirectional = (bias) => bias === 'bullish' || bias === 'bearish';

/** A descriptive confirmation policy with a directional chart hypothesis as its
 * prerequisite. Only independently eligible measurements can change its status. */
export const assessConfirmation = (bias, closed, evidence) => {
  const supporters = [];
  const contradictions = [];
  const alignment = {};
  let corroborated = false;
  for (const family of families) {
    const relations = new Set();
    for (const cue of evidence.cues.filter((entry) => entry.family === family)) {
      if (!isDirectional(bias) || closed) continue;
      const matches = cue.direction === bias;
      if (!isDirectional(cue.direction) || (cue.effect === 'weakens' && !matches)) {
        relations.add('neutral');
        continue;
      }
      const supports = matches && cue.effect !== 'weakens';
      relations.add(supports ? 'supporting' : 'contradicting');
      // Event-only futures samples and cross-venue comparisons remain inspectable.
      // Neither can manufacture confirmation or a veto from incomplete coverage.
      if (cue.quality !== 'verified' || family === 'crossVenue') continue;
      if (supports) {
        supporters.push(cue.id);
        if (family !== 'timeframe') corroborated = true;
      } else contradictions.push(cue.id);
    }
    alignment[family] =
      closed || !isDirectional(bias)
        ? 'inapplicable'
        : relations.has('supporting') && relations.has('contradicting')
          ? 'mixed'
          : relations.has('contradicting')
            ? 'contradicting'
            : relations.has('supporting')
              ? 'supporting'
              : relations.has('neutral')
                ? 'neutral'
                : 'unavailable';
  }
  const status = closed
    ? 'closed'
    : !isDirectional(bias)
      ? 'directionless'
      : contradictions.length
        ? 'abstained'
        : corroborated
          ? 'corroborated'
          : 'unconfirmed';
  return { status, supporters, contradictions, alignment };
};
