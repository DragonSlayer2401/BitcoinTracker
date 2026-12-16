const clamp = (value) => Math.max(0, Math.min(1, value));
const scaled = (value, low, high) => clamp((value - low) / (high - low));
const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const isDirectional = (regime) => regime === 'bullish' || regime === 'bearish';

// Levels come from an earlier part of the window. Count separate visits followed
// by closes back inside, never the number of consecutive minutes spent at an edge.
const readRange = (bars, tolerance) => {
  const seed = bars.slice(0, Math.floor(bars.length / 2));
  const support = Math.min(...seed.map((bar) => bar.low));
  const resistance = Math.max(...seed.map((bar) => bar.high));
  if (!(resistance - support > 2 * tolerance)) return null;
  // The two seed extremes are the first visits. Require a separate, later
  // rejection at each level before treating this as an established range.
  let lowTests = 1,
    highTests = 1;
  let atLow = seed.at(-1).low <= support + tolerance;
  let atHigh = seed.at(-1).high >= resistance - tolerance;
  for (const bar of bars.slice(seed.length)) {
    if (bar.close < support - tolerance || bar.close > resistance + tolerance) return null;
    const low = bar.low <= support + tolerance,
      high = bar.high >= resistance - tolerance;
    if (low && high) return null;
    if (low && !atLow) lowTests++;
    if (high && !atHigh) highTests++;
    atLow = low;
    atHigh = high;
  }
  if (atLow && bars.at(-1).close <= support + tolerance) lowTests--;
  if (atHigh && bars.at(-1).close >= resistance - tolerance) highTests--;
  return lowTests >= 2 && highTests >= 2 ? { support, resistance, lowTests, highTests } : null;
};

const getReversals = (bars) => {
  let previous = 0,
    count = 0;
  for (let index = 1; index < bars.length; index++) {
    const sign = Math.sign(bars[index].close - bars[index - 1].close);
    if (!sign) continue;
    if (previous && previous !== sign) count++;
    previous = sign;
  }
  return count / (bars.length - 2);
};

const getVolatility = (percentile, previous, config) => {
  if (percentile === null) return null;
  const choices = ['low', 'normal', 'elevated', 'extreme'];
  const thresholds = [config.lowPercentile, config.elevatedPercentile, config.extremePercentile];
  const index = choices.indexOf(previous);
  for (let i = 0; i < thresholds.length; i++) {
    const margin = index > i ? config.volatilityHysteresis : 0;
    if (percentile < thresholds[i] - margin) return choices[i];
  }
  return 'extreme';
};

const delta = (value, prior) =>
  Number.isFinite(value) && Number.isFinite(prior) ? value - prior : null;
const relativeChange = (value, prior) => (prior > 0 && value !== null ? value / prior : null);

// One bounded composite for overlapping trend/noise measurements. DI and price
// determine alignment. ADX cannot establish direction and a lagging ADX cannot
// preserve a trend after the short path reverses.
export const classifyRegime = (readings, prior, bars, previous, config) => {
  const {
    erFast,
    erSlow,
    adx,
    plusDi,
    minusDi,
    chop,
    atr,
    atrPercentile,
    bandwidth,
    bandwidthPercentile,
  } = readings;
  const er = erFast === null ? null : 0.6 * erFast + 0.4 * erSlow;
  const trendComponents = [];
  if (er !== null) trendComponents.push(scaled(er, config.erLow / 2, config.erHigh + 0.1));
  if (chop !== null)
    trendComponents.push(1 - scaled(chop, config.chopLow - 10, config.chopHigh + 5));
  if (adx !== null) trendComponents.push(scaled(adx, config.adxLow - 5, config.adxHigh + 6));
  const strength = average(trendComponents);
  const last = bars.at(-1);
  const sign = Math.sign(last.close - bars.at(-1 - config.indicators.erFastPeriod).close);
  const aligned = sign !== 0 && (plusDi === null || sign === Math.sign(plusDi - minusDi));
  const direction = sign > 0 ? 'bullish' : 'bearish';
  const adxChange = delta(adx, prior?.adx);
  const erChange = delta(erFast, prior?.erFast);
  const chopChange = delta(chop, prior?.chop);
  const bandwidthChange = delta(bandwidth, prior?.bandwidth);
  const proposedVolatility = getVolatility(atrPercentile, previous?.volatility, config);
  const atrExpansion = relativeChange(readings.normalizedAtr, prior?.normalizedAtr);
  const widthExpansion = relativeChange(bandwidth, prior?.bandwidth);
  const sudden = atrExpansion >= config.suddenExpansion;
  const volatilityBars =
    previous?.proposedVolatility === proposedVolatility ? previous.volatilityBars + 1 : 1;
  const volatility =
    previous?.volatility &&
    volatilityBars < config.volatilityBars &&
    !(sudden && proposedVolatility === 'extreme')
      ? previous.volatility
      : proposedVolatility;
  const expansion =
    bandwidthPercentile === null
      ? null
      : bandwidthPercentile >= config.extremePercentile && bandwidthChange > 0
        ? 'abnormal'
        : widthExpansion >= config.bandwidthExpansion ||
            (bandwidthPercentile >= config.elevatedPercentile && bandwidthChange > 0)
          ? 'expanding'
          : bandwidthPercentile <= config.lowPercentile
            ? 'compressed'
            : 'steady';
  const expanding = expansion === 'expanding' || expansion === 'abnormal';
  const recent = bars.slice(-config.structurePeriod);
  const range = readRange(
    recent,
    config.levelToleranceAtr * (atr ?? average(recent.map((bar) => bar.high - bar.low))),
  );
  const reversals = getReversals(recent);
  const noise = clamp(0.8 * (1 - strength) + 0.2 * clamp(2 * reversals));
  const priorRegime = previous?.regime;
  const retaining = priorRegime === direction;
  const structuralTrend =
    (er === null || er >= (retaining ? config.erLow : config.erLow + 0.08)) &&
    (chop === null || chop < config.chopHigh);
  const breakout =
    aligned &&
    expanding &&
    erFast >= config.erHigh &&
    chopChange < 0 &&
    erChange > 0 &&
    (adxChange > 0 || sudden);
  const exhaustion =
    isDirectional(priorRegime) &&
    adxChange < -config.exhaustionAdxDrop &&
    (erChange < -config.exhaustionEfficiencyDrop || !retaining);
  let candidate = 'transitional';
  let confidence = clamp(1 - Math.abs(strength - 0.5));
  if (
    aligned &&
    structuralTrend &&
    !exhaustion &&
    (strength >= (retaining ? config.trendExit : config.trendEntry) || breakout)
  ) {
    candidate = direction;
    confidence = strength;
  } else if (
    range &&
    noise >= (priorRegime === 'ranging' ? config.noiseExit : config.noiseEntry - 0.1)
  ) {
    candidate = 'ranging';
    confidence = clamp((noise + Math.min(1, (range.lowTests + range.highTests) / 6)) / 2);
  } else if (
    !range &&
    noise >= (priorRegime === 'choppy' ? config.noiseExit : config.noiseEntry) &&
    reversals > config.minimumReversalRate
  ) {
    candidate = 'choppy';
    confidence = noise;
  }
  const pendingBars = previous?.pending === candidate ? previous.pendingBars + 1 : 1;
  const accelerated =
    breakout && sudden && volatility === 'extreme' && strength >= config.trendEntry;
  const required = candidate === 'transitional' ? config.exitBars : config.entryBars;
  const waiting = candidate !== priorRegime && pendingBars < required && !accelerated;
  const regime = waiting ? (priorRegime ?? 'transitional') : candidate;
  const changeReason = exhaustion
    ? 'Trend strength and directional efficiency are fading.'
    : isDirectional(regime)
      ? expanding
        ? 'Expansion is accompanied by sustained directional movement.'
        : 'Directional movement has become more efficient.'
      : regime === 'ranging'
        ? 'Price is repeatedly turning back at both edges of the range.'
        : regime === 'choppy'
          ? 'Frequent reversals lack consistent support and resistance.'
          : 'Directional and structural evidence no longer agree.';
  return {
    regime,
    confidence: waiting ? Math.min(0.45, confidence) : confidence,
    pending: waiting ? candidate : null,
    pendingBars: waiting ? pendingBars : 0,
    readings,
    volatility,
    proposedVolatility,
    volatilityBars,
    range,
    reversals,
    expansion,
    sudden,
    breakout,
    exhaustion,
    adxChange,
    bandwidthChange,
    erChange,
    chopChange,
    atrExpansion,
    changeReason,
    efficiency:
      er === null ? null : er >= config.erHigh ? 'high' : er <= config.erLow ? 'low' : 'mixed',
    choppiness:
      chop === null
        ? null
        : chop >= config.chopHigh
          ? 'high'
          : chop <= config.chopLow
            ? 'low'
            : 'mixed',
    trendStrength:
      strength >= config.trendEntry ? 'strong' : strength < config.trendExit ? 'weak' : 'moderate',
  };
};
