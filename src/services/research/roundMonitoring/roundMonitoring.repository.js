import 'server-only';
import { createRecoveryWriter } from './recovery.repository';
import { monitoringOutcomePredicate } from '../forecastJournal/forecastJournal.schema';
import {
  getResearchWriteTransaction,
  runResearchConnectionOperation,
} from '../research.connection';
import {
  getCanonicalResearchJson,
  getResearchPage,
  isResearchTimestamp,
  ResearchDataError,
} from '../research.validation';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getRoundAssessment } from '@/features/Forecasting/features/RoundForecast/utils/roundAssessment.utils';
import {
  getRoundCallStatus,
  getRoundTriggerEvidence,
} from '@/features/Forecasting/features/RoundForecast/utils/roundCallStatus.utils';

const decode = (row) => (row ? getRoundAssessment(JSON.parse(row.payload)) : null);
const needsWarningTime = (assessment) =>
  assessment?.thesis?.statusSince == null &&
  ['confirmed-reversal', 'weakening'].includes(getRoundCallStatus(assessment?.thesis));

const continuesWarning = (current, prior) =>
  prior?.thesis &&
  current?.thesis &&
  current.previousAssessmentId === prior.id &&
  current.openingIssuedAt === prior.openingIssuedAt &&
  current.openingDecisionAt === prior.openingDecisionAt &&
  Object.hasOwn(current.thesis, 'settlementRisk') ===
    Object.hasOwn(prior.thesis, 'settlementRisk') &&
  current.thesis.settlementRisk?.version === prior.thesis.settlementRisk?.version &&
  prior.observedAt < current.observedAt &&
  prior.issuedAt <= current.issuedAt &&
  getRoundCallStatus(current.thesis) === getRoundCallStatus(prior.thesis);

const withWarningStart = (assessment, first) => ({
  ...assessment,
  thesis: {
    ...assessment.thesis,
    statusSince: first.thesis.statusSince ?? first.issuedAt,
    triggerEvidence: first.thesis.triggerEvidence ?? getRoundTriggerEvidence(first.thesis),
  },
});

// Older records omit the start of a warning. Follow only its already-issued,
// contiguous predecessors in this round and leave the archived bytes intact.
const readWarningStart = async (connection, assessment) => {
  if (!needsWarningTime(assessment)) return assessment;
  let first = assessment;
  while (first.previousAssessmentId) {
    const { rows } = await connection.execute({
      sql: 'SELECT payload FROM round_monitoring_assessments WHERE round_key=? AND observed_at<? AND issued_at<=? ORDER BY observed_at DESC LIMIT 16',
      args: [assessment.round.key, first.observedAt, first.issuedAt],
    });
    if (!rows.length) break;
    for (const row of rows) {
      const prior = decode(row);
      if (!continuesWarning(first, prior)) return withWarningStart(assessment, first);
      first = prior;
      if (first.thesis.statusSince != null) return withWarningStart(assessment, first);
    }
  }
  return withWarningStart(assessment, first);
};

const latest = async (connection, key, asOf) =>
  readWarningStart(
    connection,
    decode(
      (
        await connection.execute({
          sql: 'SELECT payload FROM round_monitoring_assessments WHERE round_key=? AND issued_at<=? ORDER BY observed_at DESC LIMIT 1',
          args: [key, asOf],
        })
      ).rows[0],
    ),
  );

// Save a regular ten-second observation and any intervening change in
// technical risk, support for recovery or official outcome immediately.
const stateOf = (item) =>
  JSON.stringify([
    item.openingDecisionAt,
    item.thesis?.status,
    item.thesis?.reason,
    item.thesis?.mismatch,
    item.thesis?.regime,
    item.thesis?.marketRegime?.regime,
    item.thesis?.marketRegime?.volatility,
    item.thesis?.marketRegime?.crisis,
    Boolean(item.thesis?.closingAverage),
    item.thesis?.strongFailure,
    getRoundCallStatus(item.thesis),
    item.thesis?.guidance,
    item.recoveryEstimate?.status,
    item.recoveryEstimate?.settlement?.observedCount,
    item.thesis?.settlementRisk?.version,
    item.thesis?.recovery?.requirement?.possibleWins === 0,
    item.thesis?.settlementRisk?.status,
    item.thesis?.settlementRisk?.reason,
    item.thesis?.recovery?.status,
    item.thesis?.recovery?.requirement?.status,
    item.thesis?.recovery?.requirement?.reason,
    item.outcome?.result,
    item.thesis?.evidence?.formation?.currentState,
    item.thesis?.evidence?.openingChartFormations?.primary?.currentState,
    item.thesis?.evidence?.openingChartFormations?.changes?.map((change) => [
      change.id,
      change.intervalSeconds,
      change.currentState,
    ]),
    item.thesis?.evidence?.opposingFormation?.id,
    item.thesis?.evidence?.opposingFormation?.state,
    item.thesis?.evidence?.boundaries?.map((boundary) => [
      boundary.id,
      boundary.breached,
      boundary.brokeAt,
      boundary.reclaimedAt,
      boundary.failedReclaimAt,
      boundary.tracked?.role,
      boundary.tracked?.changedAt,
    ]),
  ]);

export const createRoundMonitoringStore = ({
  client,
  initialize,
  hasTable,
  runWriteOperation,
  now,
}) => {
  const readRoundAssessment = async (round, asOf = now()) => {
    if (!(await hasTable('round_monitoring_assessments'))) return null;
    return latest(client, round.key, asOf);
  };
  const readRoundAssessmentHistory = async (
    round,
    parameters,
    { asOf = now(), includePrevious = false } = {},
  ) => {
    const { after, limit } = getResearchPage(parameters);
    if (!(await hasTable('round_monitoring_assessments')))
      return { rows: [], nextCursor: null, ...(includePrevious && { previous: null }) };
    const limitAt = Math.min(asOf, now());
    const { rows } = await client.execute({
      sql: 'SELECT sequence,payload FROM round_monitoring_assessments WHERE round_key=? AND sequence>? AND issued_at<=? ORDER BY sequence LIMIT ?',
      args: [round.key, after, limitAt, limit + 1],
    });
    const page = rows.slice(0, limit);
    const predecessor =
      includePrevious && after > 0 && page.length
        ? (
            await client.execute({
              sql: 'SELECT payload FROM round_monitoring_assessments WHERE round_key=? AND sequence<=? AND issued_at<=? ORDER BY sequence DESC LIMIT 1',
              args: [round.key, after, limitAt],
            })
          ).rows[0]
        : null;
    const previous = await readWarningStart(client, decode(predecessor));
    const assessments = [];
    let prior = previous;
    for (const row of page) {
      const current = decode(row);
      if (needsWarningTime(current)) {
        prior = prior
          ? withWarningStart(current, continuesWarning(current, prior) ? prior : current)
          : await readWarningStart(client, current);
      } else prior = current;
      assessments.push(prior);
    }
    return {
      rows: assessments,
      nextCursor: rows.length > limit ? String(page.at(-1).sequence) : null,
      ...(includePrevious && { previous }),
    };
  };
  // Compute only from already acquired evidence and the committed predecessor.
  // The callback is synchronous. No market I/O occurs under the lock.
  const appendRoundAssessment = async ({ opening, observedAt, assess }) => {
    if (
      !isResearchTimestamp(observedAt) ||
      observedAt < opening.technicalIssuedAt ||
      observedAt < opening.round.startsAt ||
      observedAt > now()
    )
      throw new ResearchDataError('Invalid round assessment cutoff.');
    await initialize();
    return runWriteOperation(async () => {
      const tx = await getResearchWriteTransaction(client);
      try {
        const key = opening.round.key;
        const committed = (
          await tx.execute({
            sql: `SELECT o.issued_at AS technical_at,d.issued_at AS decision_at,r.recorded_at AS reference_at
              FROM round_openings o LEFT JOIN round_opening_decisions d ON d.round_key=o.round_key AND d.issued_at<=?
              LEFT JOIN round_opening_references r ON r.round_key=d.round_key AND r.recorded_at<=?
              WHERE o.round_key=? AND o.issued_at<=?`,
            args: [observedAt, observedAt, key, observedAt],
          })
        ).rows[0];
        const previous = await latest(tx, key, Number.MAX_SAFE_INTEGER);
        if (
          !committed ||
          committed.technical_at !== opening.technicalIssuedAt ||
          committed.decision_at !== (opening.decision?.issuedAt ?? null) ||
          committed.reference_at !== (opening.decision?.reference?.recordedAt ?? null) ||
          previous?.observedAt >= observedAt
        )
          return previous;
        const issuedAt = now();
        if (issuedAt < observedAt)
          throw new ResearchDataError('The assessment clock moved backward.');
        const current = getRoundAssessment(assess(previous, issuedAt));
        if (
          !current ||
          (issuedAt >= opening.round.expiresAt && observedAt < opening.round.expiresAt)
        )
          return previous;
        if (previous?.outcome) return previous;
        if (
          previous &&
          Math.floor(observedAt / 10_000) === Math.floor(previous.observedAt / 10_000) &&
          stateOf(previous) === stateOf(current)
        )
          return previous;
        await tx.execute({
          sql: 'INSERT INTO round_monitoring_assessments (round_key,observed_at,issued_at,reconciled,payload) VALUES (?,?,?,?,?)',
          args: [
            key,
            observedAt,
            issuedAt,
            Number(Boolean(current.outcome)),
            getCanonicalResearchJson(current),
          ],
        });
        await tx.commit();
        return current;
      } finally {
        tx.close();
      }
    });
  };
  // Rotate unresolved tickers so one delayed exchange publication cannot starve another.
  const nextRoundForSettlement = async (asOf, beforeStart = null) => {
    if (!(await hasTable('round_opening_decisions'))) return null;
    const hasMonitoring = await hasTable('round_monitoring_assessments');
    const hasReferences = await hasTable('round_opening_references');
    const opened = hasReferences ? 'COALESCE(r.starts_at, o.observed_at)' : 'o.observed_at';
    const cutoff = getOpeningRound(asOf).startsAt;
    const result = await client.execute({
      sql: `SELECT ${opened} AS opened FROM round_openings o JOIN round_opening_decisions d ON d.round_key=o.round_key
        ${hasReferences ? 'LEFT JOIN round_opening_references r ON r.round_key=d.round_key AND r.recorded_at<=?' : ''}
        WHERE ${opened}<? AND d.issued_at<=? AND json_type(o.technical)='object' AND json_type(d.decision)='object'
        ${hasReferences ? "AND (r.round_key IS NOT NULL OR COALESCE(json_extract(d.decision,'$.schemaVersion'),'') NOT IN ('round-opening-decision-v2','round-opening-decision-v3'))" : ''}
        ${hasMonitoring ? `AND NOT EXISTS (SELECT 1 FROM round_monitoring_assessments a WHERE a.round_key=o.round_key AND ${monitoringOutcomePredicate} AND a.issued_at<=?)` : ''}
        ORDER BY (${opened}<?) DESC,opened DESC LIMIT 1`,
      args: [
        ...(hasReferences ? [asOf] : []),
        cutoff,
        asOf,
        ...(hasMonitoring ? [asOf] : []),
        beforeStart ?? cutoff,
      ],
    });
    return result.rows.length ? getOpeningRound(result.rows[0].opened) : null;
  };
  return {
    recordRecoveryObservation: createRecoveryWriter({ client, initialize, runWriteOperation, now }),
    hasRecoveryOpening: (round, asOf) =>
      runResearchConnectionOperation(
        client,
        async () =>
          ((await hasTable('probabilistic_openings')) &&
            (
              await client.execute({
                sql: 'SELECT 1 FROM probabilistic_openings WHERE starts_at=? AND issued_at<=?',
                args: [round.startsAt, asOf],
              })
            ).rows.length > 0) ||
          ((await hasTable('contextual_snapshots')) &&
            (
              await client.execute({
                sql: "SELECT 1 FROM contextual_snapshots WHERE starts_at=? AND issued_at<=? AND provenance='prospective' LIMIT 1",
                args: [round.startsAt, asOf],
              })
            ).rows.length > 0),
      ),
    readRoundAssessment: (...args) =>
      runResearchConnectionOperation(client, () => readRoundAssessment(...args)),
    readRoundAssessmentHistory: (...args) =>
      runResearchConnectionOperation(client, () => readRoundAssessmentHistory(...args)),
    appendRoundAssessment,
    nextRoundForSettlement: (...args) =>
      runResearchConnectionOperation(client, () => nextRoundForSettlement(...args)),
  };
};
