// @ts-check
import { createHash } from 'node:crypto';
import {
  directionClasses,
  isDirectionalArtifact,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js';
import {
  checkDirectionalInputs,
  forecastBitcoinDirection,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import { decisionBlock, describeRows } from './directionalFolds.utils.js';
import { directionIndex } from './directionalModels.utils.js';

export const hasAnchor = (row) =>
  !row.anchorReason && Number.isFinite(row.anchor?.price) && row.anchor.price > 0;
export const canIssue = (row) => !checkDirectionalInputs(row);
export const hasTechnicalInputs = (row) => !checkDirectionalInputs(row, { includeConflict: false });
export const issuedDirectionalPrediction = (row, artifact) => {
  const forecast = forecastBitcoinDirection(row, artifact);
  return forecast.status === 'issued' ? forecast : null;
};
export const isLabeled = (row) =>
  hasAnchor(row) &&
  Number.isFinite(row.displacement) &&
  row.anchor.price + row.displacement > 0 &&
  Number.isSafeInteger(row.labelAvailableAt) &&
  row.labelAvailableAt >= row.decisionAt + row.horizonSeconds * 1000 + 600000;
const point = (value) =>
  Number.isFinite(value) ? { meanDisplacement: value, expectedMagnitude: Math.abs(value) } : null;

export const scoreMovementRows = (rows, predict) => {
  let issued = 0;
  const scored = [];
  for (const row of rows) {
    const prediction = predict(row);
    if (prediction) {
      issued++;
      if (isLabeled(row)) scored.push({ row, prediction });
    }
  }
  const mean = (items, measure) =>
    items.length ? items.reduce((total, item) => total + measure(item), 0) / items.length : null;
  const distribution = scored.filter(({ prediction }) => prediction.quantiles);
  const probabilities = scored.filter(({ prediction }) => prediction.probabilities);
  const bins = directionClasses.map((name) => ({
    name,
    bins: Array.from({ length: 5 }, (_, i) => ({
      lower: i / 5,
      upper: (i + 1) / 5,
      count: 0,
      sum: 0,
      outcomes: 0,
    })),
  }));
  let brier = 0,
    logLoss = 0;
  for (const { row, prediction } of probabilities) {
    const outcome = directionIndex(row.displacement);
    for (const [index, name] of directionClasses.entries()) {
      const p = prediction.probabilities[name];
      const observed = Number(index === outcome);
      const bin = bins[index].bins[Math.min(4, Math.floor(p * 5))];
      bin.sum += p;
      bin.count++;
      bin.outcomes += observed;
      brier += (p - observed) ** 2;
      if (observed) logLoss -= Math.log(Math.max(1e-6, Math.min(1 - 1e-6, p)));
    }
  }
  const returnRows = scored.filter(
    ({ prediction, row }) => row.anchor.price + prediction.meanDisplacement > 0,
  );
  return {
    scheduled: rows.length,
    issued,
    scored: scored.length,
    scoredBlocks: new Set(scored.map(({ row }) => decisionBlock(row))).size,
    classCounts: Object.fromEntries(
      directionClasses.map((name, index) => [
        name,
        scored.filter(({ row }) => directionIndex(row.displacement) === index).length,
      ]),
    ),
    displacementMaeUsd: mean(scored, ({ row, prediction }) =>
      Math.abs(prediction.meanDisplacement - row.displacement),
    ),
    signedBiasUsd: mean(
      scored,
      ({ row, prediction }) => prediction.meanDisplacement - row.displacement,
    ),
    magnitudeMaeUsd: mean(scored, ({ row, prediction }) =>
      Math.abs(prediction.expectedMagnitude - Math.abs(row.displacement)),
    ),
    directionAccuracy: mean(scored, ({ row, prediction }) =>
      Number(Math.sign(prediction.meanDisplacement) === Math.sign(row.displacement)),
    ),
    logReturnRows: returnRows.length,
    logReturnMae: mean(returnRows, ({ row, prediction }) =>
      Math.abs(
        Math.log1p(prediction.meanDisplacement / row.anchor.price) -
          Math.log1p(row.displacement / row.anchor.price),
      ),
    ),
    intervalRows: distribution.length,
    central80Coverage: mean(distribution, ({ row, prediction: { quantiles: q } }) =>
      Number(row.displacement >= q.p10 && row.displacement <= q.p90),
    ),
    meanIntervalWidthUsd: mean(distribution, ({ prediction: { quantiles: q } }) => q.p90 - q.p10),
    pinballUsd: Object.fromEntries(
      Object.entries({ p10: 0.1, p50: 0.5, p90: 0.9 }).map(([key, level]) => [
        key,
        mean(distribution, ({ row, prediction }) => {
          const residual = row.displacement - prediction.quantiles[key];
          return residual * (level - Number(residual < 0));
        }),
      ]),
    ),
    probabilityRows: probabilities.length,
    multiclassBrier: probabilities.length ? brier / probabilities.length : null,
    logLoss: probabilities.length ? logLoss / probabilities.length : null,
    reliability: probabilities.length
      ? bins.map(({ name, bins: entries }) => ({
          name,
          bins: entries.map(({ lower, upper, count, sum, outcomes }) => ({
            lower,
            upper,
            count,
            meanProbability: count ? sum / count : null,
            observedFrequency: count ? outcomes / count : null,
          })),
        }))
      : [],
  };
};

export const scorePairedDirectionalRows = (rows, predict, chartPredict) => {
  const zeroChange = (row) => (hasAnchor(row) ? point(0) : null);
  const momentum = (row) => (hasAnchor(row) ? point(row.momentumDisplacement) : null);
  const paired = rows.filter(
    (row) =>
      isLabeled(row) && momentum(row) && predict(row) && (!chartPredict || chartPredict(row)),
  );
  const shared = rows.filter((row) => isLabeled(row) && momentum(row));
  return {
    scheduled: describeRows(rows),
    labeled: rows.filter(isLabeled).length,
    candidate: scoreMovementRows(rows, predict),
    baselines: {
      zeroChange: scoreMovementRows(rows, zeroChange),
      momentum: scoreMovementRows(rows, momentum),
    },
    baselinePair: {
      rows: shared.length,
      zeroChange: scoreMovementRows(shared, zeroChange),
      momentum: scoreMovementRows(shared, momentum),
    },
    paired: {
      rows: paired.length,
      candidate: scoreMovementRows(paired, predict),
      chartOnly: chartPredict ? scoreMovementRows(paired, chartPredict) : null,
      zeroChange: scoreMovementRows(paired, zeroChange),
      momentum: scoreMovementRows(paired, momentum),
    },
  };
};

/** Check persisted JSON with the writer's property order before handing it to JS inference. */
export const verifyDirectionalArtifactDigest = (artifact) => {
  if (!isDirectionalArtifact(artifact)) return false;
  const { id, ...payload } = artifact;
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex') === id;
};

/** Report scores for an already frozen candidate and the contemporaneous baselines. */
export const evaluateDirectionalHoldout = ({ rows, artifact }) => {
  if (artifact && !verifyDirectionalArtifactDigest(artifact))
    throw new Error('Invalid frozen directional artifact or content digest.');
  if (
    artifact &&
    rows.some(
      (row) =>
        [
          'sourceId',
          'instrument',
          'currency',
          'provenance',
          'horizonSeconds',
          'featureVersion',
          'labelVersion',
        ].some((key) => row[key] !== artifact[key]) || row.decisionAt < artifact.availableAt,
    )
  )
    throw new Error('Holdout must follow the frozen artifact and match its cohort.');
  return scorePairedDirectionalRows(rows, (row) => issuedDirectionalPrediction(row, artifact));
};

/** Count each stable formation at its first issued appearance; later successes
 * cannot replace an originally censored outcome. Keep descriptive cells unpooled. */
export const archiveFormationOutcomes = (rows) => {
  const seen = new Set(),
    cohorts = new Map();
  for (const row of rows) {
    for (const formation of row.formations ?? []) {
      if (seen.has(formation.id)) continue;
      seen.add(formation.id);
      const { type, intervalSeconds, regime, confirmation, state, geometryQuality } = formation;
      const geometry = !Number.isFinite(geometryQuality)
        ? 'unknown'
        : geometryQuality < 0.5
          ? 'below-0.5'
          : geometryQuality < 0.8
            ? '0.5-to-0.8'
            : 'at-least-0.8';
      const key = JSON.stringify([type, intervalSeconds, regime, confirmation, state, geometry]);
      const cell = cohorts.get(key) ?? {
        type,
        intervalSeconds,
        regime,
        confirmation,
        state,
        geometry,
        formations: 0,
        labeledMovements: 0,
        totalDisplacementUsd: 0,
        totalMagnitudeUsd: 0,
        events: {},
      };
      cell.formations++;
      if (isLabeled(row)) {
        cell.labeledMovements++;
        cell.totalDisplacementUsd += row.displacement;
        cell.totalMagnitudeUsd += Math.abs(row.displacement);
      }
      for (const event of row.events ?? []) {
        if (event.id !== formation.id) continue;
        // Neutral formations issue two barrier scenarios. Keep their denominators
        // separate while counting a lifecycle transition once per formation.
        const key = [
          'objectiveTouch',
          'objectiveHold',
          'invalidationTouch',
          'invalidationHold',
        ].includes(event.type)
          ? event.type + '/' + event.side
          : event.type;
        const counts = cell.events[key] ?? {
          yes: 0,
          no: 0,
          censored: 0,
          ineligible: 0,
          timed: 0,
          totalTimeToEventMs: 0,
        };
        if (event.status === 'observed' && typeof event.occurred === 'boolean') {
          counts[event.occurred ? 'yes' : 'no']++;
          if (event.occurred && Number.isFinite(event.timeToEventMs)) {
            counts.timed++;
            counts.totalTimeToEventMs += event.timeToEventMs;
          }
        } else counts[event.status === 'ineligible' ? 'ineligible' : 'censored']++;
        cell.events[key] = counts;
      }
      cohorts.set(key, cell);
    }
  }
  return {
    uniqueFormations: seen.size,
    cohorts: [...cohorts.values()].map(({ totalDisplacementUsd, totalMagnitudeUsd, ...cell }) => ({
      ...cell,
      meanDisplacementUsd: cell.labeledMovements
        ? totalDisplacementUsd / cell.labeledMovements
        : null,
      meanMagnitudeUsd: cell.labeledMovements ? totalMagnitudeUsd / cell.labeledMovements : null,
      events: Object.fromEntries(
        Object.entries(cell.events).map(([name, { totalTimeToEventMs, ...counts }]) => [
          name,
          { ...counts, meanTimeToEventMs: counts.timed ? totalTimeToEventMs / counts.timed : null },
        ]),
      ),
    })),
  };
};
