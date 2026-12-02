import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { chartForecastVersion } from '../../TechnicalForecast/utils/chartModelFeatures.utils';
import { matchesAnnotationSeries } from './chartAnnotationContract.utils';

const price = (value) => Number.isFinite(value) && value > 0;
const range = (value) => price(value?.lower) && price(value.upper) && value.lower <= value.upper;
const name = (kind) => kind.replaceAll('_', ' ');

const getHorizonAnnotations = (issue) => {
  const rows = [];
  for (const horizon of issue.forecasts ?? []) {
    if (
      !['issued', 'uncertain'].includes(horizon?.status) ||
      !(horizon.intervalSeconds > 0) ||
      !(horizon.horizonSeconds > 0)
    )
      continue;
    const targetAt = issue.decisionAt + horizon.horizonSeconds * 1000;
    if (!isMarketTime(targetAt)) continue;
    const trained = horizon.mode === 'trained';
    const modelId = horizon.modelSelection?.modelId ?? null;
    const base = {
      groupId: JSON.stringify([issue.schemaVersion, issue.decisionAt, modelId]),
      entityId: JSON.stringify([
        issue.schemaVersion,
        issue.decisionAt,
        horizon.horizonSeconds,
        modelId,
      ]),
      intervalSeconds: horizon.intervalSeconds,
      basis: 'projected',
      detectedAt: issue.decisionAt,
      availableAt: issue.decisionAt,
      direction: horizon.outlook,
      relevance: 'context',
      state: horizon.status,
      links: { issueAt: issue.decisionAt, modelId },
      evidence: {
        mode: horizon.mode,
        horizonSeconds: horizon.horizonSeconds,
        targetAt,
        anchor: issue.anchor,
        uncertainty: horizon.uncertainty ?? null,
        supporting: horizon.supportingEvidence ?? [],
        contradicting: horizon.contradictoryEvidence ?? [],
      },
    };
    if (price(horizon.expectedPrice))
      rows.push({
        ...base,
        kind: 'forecast-endpoint',
        label: trained ? 'Model price estimate' : 'Chart price estimate',
        explanation: trained
          ? 'The model estimates the price at this horizon using the mean terminal return of its training examples.'
          : 'The chart hypothesis estimates the price at this horizon from its direction, observed price movement and limiting levels.',
        geometry: { type: 'point', points: [{ time: targetAt, price: horizon.expectedPrice }] },
      });
    if (range(horizon.range))
      rows.push({
        ...base,
        kind: 'forecast-interval',
        part: 'chart',
        label: trained ? 'Model price range' : 'Heuristic chart range',
        explanation: trained
          ? 'The model uses the recorded calibration residual quantiles for its terminal price range.'
          : 'The chart engine scales its observed price movement to this horizon. The range has no measured coverage.',
        geometry: {
          type: 'band',
          points: [{ time: targetAt, lower: horizon.range.lower, upper: horizon.range.upper }],
        },
      });
  }
  return rows;
};

const getScenarioAnnotations = (forecast) => {
  const rows = [];
  for (const path of forecast.paths) {
    if (
      !path ||
      typeof path.kind !== 'string' ||
      path.id !== forecast.id + '#' + path.kind ||
      !Array.isArray(path.points) ||
      path.points.length < 2 ||
      path.points[0]?.elapsedMs !== 0 ||
      path.points[0].price !== forecast.anchor.price ||
      path.points.at(-1)?.elapsedMs !== forecast.durationMs ||
      !path.points.every(
        (point, index) =>
          price(point?.price) &&
          Number.isSafeInteger(point.elapsedMs) &&
          (index === 0 || point.elapsedMs > path.points[index - 1].elapsedMs),
      )
    )
      continue;
    const start = forecast.decisionAt;
    const end = start + forecast.durationMs;
    const base = {
      entityId: path.id,
      groupId: path.id,
      intervalSeconds: forecast.frameIntervalSeconds,
      basis: 'projected',
      detectedAt: start,
      availableAt: start,
      state: 'issued',
      direction: path.direction,
      relevance: path.id === forecast.primaryPathId ? 'primary' : 'alternative',
      links: {
        issueAt: start,
        pathIssueId: forecast.id,
        pathId: path.id,
        evidenceIds: path.evidenceIds,
      },
      evidence: {
        kind: path.kind,
        anchor: forecast.anchor,
        targetAt: end,
        method: forecast.method,
        calibrationStatus: forecast.calibrationStatus,
        probability: path.probability,
        supporting: forecast.evidence?.chartEvidence?.supporting ?? [],
        contradicting: forecast.evidence?.chartEvidence?.contradicting ?? [],
      },
      invalidation: path.invalidation == null ? null : { price: path.invalidation },
    };
    const points = path.points.map(({ elapsedMs, price }) => ({ time: start + elapsedMs, price }));
    rows.push({
      ...base,
      kind: 'forecast-path',
      label: name(path.kind),
      explanation:
        (base.relevance === 'primary' ? 'The primary' : 'An alternative') +
        ' conditional price path follows the issued scenario knots. Intermediate prices use piecewise linear interpolation.',
      geometry: { type: 'polyline', points },
    });
    if (price(path.objective)) {
      const timed =
        Number.isSafeInteger(path.objectiveElapsedMs) &&
        path.objectiveElapsedMs >= 0 &&
        path.objectiveElapsedMs <= forecast.durationMs;
      rows.push({
        ...base,
        kind: 'price-objective',
        label: name(path.kind) + ' objective',
        explanation: timed
          ? 'The scenario reaches this objective at the issued elapsed time.'
          : 'The scenario has this objective beyond its modeled movement budget. The line marks the objective throughout the forecast horizon.',
        geometry: timed
          ? {
              type: 'point',
              points: [{ time: start + path.objectiveElapsedMs, price: path.objective }],
            }
          : {
              type: 'line',
              points: [
                { time: start, price: path.objective },
                { time: end, price: path.objective },
              ],
            },
      });
    }
    if (price(path.invalidation))
      rows.push({
        ...base,
        kind: 'invalidation-boundary',
        label: name(path.kind) + ' invalidation',
        explanation: 'This price is the invalidation boundary assigned to the scenario at issue.',
        geometry: {
          type: 'line',
          points: [
            { time: start, price: path.invalidation },
            { time: end, price: path.invalidation },
          ],
        },
      });
  }
  for (const [field, description] of [
    ['terminalRange', 'The band spans scenario endpoints at each issued horizon.'],
    ['range', 'The band spans prices visited by the scenarios up to each issued horizon.'],
  ]) {
    const points = forecast.horizons
      .filter(
        (horizon) => ['issued', 'uncertain'].includes(horizon.status) && range(horizon[field]),
      )
      .map((horizon) => ({
        time: forecast.decisionAt + horizon.elapsedMs,
        lower: horizon[field].lower,
        upper: horizon[field].upper,
      }));
    if (!points.length) continue;
    rows.push({
      entityId: forecast.id,
      groupId: forecast.id,
      kind: 'forecast-interval',
      part: field,
      intervalSeconds: forecast.frameIntervalSeconds,
      basis: 'projected',
      detectedAt: forecast.decisionAt,
      availableAt: forecast.decisionAt,
      state: 'issued',
      relevance: 'context',
      label: field === 'range' ? 'Scenario excursion range' : 'Scenario endpoint range',
      explanation: description + ' These unweighted scenarios have no calibrated coverage.',
      links: { issueAt: forecast.decisionAt, pathIssueId: forecast.id },
      evidence: { method: forecast.uncertainty.method, nominalCoverage: null },
      geometry: { type: 'band', points },
    });
  }
  return rows;
};

export const getForecastAnnotations = ({ issue, pricePaths, asOf, series, provenance }) => {
  if (
    issue?.schemaVersion !== chartForecastVersion ||
    issue.provenance !== provenance ||
    !matchesAnnotationSeries(series, issue.series) ||
    !isMarketTime(asOf) ||
    !isMarketTime(issue.decisionAt) ||
    issue.decisionAt > asOf ||
    !price(issue.anchor?.price) ||
    !isMarketTime(issue.anchor.eventAt) ||
    !isMarketTime(issue.anchor.availableAt) ||
    issue.anchor.eventAt > issue.anchor.availableAt ||
    issue.anchor.availableAt > issue.decisionAt
  )
    return [];
  const rows = getHorizonAnnotations(issue);
  // A legacy path does not carry a connection ID. Only matching full source
  // identities and matching original issue anchors can contribute trajectories.
  if (
    pricePaths?.schemaVersion !== 'technical-price-paths-v1' ||
    pricePaths.status !== 'available' ||
    !Array.isArray(pricePaths.paths) ||
    !Array.isArray(pricePaths.horizons) ||
    !Number.isSafeInteger(pricePaths.durationMs) ||
    pricePaths.durationMs <= 0 ||
    !pricePaths.id ||
    pricePaths.uncertainty?.method !== 'unweighted_scenarios' ||
    !matchesAnnotationSeries(series, pricePaths.series) ||
    pricePaths.provenance !== provenance ||
    pricePaths.decisionAt !== issue.decisionAt ||
    !isMarketTime(pricePaths.structureAt) ||
    pricePaths.structureAt > issue.decisionAt ||
    !['price', 'eventAt', 'availableAt'].every(
      (key) => pricePaths.anchor?.[key] === issue.anchor[key],
    )
  )
    return rows;
  return [...rows, ...getScenarioAnnotations(pricePaths)];
};
