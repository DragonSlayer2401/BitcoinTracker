import { getBarTrueRange } from '../../../TechnicalForecast/utils/zoneGeometry.utils';

export const ratio = (value, base) =>
  Number.isFinite(value) && Number.isFinite(base) && base > 0 && Number.isFinite(value / base)
    ? value / base || 0
    : null;

export const change = (value, base) =>
  Number.isFinite(value) && Number.isFinite(base) ? value - base : null;

export const mean = (values) =>
  values.length && values.every(Number.isFinite)
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;

export const rangeMean = (bars) =>
  mean(bars.map((bar, i) => getBarTrueRange(bar, bars[i - 1]?.close)));

export const measureMovement = (bars, from = bars[0]?.open) => {
  if (!bars.length) return {};
  const move = bars.at(-1).close - from;
  const durationSeconds = (bars.at(-1).endAt - bars[0].startAt) / 1000;
  let travel = 0;
  let balance = 0;
  let reversals = 0;
  let overlap = 0;
  let priorDirection = 0;
  let wickAbove = 0;
  let wickBelow = 0;
  let body = 0;
  let range = 0;
  for (const [index, bar] of bars.entries()) {
    const previous = bars[index - 1];
    const step = bar.close - (previous?.close ?? from);
    const direction = Math.sign(step);
    travel += Math.abs(step);
    balance += direction;
    if (priorDirection * direction < 0) reversals++;
    priorDirection = direction || priorDirection;
    if (previous) {
      const intersection = Math.min(previous.high, bar.high) - Math.max(previous.low, bar.low);
      const span = Math.max(previous.high, bar.high) - Math.min(previous.low, bar.low);
      overlap += span ? Math.max(0, intersection) / span : 1;
    }
    wickAbove += bar.high - Math.max(bar.open, bar.close);
    wickBelow += Math.min(bar.open, bar.close) - bar.low;
    body += Math.abs(bar.open - bar.close);
    range += getBarTrueRange(bar, previous?.close ?? from);
  }
  const volume = mean(bars.map((bar) => bar.volume));
  return {
    move,
    durationSeconds,
    velocity: move / durationSeconds,
    travel,
    efficiency: travel ? Math.abs(move) / travel : 0,
    persistence: balance / bars.length,
    reversalFrequency: ratio(reversals, bars.length - 1),
    overlap: ratio(overlap, bars.length - 1),
    upperWick: ratio(wickAbove, range),
    lowerWick: ratio(wickBelow, range),
    body: body / bars.length,
    range: range / bars.length,
    volume,
    pricePerVolume: volume > 0 ? move / (volume * bars.length) : null,
  };
};

// Compare disjoint, equally sized windows. A changing number of samples cannot
// by itself create acceleration. A zero-volatility baseline has no finite ratio.
export const measureTransition = (bars) => {
  const count = Math.min(5, Math.floor(bars.length / 2));
  if (count < 2) return {};
  const start = bars.length - count * 2;
  const prior = measureMovement(bars.slice(start, -count), bars[start - 1]?.close);
  const recent = measureMovement(bars.slice(-count), bars.at(-count - 1).close);
  const volatilityRatio = ratio(recent.range, prior.range);
  const baseline = rangeMean(bars.slice(-30, -count));
  let compressionBars = 0;
  for (let i = bars.length - 1; i >= 0 && baseline > 0; i--) {
    if (getBarTrueRange(bars[i], bars[i - 1]?.close) > (baseline * 2) / 3) break;
    compressionBars++;
  }
  return {
    recent,
    prior,
    acceleration: (recent.velocity - prior.velocity) / recent.durationSeconds,
    efficiencyChange: recent.efficiency - prior.efficiency,
    persistenceChange: recent.persistence - prior.persistence,
    reversalChange: recent.reversalFrequency - prior.reversalFrequency,
    bodyExpansion: ratio(recent.body, prior.body),
    volumeRatio: ratio(recent.volume, prior.volume),
    volatilityRatio,
    expansion: prior.range ? volatilityRatio >= 1.5 : recent.range > 0,
    compression: volatilityRatio === null ? null : volatilityRatio <= 2 / 3,
    compressionSeconds: baseline > 0 ? (compressionBars * recent.durationSeconds) / count : null,
  };
};
