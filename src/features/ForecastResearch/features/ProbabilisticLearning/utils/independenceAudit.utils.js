import { compareSharedFailures, readSharedSignals } from './sharedFailures.utils';
import { describeCalls, groupMetrics } from './predictionAgreement.utils';
import { mean } from './probabilityScores.utils';
import {
  evaluateShadows,
  explainLogistic,
  prepareIndependenceStudy,
  summarizeEffects,
} from './independenceExperiments.utils';

const ledgerEntry = (row, model) => ({
  startsAt: row.startsAt,
  decisionAt: row.decisionAt,
  issuedAt: row.issuedAt,
  stage: row.stage,
  sourceHash: row.sourceHash,
  settlementHash: row.settlementHash,
  settledAt: row.settledAt,
  outcome: row.outcome ?? null,
  exclusion: row.exclusion,
  v2Version: row.v2Version,
  v2Direction: row.v2Direction,
  skipReason: row.skipReason,
  method: row.technical?.trend?.method,
  regime: row.regime,
  chartRegime: row.chartRegime,
  direction: row.direction,
  probabilityUp: row.probabilityUp,
  ...explainLogistic(model, row.features),
  predictions: row.predictions,
  market: row.market,
  fresh: row.fresh,
  signals: row.direction === row.v2Direction ? readSharedSignals(row) : null,
});

const measureIntercept = (rows, model) => {
  const terms = rows.map((row) => explainLogistic(model, row.features).logit - model.intercept);
  const average = mean(terms);
  return {
    meanNetContribution: average,
    deviation: terms.length ? Math.sqrt(mean(terms.map((term) => (term - average) ** 2))) : null,
    negative: terms.filter((term) => term < 0).length,
    negativeButUp: terms.filter((term, i) => term < 0 && rows[i].direction === 'UP').length,
  };
};

const describeCohort = (rows, model) => ({
  ...describeCalls(rows),
  intercept: measureIntercept(rows, model),
  contributions: summarizeEffects(model, rows),
  failures: compareSharedFailures(rows),
  failuresBySide: groupMetrics(
    rows.filter((row) => row.v2Direction === row.direction && row.outcome),
    (row) => row.direction,
    compareSharedFailures,
  ),
  shadows: evaluateShadows(rows),
});

export const auditIndependence = (evidence, details = false) => {
  const { asOf, artifactId, model, effectiveOpen, archive, live, controls, scheduled, exclusions } =
    evidence;
  const { history, reconstruct, score, metadata } = prepareIndependenceStudy(
    model,
    archive.observations,
  );
  const heldOut = history.filter((row) => ['test', 'unusedTail'].includes(row.stage)).map(score);
  const unissued = (evidence.prepublication ?? []).map((row) => {
    if (
      row.direction ||
      row.artifactId ||
      row.decisionAt >= model.publishedAt ||
      row.startsAt <= history.at(-1).startsAt
    )
      throw new Error('Invalid prepublication comparison.');
    return score(reconstruct(row));
  });
  const prospective = live.map(score);
  const describe = (rows) => describeCohort(rows, model);
  return {
    asOf,
    artifactId,
    effectiveOpen,
    model,
    fit: metadata,
    historical: {
      reviewed: archive.reviewed,
      reconstructed: history.length,
      descriptiveIncludingDevelopment: describeCalls(history),
      heldOut: describe(heldOut),
      byPeriod: groupMetrics(heldOut, (row) => row.stage, describe),
      byIncumbent: groupMetrics(heldOut, (row) => row.v2Version, describe),
      prepublication: {
        ...describe(unissued),
        ledger: unissued.map((row) => ledgerEntry(row, model)),
      },
      includingPrepublicationByVersion: groupMetrics(
        [...heldOut, ...unissued],
        (row) => row.v2Version,
        describeCalls,
      ),
      ...(details && { ledger: heldOut.map((row) => ledgerEntry(row, model)) }),
    },
    prospective: {
      scheduled,
      exclusions,
      ...describe(prospective),
      ledger: prospective.map((row) => ledgerEntry(row, model)),
    },
    controls,
  };
};
