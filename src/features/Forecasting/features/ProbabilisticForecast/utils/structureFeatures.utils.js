import { chartPatternTypes } from '../../TechnicalForecast/utils/chartModelFeatures.utils';
import { createPricePathForecast } from '../../TechnicalForecast/utils/pricePaths.utils';
import { readOpeningStructure } from '../../RoundForecast/utils/openingPattern.utils';

const sign = (value) =>
  value === 'bullish' ? 1 : value === 'bearish' ? -1 : value === 'neutral' ? 0 : null;
const flag = (condition) => (condition == null ? null : Number(condition));
const oppose = (a, b) => ([a, b].every(Number.isFinite) ? flag(a * b < 0) : null);
const distance = (price, anchor) => (price > 0 ? Math.log(price / anchor) : null);
export const patternCategories = ['candlestick', 'continuation', 'consolidation', 'reversal'];
export const directionRegimes = ['bullish', 'bearish', 'ranging', 'choppy', 'transitional'];
export const volatilityRegimes = ['low', 'normal', 'elevated', 'extreme'];
export const regimeInteractionInputs = [
  'momentum_return5',
  'pattern_direction',
  'pressure_spot',
  'volatility_realizedVolatility5',
];
const stages = ['emerging', 'developing', 'formed', 'confirmed'];

export const getRegimeFeatures = (state, features) => {
  const { readings, regime, volatility } = state ?? {};
  const interactions = {};
  for (const name of directionRegimes) {
    const active = state ? flag(regime === name) : null;
    interactions['regime_' + name] = active;
    for (const key of regimeInteractionInputs) {
      const family = key.split('_')[0];
      interactions[family + '_' + name + 'Interaction'] =
        active != null && Number.isFinite(features[key]) ? active * features[key] : null;
    }
  }
  for (const name of volatilityRegimes) {
    interactions['regime_' + name] = volatility ? flag(volatility === name) : null;
  }
  return {
    ...interactions,
    regime_crisis: flag(state?.crisis),
    regime_confidence: state?.confidence,
    regime_sudden: flag(state?.sudden),
    regime_breakout: flag(state?.breakout),
    conflict_trendExhaustion: flag(state?.exhaustion),
    volatility_atrExpansion: state?.atrExpansion,
    volatility_atrPercentile: readings?.atrPercentile,
    volatility_bandwidthPercentile: readings?.bandwidthPercentile,
    trend_supertrend: sign(readings?.supertrendSide),
    trend_supertrendDuration: readings?.supertrendBars,
    efficiency_erFast: readings?.erFast,
    efficiency_erSlow: readings?.erSlow,
    efficiency_chop: readings?.chop,
    efficiency_reversalFrequency: state?.reversals,
    efficiency_autocorrelation: readings?.autocorrelation?.find((row) => row.lag === 1)?.value,
  };
};

export const getStructureFeatures = ({
  sample,
  technical,
  anchor,
  frame,
  features,
  horizonSeconds,
}) => {
  const { issue, structure } = sample;
  const cutoff = issue.decisionAt;
  const chart = issue.forecasts?.find((item) => item.horizonSeconds === 900);
  const projection =
    technical?.decisionAt === cutoff && technical.pricePaths?.decisionAt === cutoff
      ? technical.pricePaths
      : createPricePathForecast(issue, structure);
  const context = projection.evidence;
  const primary = projection.paths.find((path) => path.id === projection.primaryPathId);
  const paths = projection.paths.map(({ kind, direction, objective, invalidation, points }) => ({
    kind,
    direction,
    objective,
    invalidation,
    endpoint: points.at(-1)?.price,
  }));
  const price = anchor.price;
  const pathPrice = primary?.points.at(-1)?.price;
  const chartPrice = chart?.expectedPrice;
  const support = context?.boundaries[0]?.upper ?? chart?.support?.[0] ?? null;
  const resistance = context?.boundaries[1]?.lower ?? chart?.resistance?.[0] ?? null;
  const retest = context?.boundaries.find((item) => item.reaction === 'retest');
  const invalidation = primary?.invalidation ?? chart?.invalidations?.[0] ?? null;
  const pattern = chart?.primaryPattern ?? context?.formation;
  const detail =
    pattern && structure?.decisionAt <= cutoff
      ? structure.timeframes
          .flatMap((item) => item.formations ?? [])
          .find(
            (item) => item.id === pattern.id && item.updatedAt <= cutoff && item.expiresAt > cutoff,
          )
      : null;
  const observed =
    pattern &&
    issue.timeframes
      ?.flatMap((item) => item.formations ?? [])
      .find((item) => item.id === pattern.id && item.updatedAt <= cutoff);
  const firstSeen = detail?.firstDetectedAt ?? observed?.firstDetectedAt;
  const category = pattern?.category ?? detail?.category;
  const direction = sign(pattern?.bias ?? pattern?.direction);
  const labels = readOpeningStructure(issue, structure, projection);
  const same = labels.filter((row) => direction && sign(row.direction) === direction);
  const opposite = labels.filter((row) => direction && sign(row.direction) === -direction);
  const swing = (kind) => {
    const sequence = frame.swings?.sequences.findLast((row) => row.kind === kind);
    return sequence ? Math.sign(sequence.price - sequence.previousPrice) : null;
  };
  const latestBreak = frame.swings?.breaks.at(-1);
  const sigma = features.volatility_realizedVolatility30;
  const scale = sigma > 0 ? price * sigma * Math.sqrt(horizonSeconds / 60) : null;
  const projectionDisagreement =
    scale && pathPrice > 0 && chartPrice > 0 ? Math.abs(pathPrice - chartPrice) / scale : null;
  const structureDirection = sign(context?.regime);
  const parentDirection = sign(context?.parentRegime);
  const stage = stages.indexOf(pattern?.state);
  const volume = features.volume_relativeVolume5To30;
  const movement = features.momentum_return5;
  const breakout = latestBreak?.barEndAt === frame.endAt;
  const patternObjective =
    pattern?.objective ?? observed?.objectives?.[pattern?.bias] ?? chart?.objectives?.[0];
  const evidence = {
    support,
    resistance,
    invalidation,
    projectionDisagreement,
    chartDirection: chart?.outlook ?? null,
    supporting: chart?.supportingEvidence ?? [],
    opposing: chart?.contradictoryEvidence ?? [],
    pattern: pattern?.type ?? null,
    patternCategory: category ?? null,
    hypothesis: chart?.hypothesis ?? null,
    primaryPath: primary?.kind ?? null,
    paths,
  };
  return {
    evidence,
    features: {
      structure_high: swing('high'),
      structure_low: swing('low'),
      structure_break: sign(latestBreak?.direction),
      structure_breakAge: latestBreak ? (cutoff - latestBreak.barEndAt) / 1000 : null,
      structure_support: distance(support, price),
      structure_resistance: distance(resistance, price),
      structure_direction: structureDirection,
      structure_higherTimeframe: parentDirection,
      structure_retest: context ? flag(Boolean(retest)) : null,
      structure_retestStrength: retest?.strengthScore,
      structure_rejection: context
        ? flag(context.boundaries.some((item) => item.reaction?.includes('rejection')))
        : null,
      structure_breakoutStrength: latestBreak
        ? distance(latestBreak.close, latestBreak.level)
        : null,
      pattern_present: flag(Boolean(pattern)),
      ...Object.fromEntries(
        chartPatternTypes.map((type) => [
          'pattern_type_' + type,
          flag((pattern?.type ?? 'none') === type),
        ]),
      ),
      ...Object.fromEntries(
        patternCategories.map((name) => [
          'pattern_category_' + name,
          category ? flag(category === name) : null,
        ]),
      ),
      pattern_direction: direction,
      pattern_maturity: stage >= 0 ? stage : null,
      pattern_geometry: pattern?.geometryQuality,
      pattern_confirmed: pattern ? flag(pattern.state === 'confirmed') : null,
      pattern_age: firstSeen <= cutoff ? (cutoff - firstSeen) / 1000 : null,
      pattern_duration:
        detail?.anchorAt <= detail?.geometryEndAt
          ? (detail.geometryEndAt - detail.anchorAt) / 1000
          : null,
      pattern_objective: pattern ? distance(patternObjective, price) : null,
      pattern_invalidation: pattern ? distance(invalidation, price) : null,
      pattern_support: direction ? same.length : null,
      pattern_opposition: direction ? opposite.length : null,
      pattern_alignment: direction && parentDirection ? direction * parentDirection : null,
      path_primary: distance(pathPrice, price),
      path_chart: distance(chartPrice, price),
      path_objective: distance(primary?.objective, price),
      path_invalidation: distance(invalidation, price),
      conflict_structureMomentum: oppose(structureDirection, features.momentum_histogram),
      conflict_timeframes: oppose(features.trend_emaSpread, features.trend_emaSpread5m),
      conflict_higherTimeframe: oppose(structureDirection, parentDirection),
      conflict_projections: oppose(distance(pathPrice, price), distance(chartPrice, price)),
      conflict_projectionDisagreement: projectionDisagreement,
      conflict_weakVolume: volume !== null ? Math.max(0, 1 - volume) : null,
      conflict_breakoutVolume: breakout && volume !== null ? flag(volume < 1) : null,
      conflict_approachingSupport:
        support && movement !== null ? flag(movement < 0 && price >= support) : null,
      conflict_approachingResistance:
        resistance && movement !== null ? flag(movement > 0 && price <= resistance) : null,
    },
  };
};
