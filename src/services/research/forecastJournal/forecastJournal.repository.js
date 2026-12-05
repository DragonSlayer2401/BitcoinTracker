import 'server-only';
import { createHash } from 'node:crypto';
import { isChartCollectorEvent } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';
import {
  classifyRoundOpening,
  resolveRoundOutcome,
} from '@/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  getOpeningRoundContract,
  getStoredRoundContract,
} from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningContract.utils';
import { getOpeningView, readOpeningRecord } from '../openingRound/openingRound.repository';
import {
  getResearchReadTransaction,
  getResearchWriteTransaction,
  runResearchConnectionOperation,
} from '../research.connection';
import { ResearchDataError } from '../researchDataError';
import { chartOutcomeStart, monitoringOutcomePredicate } from './forecastJournal.schema';
import { saveRoundReview, readRoundReviews, recordMissingSchedule } from './roundReview.repository';
import { readLearningSummary } from '../roundLearning/roundLearningSummary.repository';
import { advanceCandidateLearning } from '../roundLearning/candidateLearning.repository';
import {
  findJournalPriceCheck,
  finishOpeningGuardPriceCheck,
  getJournalPriceObservation,
  getJournalScore,
  journalTradeScores,
  readJournalPrices,
  saveJournalPrices,
} from './forecastJournalPrices.repository';

const pageSize = 25;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const emptyJournal = () => ({
  entries: [],
  nextBefore: null,
  accuracy: { correct: 0, incorrect: 0, scored: 0 },
});
const due = `SELECT round_key FROM (SELECT round_key FROM forecast_journal_dirty WHERE refresh_at<=:asOf
  UNION ALL SELECT round_key FROM round_learning_dirty WHERE refresh_at<=:asOf) GROUP BY round_key LIMIT :limit`;

export const getForecastJournalCursor = (value) => {
  if (value == null) return null;
  const time = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (getOpeningRound(time)?.startsAt !== time)
    throw new ResearchDataError('Use a scheduled round start as the journal cursor.');
  return time;
};

const getChartOutcome = (receipt) => {
  if (digest(receipt.payload) !== receipt.content_hash) return null;
  const event = JSON.parse(receipt.payload);
  if (
    event.eventId !== receipt.event_id ||
    event.event !== 'outcome' ||
    event.recordedAt !== receipt.recorded_at ||
    !isChartCollectorEvent(event, event.recorderId)
  )
    return null;
  return {
    source: 'chart_evidence_events',
    contract: event.contract,
    outcome: event.outcome,
    recordedAt: event.recordedAt,
    availableAt: event.recordedAt,
  };
};

const getMonitoringOutcome = (receipt, opening, referenceRow) => {
  const item = JSON.parse(receipt.payload);
  const { round } = opening;
  const outcomeOnly = item.thesis === null && item.outcome != null;
  if (
    item.schemaVersion !== 'round-monitoring-v1' ||
    item.round?.key !== round.key ||
    item.round.startsAt !== round.startsAt ||
    item.round.expiresAt !== round.expiresAt ||
    item.observedAt !== receipt.observed_at ||
    item.issuedAt !== receipt.issued_at ||
    item.observedAt > item.issuedAt ||
    (!outcomeOnly &&
      (item.openingIssuedAt !== opening.technicalIssuedAt ||
        item.openingDecisionAt !== opening.decision?.issuedAt))
  )
    return null;
  let contract = getOpeningRoundContract(opening, item.issuedAt);
  if (
    outcomeOnly &&
    !contract &&
    referenceRow.reference &&
    referenceRow.reference_starts_at === round.startsAt &&
    Number.isSafeInteger(referenceRow.reference_recorded_at) &&
    referenceRow.reference_recorded_at <= item.issuedAt
  ) {
    const reference = JSON.parse(referenceRow.reference);
    if (reference.availableAt <= referenceRow.reference_recorded_at)
      contract = getStoredRoundContract(round, reference, item.issuedAt);
  }
  return {
    source: 'round_monitoring_assessments',
    contract,
    outcome: item.outcome,
    recordedAt: item.issuedAt,
    availableAt: item.issuedAt,
  };
};

const projectRound = async (tx, key, asOf) => {
  const round = getOpeningRound(Number(key.split('/').at(-2)));
  if (round?.key !== key) return null;
  const row = await readOpeningRecord(tx, key, Number.MAX_SAFE_INTEGER);
  let refreshAt = null;
  const available = (time) => {
    if (time == null || time <= asOf) return true;
    refreshAt = Math.min(refreshAt ?? time, time);
    return false;
  };
  if (!available(row.issued_at)) row.technical = null;
  if (!available(row.decision_issued_at)) row.decision = null;
  if (!available(row.reference_recorded_at)) row.reference = null;
  if (!available(row.recorded_at)) row.recorded_at = null;
  // A corrupt imported opening belongs in the coverage report. It cannot be scored.
  let intact =
    (!row.technical || digest(row.technical) === row.content_hash) &&
    (!row.reference ||
      (row.reference_starts_at === round.startsAt &&
        row.reference_recorded_at >= row.decision_issued_at));
  let opening;
  try {
    opening = getOpeningView(round, row, asOf);
  } catch {
    intact = false;
    opening = getOpeningView(round, {}, asOf);
  }
  const omit = async () => {
    await tx.execute({
      sql: 'DELETE FROM forecast_journal WHERE starts_at=?',
      args: [round.startsAt],
    });
    return refreshAt;
  };
  const issue = intact
    ? classifyRoundOpening({ opening, decisionRecordedAt: row.decision_issued_at }, asOf)
    : { status: 'invalid', side: null };

  const [assessments, chartReceipts, conflicts] = await tx.batch([
    {
      sql: `SELECT observed_at,issued_at,payload FROM round_monitoring_assessments
        WHERE round_key=? AND ${monitoringOutcomePredicate}`,
      args: [key],
    },
    {
      sql: `SELECT event_id,recorded_at,payload,content_hash FROM chart_evidence_events
        WHERE event='outcome' AND ${chartOutcomeStart}=?`,
      args: [round.startsAt],
    },
    {
      sql: "SELECT kind,observed_at AS observedAt FROM round_opening_conflicts WHERE round_key=? AND kind='reference'",
      args: [key],
    },
  ]);
  const record = {
    opening,
    decisionRecordedAt: row.decision_issued_at,
    outcomes: [
      ...chartReceipts.rows.filter((item) => available(item.recorded_at)).map(getChartOutcome),
      ...assessments.rows
        .filter((item) => available(item.issued_at))
        .map((item) => getMonitoringOutcome(item, opening, row)),
    ].filter(Boolean),
    conflicts: conflicts.rows.filter((item) => available(item.observedAt)),
  };
  const resolution = resolveRoundOutcome(record, asOf);
  if (
    row.technical ||
    row.recorded_at != null ||
    resolution.status === 'verified' ||
    asOf >= round.startsAt
  ) {
    await saveRoundReview(tx, { opening, issue, resolution, asOf });
    available(round.expiresAt);
  }
  if (issue.status !== 'issued' || resolution.status === 'conflicting') return omit();
  const outcome =
    resolution.status === 'verified' ? (resolution.outcome.result === 'yes' ? 'UP' : 'DOWN') : null;
  const prediction = issue.side;
  // An unbound pre-round call may acquire its exchange identity later through a
  // verified official settlement for that exact schedule.
  const reference = opening.decision.reference;
  const bound =
    reference &&
    Number.isSafeInteger(reference.receivedAt) &&
    reference.receivedAt > 0 &&
    reference.receivedAt <= reference.marketReceivedAt &&
    reference.marketReceivedAt <= reference.availableAt
      ? getOpeningRoundContract(opening, asOf)
      : null;
  const ticker = resolution.contract?.ticker ?? bound?.ticker ?? null;
  const prices = await readJournalPrices(tx, round, ticker);
  const { status, reason } = getJournalScore(prediction, outcome, prices);
  await tx.execute({
    sql: `INSERT INTO forecast_journal(starts_at,expires_at,prediction,outcome,status,issued_at,ticker,result_reason) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(starts_at) DO UPDATE SET prediction=excluded.prediction,outcome=excluded.outcome,status=excluded.status,issued_at=excluded.issued_at,
      price_attempt_at=CASE WHEN ticker IS excluded.ticker THEN price_attempt_at END,ticker=excluded.ticker,result_reason=excluded.result_reason`,
    args: [
      round.startsAt,
      round.expiresAt,
      prediction,
      outcome,
      status,
      row.decision_issued_at,
      ticker,
      reason,
    ],
  });
  await finishOpeningGuardPriceCheck(tx, round.startsAt, prediction, outcome, prices);
  return refreshAt;
};

const refreshJournal = async (client, asOf) => {
  const tx = await getResearchWriteTransaction(client);
  try {
    const { rows } = await tx.execute({ sql: due, args: { asOf, limit: 4 } });
    for (const { round_key: key } of rows) {
      const next = await projectRound(tx, key, asOf);
      await tx.execute({
        sql: 'DELETE FROM forecast_journal_dirty WHERE round_key=?',
        args: [key],
      });
      await tx.execute(
        next == null
          ? { sql: 'DELETE FROM round_learning_dirty WHERE round_key=?', args: [key] }
          : {
              sql: `INSERT INTO round_learning_dirty(round_key,refresh_at) VALUES(?,?)
            ON CONFLICT(round_key) DO UPDATE SET refresh_at=excluded.refresh_at`,
              args: [key, next],
            },
      );
    }
    await tx.commit();
  } finally {
    tx.close();
  }
};

export const createForecastJournalStore = ({ client, initialize, hasTable, now }) => {
  const withCurrentJournal = async (operation, emptyValue, write = false) => {
    const hasOpenings = await runResearchConnectionOperation(
      client,
      async () => (await hasTable('round_openings')) || (await hasTable('round_opening_gaps')),
    );
    if (!hasOpenings) return emptyValue;
    await initialize();
    const asOf = now();
    for (;;) {
      const tx = write
        ? await getResearchWriteTransaction(client)
        : await getResearchReadTransaction(client);
      try {
        if (!(await tx.execute({ sql: due, args: { asOf, limit: 1 } })).rows.length) {
          const value = await operation(tx, asOf);
          if (write) await tx.commit();
          return value;
        }
      } finally {
        tx.close();
      }
      await refreshJournal(client, asOf);
    }
  };
  const readForecastJournal = async ({ before = null, view = null } = {}) => {
    const cursor = getForecastJournalCursor(before);
    const callsOnly = view === 'calls';
    const scores = callsOnly ? `(${journalTradeScores})` : 'forecast_journal';
    const reason = callsOnly
      ? "CASE status WHEN 'correct' THEN 'price_threshold' WHEN 'incorrect' THEN 'threshold_missed' END"
      : 'result_reason';
    const journal = await withCurrentJournal(async (tx, asOf) => {
      const [counts, page] = await tx.batch([
        `SELECT status,COUNT(*) AS n FROM ${scores} WHERE status IN ('correct','incorrect') GROUP BY status`,
        {
          sql: `SELECT starts_at AS startsAt,expires_at AS expiresAt,prediction,outcome,status,issued_at AS issuedAt,
                ${reason} AS resultReason,
                CASE WHEN status <> 'pending' THEN NULL
                     WHEN starts_at > :asOf THEN 'before_open'
                     WHEN expires_at > :asOf THEN 'round_open'
                     WHEN ticker IS NULL THEN 'awaiting_contract'
                     WHEN :usesSettlement AND outcome IS NULL THEN 'awaiting_settlement'
                     ELSE 'awaiting_trade_history' END AS pendingReason
              FROM ${scores} ${cursor == null ? '' : 'WHERE starts_at<:cursor'} ORDER BY starts_at DESC LIMIT :limit`,
          args: {
            asOf,
            usesSettlement: Number(!callsOnly),
            ...(cursor != null && { cursor }),
            limit: pageSize + 1,
          },
        },
      ]);
      const accuracy = emptyJournal().accuracy;
      for (const { status, n } of counts.rows) {
        accuracy[status] = n;
        accuracy.scored += n;
      }
      const entries = page.rows.slice(0, pageSize);
      const calls = {
        accuracy,
        entries,
        nextBefore: page.rows.length > pageSize ? entries.at(-1).startsAt : null,
      };
      if (callsOnly) return calls;
      return {
        ...calls,
        ...(await readRoundReviews(tx, cursor, pageSize, asOf)),
        ...(cursor == null && { learning: await readLearningSummary(tx, asOf) }),
      };
    }, null);
    if (journal) return journal;
    if (callsOnly) return emptyJournal();
    return {
      ...emptyJournal(),
      reviews: [],
      reviewNextBefore: null,
      ...(cursor == null && { learning: await readLearningSummary(null, now()) }),
    };
  };
  const recordForecastJournalPrices = async (input) => {
    const observation = getJournalPriceObservation(input, now());
    return withCurrentJournal(
      (tx) => saveJournalPrices(tx, observation),
      { recorded: false },
      true,
    );
  };
  const nextForecastJournalPriceCheck = async () => {
    if (!(await withCurrentJournal(findJournalPriceCheck, null))) return null;
    // Recheck inside the write transaction: independent schedulers cannot claim
    // the same attempt, and a failed network fetch leaves room for the next round.
    return withCurrentJournal(
      async (tx, asOf) => {
        const candidate = await findJournalPriceCheck(tx, asOf);
        if (candidate)
          await tx.execute({
            sql: 'UPDATE forecast_journal SET price_attempt_at=? WHERE starts_at=?',
            args: [asOf, candidate.startsAt],
          });
        return candidate;
      },
      null,
      true,
    );
  };
  const maintainRoundReviews = async () => {
    // Flush stored evidence before advancing the schedule then flush gaps added by this pass.
    await withCurrentJournal(recordMissingSchedule, null, true);
    return withCurrentJournal(
      async (tx, asOf) => {
        await advanceCandidateLearning(tx, asOf, now);
        const { rows } = await tx.execute({
          sql: `SELECT r.starts_at AS startsAt,r.expires_at AS expiresAt FROM round_learning_reviews r
          LEFT JOIN forecast_journal j ON j.starts_at=r.starts_at
          WHERE r.outcome_status='unresolved' AND r.expires_at<=? AND j.ticker IS NULL
          AND (r.settlement_attempt_at IS NULL OR r.settlement_attempt_at<=?)
          ORDER BY r.settlement_attempt_at ASC,r.starts_at DESC LIMIT 1`,
          args: [asOf, asOf - 5 * 60_000],
        });
        const round = rows[0];
        if (round)
          await tx.execute({
            sql: 'UPDATE round_learning_reviews SET settlement_attempt_at=? WHERE starts_at=?',
            args: [asOf, round.startsAt],
          });
        return round ?? null;
      },
      null,
      true,
    );
  };
  return {
    readForecastJournal,
    recordForecastJournalPrices,
    nextForecastJournalPriceCheck,
    maintainRoundReviews,
  };
};
