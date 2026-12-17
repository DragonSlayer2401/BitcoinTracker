// Test a direction already supplied by chart geometry or price structure.
// Only closed bars from that chart enter the volume-weighted price estimate.
export const candleVwap = (bars) => {
  const recent = bars.slice(-5);
  if (
    recent.length < 5 ||
    recent[0].volumeUnit == null ||
    recent.some(
      (bar) =>
        bar.volumeUnit !== recent[0].volumeUnit || !Number.isFinite(bar.volume) || bar.volume < 0,
    )
  )
    return null;
  const largest = Math.max(...recent.map((bar) => bar.volume));
  if (!largest) return null;
  const total = recent.reduce((sum, bar) => sum + bar.volume / largest, 0);
  const price = recent.reduce(
    (sum, bar) =>
      sum + (bar.high / 3 + bar.low / 3 + bar.close / 3) * (bar.volume / largest / total),
    0,
  );
  return Number.isFinite(price) ? price : null;
};

const signed = (value, scale = 1) =>
  Number.isFinite(value) && Math.abs(value) > 32 * Number.EPSILON * Math.max(1, scale)
    ? Math.sign(value)
    : 0;

const chartBands = (bars, bandwidth) => {
  if (bars.length < 20 || !Number.isFinite(bandwidth)) return null;
  const center = bars
    .slice(-20)
    .reduce((mean, bar, index) => mean + (bar.close - mean) / (index + 1), 0);
  const width = center * (bandwidth / 2);
  const position = width > 0 ? (bars.at(-1).close - center) / width : null;
  const lower = center - width;
  const upper = center + width;
  return [lower, upper].every(Number.isFinite)
    ? { center, lower, upper, position: Number.isFinite(position) ? position : null }
    : null;
};

export const assessChartConfirmation = (bars, indicators, side, regime, captureSignals = false) => {
  const { features, divergences } = indicators;
  const feature = (name) => features[name]?.value ?? null;
  const sign = side === 'bullish' ? 1 : side === 'bearish' ? -1 : 0;
  const close = bars.at(-1)?.close;
  const histogram = feature('histogram');
  const change = features.histogram?.change;
  const trend = signed(feature('emaSpread'), close);
  const momentum = signed(histogram, close);
  const histogramSlope = signed(change, close);
  const emaSlope = signed(features.ema9.change, close);
  const emaAcceleration = signed(features.ema9.acceleration, close);
  const rsiSlope = signed(features.rsi.change, 100);
  const aoSlope = signed(features.awesomeOscillator.change, close);
  const kstSlope = signed(features.kst.change);
  const oscillatorSlope = aoSlope === kstSlope ? aoSlope : 0;
  const bandwidth = features.bollingerBandwidth;
  const bands = chartBands(bars, bandwidth.value);
  const range = feature('atr') ?? regime?.measurements?.recent.meanTrueRange;
  const recentTravel = regime?.measurements?.recent.move / range;
  const recentMoveInRanges = Number.isFinite(recentTravel) ? recentTravel : null;
  const progress = signed(recentMoveInRanges);
  const dmi = signed(feature('diSpread'), 100);
  const adx = feature('adx');
  const rsi = feature('rsi');
  const relativeVolume = feature('relativeVolume5To30');
  const obv = signed(features.obv?.change);
  const vwap = candleVwap(bars);
  const supporting = [];
  const contradicting = [];
  const signals = captureSignals ? [] : null;
  const record = (direction, description, key = null) => {
    if (!sign || !direction) return;
    (direction === sign ? supporting : contradicting).push(description);
    if (key && signals)
      signals.push({
        key,
        relevance: direction === sign ? 'supporting' : 'contradicting',
        description,
      });
  };
  record(
    trend,
    trend > 0 ? 'The 9-bar EMA is above the 21-bar EMA.' : 'The 9-bar EMA is below the 21-bar EMA.',
  );
  if (momentum && histogramSlope) {
    const widening = momentum === histogramSlope;
    const text = momentum > 0 ? 'positive' : 'negative';
    if (widening) record(momentum, 'The ' + text + ' MACD histogram is widening.', 'macd');
    else if (momentum === sign)
      record(-momentum, 'The ' + text + ' MACD histogram is fading.', 'macd');
    else if (sign) record(-momentum, 'Opposing MACD momentum is fading.', 'macd');
  }
  if (rsi !== null)
    record(
      signed(rsi - 50, 100),
      rsi > 50 ? 'RSI is above its midpoint.' : 'RSI is below its midpoint.',
    );
  const freshDivergences = divergences.filter(
    (divergence) => divergence.barsSinceConfirmation <= 2,
  );
  for (const divergence of freshDivergences) {
    record(
      divergence.direction === 'bullish' ? 1 : -1,
      'A ' +
        divergence.type +
        ' ' +
        divergence.direction +
        ' RSI divergence links confirmed pivots.',
      divergence.pivotId,
    );
  }
  const divergentPivot = freshDivergences.some((divergence) => divergence.direction !== side);
  if (rsiSlope && rsiSlope === emaSlope && emaSlope === emaAcceleration)
    record(
      emaSlope,
      emaSlope > 0
        ? 'RSI is rising as the short EMA rises and accelerates.'
        : 'RSI is falling as the short EMA falls and accelerates.',
    );
  if (oscillatorSlope)
    record(
      oscillatorSlope,
      oscillatorSlope > 0
        ? 'The Awesome Oscillator and KST are both rising.'
        : 'The Awesome Oscillator and KST are both falling.',
    );
  const bandExpansion = signed(bandwidth.change) > 0 && Math.abs(bands?.position ?? 0) >= 1;
  if (bandExpansion && progress === Math.sign(bands.position))
    record(progress, 'The recent leg reached the outer Bollinger band as bandwidth expanded.');
  const weakProgress = recentMoveInRanges !== null && Math.abs(recentMoveInRanges) < 0.5;
  const compression =
    bandwidth.percentile !== null &&
    bandwidth.percentile <= 0.25 &&
    signed(bandwidth.change) < 0 &&
    weakProgress;
  if (sign && compression)
    contradicting.push(
      'Bandwidth is contracting in its lower quartile with less than half a true range of progress.',
    );
  if (Number.isFinite(adx) && adx >= 25)
    record(
      dmi,
      dmi > 0
        ? 'Positive DI leads with ADX at or above 25.'
        : 'Negative DI leads with ADX at or above 25.',
    );
  if (vwap !== null)
    record(
      signed(close - vwap, close),
      close > vwap
        ? 'The close is above the five-bar volume-weighted typical price.'
        : 'The close is below the five-bar volume-weighted typical price.',
    );
  if (Number.isFinite(relativeVolume) && relativeVolume >= 1)
    record(
      obv,
      obv > 0
        ? 'OBV rose with five-bar volume at or above its 30-bar baseline.'
        : 'OBV fell with five-bar volume at or above its 30-bar baseline.',
      'volume',
    );
  // Weak or missing confirmation never invents an opposing forecast. A strengthening
  // opposite price trend qualifies a directional setup as contested.
  const opposingTrend = Boolean(
    sign &&
    dmi === -sign &&
    adx >= 25 &&
    momentum === -sign &&
    histogramSlope === -sign &&
    trend === -sign,
  );
  const momentumTurn =
    sign &&
    oscillatorSlope === sign &&
    rsiSlope === sign &&
    (emaAcceleration === sign || histogramSlope === sign);
  const momentumFailure =
    sign &&
    oscillatorSlope === -sign &&
    rsiSlope === -sign &&
    (emaAcceleration === -sign || histogramSlope === -sign);
  const volumeAgainst =
    sign &&
    relativeVolume >= 1 &&
    obv === -sign &&
    vwap !== null &&
    signed(close - vwap, close) === -sign;
  // These describe confirmation of a pre-existing thesis. A collection of
  // oscillator readings alone cannot satisfy their price/structure prerequisite.
  const followsThrough = Boolean(
    sign &&
    ((progress === sign &&
      ((trend === sign && momentum === sign) ||
        (dmi === sign && adx >= 25) ||
        (bandExpansion && signed(bands?.position) === sign) ||
        (relativeVolume >= 1 &&
          obv === sign &&
          vwap !== null &&
          signed(close - vwap, close) === sign))) ||
      (momentumTurn && freshDivergences.some((divergence) => divergence.direction === side))),
  );
  const weakens = Boolean(
    sign &&
    (divergentPivot ||
      momentumFailure ||
      volumeAgainst ||
      compression ||
      (progress === -sign && Math.abs(recentMoveInRanges) >= 1 && emaSlope === -sign)),
  );
  return {
    signals,
    supporting,
    contradicting,
    opposingTrend,
    followsThrough,
    weakens,
    measurements: {
      rsi,
      rsiChange: features.rsi.change,
      emaSpread: feature('emaSpread'),
      ema9Change: features.ema9.change,
      ema9Acceleration: features.ema9.acceleration,
      awesomeOscillatorChange: features.awesomeOscillator.change,
      kstChange: features.kst.change,
      macdHistogram: histogram,
      macdHistogramChange: change ?? null,
      diSpread: feature('diSpread'),
      adx,
      bollingerBands: bands,
      bollingerBandwidth: bandwidth.value,
      bollingerBandwidthChange: bandwidth.change,
      recentMoveInTrueRanges: recentMoveInRanges,
      relativeVolume5To30: relativeVolume,
      obvChange: features.obv?.change ?? null,
      candleVwap: vwap,
      vwapBasis: vwap === null ? null : 'five-bar-HLC3-volume-weighted',
    },
  };
};
