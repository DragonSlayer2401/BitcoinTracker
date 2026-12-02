import 'server-only';
import { getResearchWriteTransaction } from '../research.connection';
import {
  getCanonicalResearchJson,
  getResearchPage,
  isResearchTimestamp,
  ResearchDataError,
} from '../research.validation';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';

const decode = (row) => (row ? JSON.parse(row.payload) : null);
const latest = async (connection, key, asOf) =>
  decode(
    (
      await connection.execute({
        sql: 'SELECT payload FROM round_monitoring_assessments WHERE round_key=? AND issued_at<=? ORDER BY observed_at DESC LIMIT 1',
        args: [key, asOf],
      })
    ).rows[0],
  );

// Save a regular ten-second observation and any intervening change in advice,
// technical risk, support for recovery, position or official outcome immediately.
const stateOf = (item) =>
  JSON.stringify([
    item.openingDecisionAt,
    item.thesis.status,
    item.thesis.reason,
    item.thesis.regime,
    item.thesis.strongFailure,
    item.thesis.recovery?.status,
    item.outcome?.result,
    item.thesis.evidence?.formation?.currentState,
    item.thesis.evidence?.openingChartFormations?.primary?.currentState,
    item.thesis.evidence?.openingChartFormations?.changes?.map((change) => [
      change.id,
      change.intervalSeconds,
      change.currentState,
    ]),
    item.thesis.evidence?.opposingFormation?.id,
    item.thesis.evidence?.opposingFormation?.state,
    item.thesis.evidence?.boundaries?.map((boundary) => [
      boundary.id,
      boundary.breached,
      boundary.brokeAt,
      boundary.reclaimedAt,
      boundary.failedReclaimAt,
      boundary.tracked?.role,
      boundary.tracked?.changedAt,
    ]),
    item.positions.map((position) => [
      position.account,
      position.positionId,
      position.side,
      position.quantity,
      position.availableQuantity,
      position.holdingStatus,
      position.action,
      position.reason,
      position.evidenceStatus,
      position.fillId,
      position.noFillId,
      position.exitFillId,
      position.settlementId,
      position.action?.startsWith('SELL') ? getCanonicalResearchJson(position.economics) : null,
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
    return {
      rows: page.map(decode),
      nextCursor: rows.length > limit ? String(page.at(-1).sequence) : null,
      ...(includePrevious && { previous: decode(predecessor) }),
    };
  };
  // Compute only from already acquired evidence and the committed predecessor.
  // The callback is synchronous. No market or account I/O occurs under the lock.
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
        const current = assess(previous, issuedAt);
        if (
          !current ||
          (issuedAt >= opening.round.expiresAt && observedAt < opening.round.expiresAt)
        )
          return previous;
        // A ledger fill or payout can be recorded after publication. Preserve the
        // first verified exchange result and append only a newly observed account change.
        if (previous?.outcome) {
          if (current.outcome?.result !== previous.outcome.result) return previous;
          current.outcome = previous.outcome;
          if (stateOf(previous) === stateOf(current)) return previous;
        }
        if (
          previous &&
          Math.floor(observedAt / 10_000) === Math.floor(previous.observedAt / 10_000) &&
          stateOf(previous) === stateOf(current)
        )
          return previous;
        const reconciled =
          current.outcome &&
          current.positions.every(
            (position) =>
              position.evidenceStatus === 'available' &&
              !['held', 'pending'].includes(position.holdingStatus),
          );
        await tx.execute({
          sql: 'INSERT INTO round_monitoring_assessments (round_key,observed_at,issued_at,reconciled,payload) VALUES (?,?,?,?,?)',
          args: [
            key,
            observedAt,
            issuedAt,
            Number(Boolean(reconciled)),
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
        WHERE ${opened}<? AND d.issued_at<=?
        ${hasReferences ? "AND (r.round_key IS NOT NULL OR json_extract(d.decision,'$.schemaVersion') IS NOT 'round-opening-decision-v2')" : ''}
        ${hasMonitoring ? 'AND NOT EXISTS (SELECT 1 FROM round_monitoring_assessments a WHERE a.round_key=o.round_key AND a.reconciled=1 AND a.issued_at<=?)' : ''}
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
    readRoundAssessment,
    readRoundAssessmentHistory,
    appendRoundAssessment,
    nextRoundForSettlement,
  };
};
