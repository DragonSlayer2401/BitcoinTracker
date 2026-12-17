import { analyzeStructureSwings } from '../../../TechnicalForecast/utils/structureSwings.utils';
import { getZoneScale } from '../../../TechnicalForecast/utils/zoneGeometry.utils';
import { analyzeBoundary } from './boundaryContext.utils';
import { analyzeLifecycle } from './trendLifecycle.utils';
import { measureMovement, measureTransition, ratio } from './movementQuality.utils';
import { readPressureResponse } from './pressureResponse.utils';

// The parent already verifies provenance. Never bridge a missing bar or use a
// later publication, including when inspecting immutable historical packets.
const readSeries = (input, seconds, cutoff) => {
  const width = seconds * 1000;
  if (!Array.isArray(input) || !Number.isSafeInteger(cutoff)) return [];
  const end = input.findLastIndex((bar) => bar?.endAt <= cutoff && bar.availableAt <= cutoff);
  if (end < 0 || cutoff - input[end].endAt >= width + (seconds < 60 ? 10000 : 30000)) return [];
  let first = end + 1;
  const limit = seconds === 60 ? 780 : 120;
  for (let i = end; i >= 0 && end - i < limit; i--) {
    const bar = input[i];
    if (
      !bar ||
      bar.endAt !== bar.startAt + width ||
      !Number.isSafeInteger(bar.startAt) ||
      !Number.isSafeInteger(bar.availableAt) ||
      bar.availableAt < bar.endAt ||
      bar.availableAt > cutoff ||
      (i < end && bar.endAt !== input[i + 1].startAt) ||
      ![bar.open, bar.high, bar.low, bar.close].every(
        (value) => Number.isFinite(value) && value > 0,
      ) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close)
    )
      break;
    first = i;
  }
  return input.slice(first, end + 1);
};

const summarize = (bars, seconds, cutoff) => {
  const scale = getZoneScale(bars, bars.length - 1)?.atr ?? null;
  const transition = measureTransition(bars);
  const lifecycle = analyzeLifecycle(bars, scale, transition);
  const { trend, structure, momentum } = lifecycle;
  const last = bars.at(-1);
  const prior = bars.slice(-16, -1);
  const support = Math.min(...prior.map((bar) => bar.low));
  const resistance = Math.max(...prior.map((bar) => bar.high));
  const recent = transition.recent ?? measureMovement(bars);
  const frame = {
    seconds,
    count: bars.length,
    endAt: last.endAt,
    availableAt: last.availableAt,
    ageSeconds: (cutoff - last.endAt) / 1000,
    direction: trend.direction,
    stage: trend.stage,
    durationSeconds: trend.durationSeconds,
    efficiency: trend.efficiency,
    acceleration: momentum.acceleration,
    persistence: recent.persistence,
    velocity: recent.velocity,
    volatilityRatio: transition.volatilityRatio ?? null,
    vulnerability: structure.vulnerability,
    pullbackRatio: trend.pullbackRatio ?? null,
    support,
    resistance,
    scale,
    rejection:
      last.high >= resistance && last.close < resistance
        ? -1
        : last.low <= support && last.close > support
          ? 1
          : 0,
    breach: last.close > resistance ? 1 : last.close < support ? -1 : 0,
  };
  return { frame, lifecycle, transition };
};

const relateFrames = (frames, price) => {
  const warmed = (...sizes) => sizes.map((size) => frames[size]).find((frame) => frame?.count >= 5);
  const short = warmed(15, 30, 5, 60);
  const higher = warmed(900, 300, 3600);
  const middle = warmed(180, 300, 60);
  const shortDirection = short ? Math.sign(short.persistence) : null;
  const higherDirection = higher?.direction ?? null;
  const gap =
    short && higher && short.breach
      ? ratio(short.breach > 0 ? higher.resistance - price : price - higher.support, higher.scale)
      : null;
  const relativeWidths =
    short && higher && [short.volatilityRatio, higher.volatilityRatio].every(Number.isFinite)
      ? Math.max(short.volatilityRatio, higher.volatilityRatio)
      : null;
  const conflict = short && higher ? shortDirection * higherDirection < 0 : null;
  const transitional = ['developing_reversal', 'confirmed_reversal', 'exhausted'];
  const pairs = [];
  const available = Object.values(frames).filter((frame) => frame.count >= 5);
  for (const [index, lower] of available.slice(0, -1).entries()) {
    const upper = available[index + 1];
    pairs.push({
      lower: lower.seconds,
      higher: upper.seconds,
      alignment: Math.sign(lower.persistence) * upper.direction,
      pressureAgainstParent: lower.persistence * upper.direction * upper.efficiency,
      conflictingTransitions:
        transitional.includes(lower.stage) !== transitional.includes(upper.stage),
      breachNearParent: lower.breach
        ? ratio(lower.breach > 0 ? upper.resistance - price : price - upper.support, upper.scale)
        : null,
    });
  }
  return {
    shortDirection,
    higherDirection,
    conflict,
    shortSeconds: short?.seconds ?? null,
    higherSeconds: higher?.seconds ?? null,
    correctionInsideTrend: conflict && higher.efficiency >= 0.6,
    compression: relativeWidths === null ? null : relativeWidths <= 2 / 3,
    reversalAgainstParent:
      conflict && (transitional.includes(middle?.stage) || transitional.includes(higher.stage)),
    lowerBreakToHigherBoundary: gap,
    pairs,
    higherPersistence: higher ? higher.direction * higher.efficiency : null,
    shortImpulse: short
      ? ratio(short.persistence * Math.abs(short.velocity) * short.seconds, short.scale)
      : null,
    frameTransition:
      short && middle && higher && middle.vulnerability !== null
        ? (short.persistence - higher.direction * higher.efficiency) * middle.vulnerability
        : null,
    frameCompression: relativeWidths,
  };
};

const movementState = ({ trend, structure }, pressure, transition) => {
  if (structure.state === 'confirmed_failure') return 'confirmed_reversal';
  if (structure.state === 'developing_failure') return 'developing_reversal';
  if (structure.failedContinuation) return 'failed_continuation';
  if (pressure.liquidationAligned && transition.expansion) return 'possible_liquidation_move';
  if (transition.expansion && transition.recent.efficiency < 0.35) return 'transient_expansion';
  if (transition.compression && transition.recent.efficiency < 0.35) return 'consolidation';
  if (!trend.direction) return 'transitional';
  if (trend.activeCorrection) return trend.direction > 0 ? 'bearish_pullback' : 'bullish_pullback';
  if (['exhausted', 'decelerating'].includes(trend.stage)) return 'fading_impulse';
  return trend.direction > 0 ? 'bullish_continuation' : 'bearish_continuation';
};

const modelFamilies = (
  { trend, structure, support, resistance, pressure, relationships },
  scale,
) => {
  const nearest = [support, resistance]
    .filter((level) => Number.isFinite(level.distance))
    .sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance))[0];
  const active = [support.breakout, resistance.breakout]
    .filter((row) => row.at !== null)
    .sort((a, b) => b.at - a.at)[0];
  const { direction } = trend;
  const favor = (value, sign = direction) => (Number.isFinite(value) && sign ? value * sign : null);
  const { higherPersistence, shortImpulse, frameTransition, frameCompression } = relationships;
  const { spotResponse, absorptionRisk, futuresDivergence } = pressure;
  return {
    C: {
      legProgress: favor(ratio(trend.recentLegMagnitude, trend.averageLegMagnitude)),
      correctionDepth: favor(trend.pullbackRatio, -direction),
      trendAge: favor(Math.log1p(trend.durationSeconds / 60)),
      trendEfficiency: favor(trend.efficiency),
    },
    D: {
      structuralRisk: favor(structure.vulnerability, -direction),
      boundaryResponse: nearest
        ? favor(ratio(nearest.rejectionChange, scale), -nearest.breakout.direction)
        : null,
      breakAcceptance: active
        ? active.direction * (active.returnAt !== null ? -1 : active.acceptedAt !== null ? 1 : 0)
        : null,
      opposingVelocity: favor(structure.opposingVelocity, -direction),
    },
    E: { higherPersistence, shortImpulse, frameTransition, frameCompression },
    pressure: { spotResponse, absorptionRisk, futuresDivergence },
  };
};

export const analyzeTechnicalContext = ({
  barsBySeconds = {},
  price,
  cutoff,
  features = {},
  evidence = {},
  regime,
  marketPressure,
  swings,
}) => {
  const frames = {};
  let primary;
  let bars = [];
  for (const seconds of [5, 15, 30, 60, 180, 300, 900, 3600]) {
    const series = readSeries(barsBySeconds[seconds], seconds, cutoff);
    if (series.length < 2) continue;
    const summary = summarize(series, seconds, cutoff);
    frames[seconds] = summary.frame;
    if (seconds === 60) {
      primary = summary;
      bars = series;
    }
  }
  const relationships = relateFrames(frames, price);
  const scale = primary?.frame.scale ?? null;
  const { trend, structure, momentum } = primary?.lifecycle ?? {
    trend: {
      direction: null,
      stage: 'unavailable',
      legs: [],
      durationSeconds: null,
      durationPercentile: null,
    },
    structure: { state: 'unavailable', protectedLevel: null, vulnerability: null },
    momentum: { state: 'unavailable', divergence: null },
  };
  const transition = primary?.transition ?? {};
  const eligible =
    swings && bars.length === barsBySeconds[60]?.length ? swings : analyzeStructureSwings(bars);
  const boundary = (direction) =>
    analyzeBoundary({
      bars,
      direction,
      pivots: eligible.pivots,
      price,
      evidence,
      cutoff,
      scale,
      relationships,
      frames,
    });
  const support = boundary(-1);
  const resistance = boundary(1);
  const pressure = readPressureResponse({
    features,
    marketPressure,
    cutoff,
    regime,
    trend,
    support,
    resistance,
  });
  const context = {
    frames,
    relationships,
    trend,
    structure: {
      ...structure,
      lastBreak: eligible.breaks.at(-1)?.kind ?? null,
      rejectionChange: trend.direction
        ? ((trend.direction > 0 ? resistance : support).rejectionChange ?? null)
        : null,
    },
    support,
    resistance,
    pressure,
    momentum: {
      ...momentum,
      indicatorDivergence: features.momentum_divergence ?? null,
      histogram: features.momentum_histogram ?? null,
      indicatorConflict:
        trend.direction && Number.isFinite(features.momentum_histogram)
          ? trend.direction * features.momentum_histogram < 0
          : null,
    },
    transition: {
      ...transition,
      pressureChange: features.pressure_acceleration ?? null,
      pressureExposure: pressure.spotResponse,
      structuralVulnerability: structure.vulnerability,
    },
    movement: primary ? movementState(primary.lifecycle, pressure, transition) : 'unavailable',
  };
  return { ...context, families: modelFamilies(context, scale) };
};
