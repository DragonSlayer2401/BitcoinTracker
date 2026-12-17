import 'server-only';
import { createHash } from 'node:crypto';
import {
  createOpeningReference,
  getOpeningRound,
} from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import {
  createNextRoundDecision,
  assessNextRoundOpening,
  isNextRoundCutoff,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import {
  NO_OPENING_PATTERN,
  SUPPORT_OPENING_VERSION,
} from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import { getOpeningModelVersion } from '../roundLearning/candidateLearning.repository';
import { writeProbabilisticOpening, readShadow } from '../probabilistic/opening.repository';
import { readContextDisplay } from '../contextual/contextual.repository';
import { recordAttempt } from '../probabilistic/receipts.repository';
import {
  getResearchWriteTransaction,
  runResearchConnectionOperation,
} from '../research.connection';
import { openingWarmupMs, selectOpeningInputs } from './openingRoundInputs.service';
import {
  recordOpeningComparison,
  recordOpeningGuardComparison,
} from './openingRoundComparison.repository';
import {
  getCanonicalResearchJson,
  isResearchTimestamp,
  MAXIMUM_RESEARCH_INPUT_BYTES,
  ResearchDataError,
} from '../research.validation';

const validateRound = (round) => {
  const canonical = getOpeningRound(round?.startsAt);
  if (
    !canonical ||
    canonical.startsAt !== round.startsAt ||
    canonical.expiresAt !== round.expiresAt ||
    canonical.key !== round.key
  )
    throw new ResearchDataError('Invalid scheduled opening round.');
  return canonical;
};

const hash = (text) => createHash('sha256').update(text).digest('hex');
const encode = (value) => getCanonicalResearchJson(value, MAXIMUM_RESEARCH_INPUT_BYTES);

const readRecord = async (connection, key, asOf, hasReferences = true) => {
  const { rows } = await connection.execute({
    sql: `SELECT o.technical, o.content_hash, o.issued_at, o.observed_at, d.decision, d.issued_at AS decision_issued_at, g.recorded_at
      ${hasReferences ? ', ref.reference, ref.recorded_at AS reference_recorded_at, ref.starts_at AS reference_starts_at' : ''}
      FROM (SELECT ? AS round_key) r
      LEFT JOIN round_openings o ON o.round_key=r.round_key AND o.issued_at<=?
      LEFT JOIN round_opening_decisions d ON d.round_key=o.round_key AND d.issued_at<=?
      LEFT JOIN round_opening_gaps g ON g.round_key=r.round_key AND g.recorded_at<=?
      ${hasReferences ? 'LEFT JOIN round_opening_references ref ON ref.round_key=r.round_key AND ref.recorded_at<=?' : ''}`,
    args: hasReferences ? [key, asOf, asOf, asOf, asOf] : [key, asOf, asOf, asOf],
  });
  const record = rows[0];
  if (record.recorded_at != null && !record.technical) {
    const checks = await connection.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='round_opening_checks'",
    );
    if (checks.rows.length)
      record.missedReason = (await readOpeningCheck(connection, key))?.reason ?? null;
  }
  return record;
};

const readOpeningCheck = async (connection, key) =>
  (
    await connection.execute({
      sql: 'SELECT first_checked_at, last_checked_at, reason, retry_needed FROM round_opening_checks WHERE round_key=?',
      args: [key],
    })
  ).rows[0];

// Keep only the first poll and the latest blocker. Neither a slower worker nor a
// duplicate response can change an issued call or a finalized miss.
const writeOpeningCheck = (connection, { round, firstCheckedAt, observedAt, reason, retry }) =>
  connection.execute({
    sql: `INSERT INTO round_opening_checks(round_key,first_checked_at,last_checked_at,reason,retry_needed)
      SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM round_openings WHERE round_key=?)
        AND NOT EXISTS (SELECT 1 FROM round_opening_gaps WHERE round_key=?)
      ON CONFLICT(round_key) DO UPDATE SET
        first_checked_at=MIN(first_checked_at,excluded.first_checked_at),
        last_checked_at=MAX(last_checked_at,excluded.last_checked_at),
        reason=CASE WHEN excluded.reason=? OR excluded.last_checked_at>=last_checked_at THEN excluded.reason ELSE reason END,
        retry_needed=MAX(retry_needed,excluded.retry_needed)
      WHERE reason<>? AND (excluded.reason=? OR excluded.retry_needed=1 OR excluded.first_checked_at<first_checked_at)`,
    args: [
      round.key,
      firstCheckedAt,
      observedAt,
      reason,
      Number(retry),
      round.key,
      round.key,
      NO_OPENING_PATTERN,
      NO_OPENING_PATTERN,
      NO_OPENING_PATTERN,
    ],
  });

export { readRecord as readOpeningRecord, getView as getOpeningView };

const getView = (round, record, asOf) => {
  const technical = record.technical ? JSON.parse(record.technical) : null;
  const decision = record.decision ? JSON.parse(record.decision) : null;
  if (
    ['round-opening-decision-v2', 'round-opening-decision-v3'].includes(decision?.schemaVersion) &&
    record.reference
  )
    decision.reference = {
      ...JSON.parse(record.reference),
      recordedAt: record.reference_recorded_at,
    };
  let status = 'awaiting-opening';
  if (decision) status = 'issued';
  else if (technical) status = asOf >= round.expiresAt ? 'missing-reference' : 'awaiting-reference';
  else if (record.recorded_at != null) status = 'missed-opening';
  return {
    round,
    status,
    technical,
    decision,
    technicalObservedAt: record.observed_at ?? null,
    technicalIssuedAt: record.issued_at ?? null,
    missedAt: record.recorded_at ?? null,
    ...(record.missedReason && { missedReason: record.missedReason }),
  };
};

const recordConflict = (transaction, key, kind, contentHash, issuedAt, payload) =>
  transaction.execute({
    sql: `INSERT INTO round_opening_conflicts(round_key,kind,content_hash,observed_at,payload)
      VALUES(?,?,?,?,?) ON CONFLICT(round_key,kind,content_hash) DO NOTHING`,
    args: [key, kind, contentHash, issuedAt, payload],
  });

// A refreshed receipt for the same reference is a retry. A changed target, rule or
// exchange identity is evidence worth retaining independently of the original decision.
const referenceIdentity = (reference) => {
  const {
    ticker,
    eventTicker,
    seriesTicker,
    targetValue,
    comparison,
    roundDigits,
    roundingHalfway,
    version,
  } = reference;
  return JSON.stringify([
    ticker,
    eventTicker,
    seriesTicker,
    targetValue,
    comparison,
    roundDigits,
    roundingHalfway,
    version,
  ]);
};

const recordChangedReference = async (transaction, view, reference, recordedAt, payload) => {
  const identity = referenceIdentity(reference);
  if (identity !== referenceIdentity(view.decision.reference))
    await recordConflict(
      transaction,
      view.round.key,
      'reference',
      hash(identity),
      recordedAt,
      encode(payload),
    );
};

const bindPreRoundReference = async (transaction, view, reference, recordedAt) => {
  if (!reference) return;
  if (view.decision.reference) {
    await recordChangedReference(transaction, view, reference, recordedAt, reference);
    return;
  }
  await transaction.execute({
    sql: 'INSERT INTO round_opening_references(round_key,starts_at,recorded_at,reference) VALUES(?,?,?,?)',
    args: [view.round.key, view.round.startsAt, recordedAt, encode(reference)],
  });
  view.decision.reference = { ...reference, recordedAt };
};

export const createRoundOpeningStore = ({
  client,
  initialize,
  hasTable,
  runWriteOperation,
  now,
}) => {
  const recordOpeningWait = async (check) => {
    const round = validateRound(check.round);
    if (
      !isNextRoundCutoff(round, check.firstCheckedAt) ||
      !isNextRoundCutoff(round, check.observedAt) ||
      check.firstCheckedAt > check.observedAt ||
      check.observedAt > now()
    )
      throw new ResearchDataError('Invalid pre-round check time.');
    await initialize();
    if (check.evidence && check.reason === NO_OPENING_PATTERN)
      return observeOpeningRound({
        round,
        observedAt: check.observedAt,
        comparisonEvidence: check.evidence,
        patternSkip: check,
      });
    return runWriteOperation(async () => {
      const tx = await getResearchWriteTransaction(client);
      try {
        const saved = await writeOpeningCheck(tx, check);
        if (saved.rowsAffected) await recordAttempt(tx, check, now());
        await tx.commit();
        return saved;
      } finally {
        tx.close();
      }
    });
  };

  const readOpeningRound = async (round, asOf = now()) => {
    const schedule = validateRound(round);
    if (!isResearchTimestamp(asOf)) throw new ResearchDataError('Invalid round read time.');
    // Reads, including a selection of a past round, never create tables or opening records.
    if (!(await hasTable('round_openings'))) return null;
    const record = await readRecord(
      client,
      schedule.key,
      asOf,
      await hasTable('round_opening_references'),
    );
    const shadow = (await hasTable('probabilistic_openings'))
      ? await readShadow(client, round.startsAt, asOf)
      : null;
    const contextual = (await hasTable('contextual_snapshots'))
      ? await readContextDisplay(client, round.startsAt, asOf).catch(() => null)
      : null;
    if (
      !contextual &&
      !record.technical &&
      record.recorded_at == null &&
      (!shadow?.direction || asOf >= round.startsAt)
    )
      return null;
    const view = getView(schedule, record, asOf);
    if (shadow) view.probabilistic = shadow;
    if (contextual) Object.assign(view, contextual);
    return view;
  };

  const observeOpeningRound = async ({
    round,
    technical = null,
    comparisonEvidence = null,
    patternSkip = null,
    market = null,
    marketAvailableAt = null,
    observedAt,
  }) => {
    const schedule = validateRound(round);
    const isPreRound = technical?.schemaVersion === 'round-opening-technical-v2';
    if (
      patternSkip &&
      (!isNextRoundCutoff(schedule, observedAt) ||
        patternSkip.reason !== NO_OPENING_PATTERN ||
        patternSkip.round.key !== schedule.key ||
        patternSkip.observedAt !== observedAt ||
        isPreRound)
    )
      throw new ResearchDataError('Invalid pattern skip.');
    if (
      !isResearchTimestamp(observedAt) ||
      (observedAt < schedule.startsAt && !isPreRound && !patternSkip)
    )
      throw new ResearchDataError('Invalid round observation time.');
    if (isPreRound) {
      if (
        technical.roundKey !== schedule.key ||
        !isResearchTimestamp(technical.decisionAt) ||
        technical.decisionAt > observedAt ||
        !createNextRoundDecision(schedule, technical, observedAt)
      )
        throw new ResearchDataError('Invalid pre-round forecast or price cutoff.');
    } else if (technical) {
      throw new ResearchDataError('A current pre-round Coinbase forecast is required.');
    }
    await initialize();
    let comparisonOpeningHash = null;
    const opening = await runWriteOperation(async () => {
      const transaction = await getResearchWriteTransaction(client);
      try {
        // A delayed database lock may outlive a round. Preserve on-time input, but a
        // decision has to qualify at the clock of the authoritative write transaction.
        const issuedAt = now();
        if (!isResearchTimestamp(issuedAt) || issuedAt < observedAt)
          throw new ResearchDataError('The issuing clock precedes the round observation.');
        const key = schedule.key;
        let insertedPreRound = false;
        // A complete chart with no directional pattern is final for this
        // round, including after a restart or a concurrent observation.
        const check = (isPreRound || patternSkip) && (await readOpeningCheck(transaction, key));
        if (check?.reason === NO_OPENING_PATTERN) return { finalReason: NO_OPENING_PATTERN };
        const evaluatedVersion =
          isPreRound && issuedAt < schedule.startsAt
            ? await getOpeningModelVersion(transaction, schedule, technical.decisionAt)
            : null;
        if (
          isPreRound &&
          issuedAt < schedule.startsAt &&
          evaluatedVersion === SUPPORT_OPENING_VERSION
        ) {
          const sample = comparisonEvidence?.sample;
          if (sample?.issue?.decisionAt !== technical.decisionAt)
            throw new ResearchDataError(
              'The active opening rule requires the original price inputs.',
            );
          const { technical: candidate, reason } = assessNextRoundOpening(
            schedule,
            sample,
            sample?.structure,
            comparisonEvidence?.observedPrices,
            SUPPORT_OPENING_VERSION,
          );
          if (reason === NO_OPENING_PATTERN) {
            patternSkip = {
              round: schedule,
              firstCheckedAt: technical.readiness?.firstCheckedAt ?? technical.decisionAt,
              observedAt: technical.decisionAt,
              reason,
              retry: Boolean(technical.readiness?.lastReason),
            };
            technical = null;
          } else {
            if (!candidate) return { waitingReason: reason };
            technical = { ...technical, ...candidate };
          }
        }
        if (isPreRound && technical?.readiness) {
          if (check?.first_checked_at && check.first_checked_at <= technical.decisionAt) {
            const firstCheckedAt = Math.min(
              technical.readiness.firstCheckedAt,
              check.first_checked_at,
            );
            const retried =
              check.retry_needed || firstCheckedAt < technical.readiness.firstCheckedAt;
            technical = {
              ...technical,
              readiness: {
                firstCheckedAt,
                lastReason:
                  technical.readiness.lastReason ??
                  (retried && check.last_checked_at <= technical.decisionAt ? check.reason : null),
              },
            };
          }
        }
        // The immutable call and its price evidence become visible in the same transaction.
        const probabilistic =
          (isPreRound || patternSkip) &&
          (await writeProbabilisticOpening(transaction, {
            round: schedule,
            decisionAt: technical?.decisionAt ?? observedAt,
            issuedAt,
            evidence: comparisonEvidence,
            evaluatedVersion,
            technical,
            reason: patternSkip?.reason,
          }));
        if (patternSkip && !probabilistic?.production) {
          const saved = await writeOpeningCheck(transaction, patternSkip);
          if (!saved.rowsAffected)
            return getView(schedule, await readRecord(transaction, key, issuedAt), issuedAt);
          if (probabilistic && now() >= schedule.startsAt)
            throw new Error('Shadow forecast missed the opening deadline.');
          await transaction.commit();
          return { finalReason: NO_OPENING_PATTERN };
        }
        if (probabilistic?.production) technical = probabilistic.production.technical;
        const preRoundDecision =
          probabilistic?.production?.decision ??
          (isPreRound && createNextRoundDecision(schedule, technical, issuedAt));
        if (preRoundDecision) {
          const proposedTechnical = encode(technical);
          const digest = hash(proposedTechnical);
          const insert = await transaction.execute({
            sql: `INSERT INTO round_openings(round_key,issued_at,observed_at,content_hash,technical)
              SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM round_opening_gaps WHERE round_key=?)
              ON CONFLICT(round_key) DO NOTHING`,
            args: [key, issuedAt, observedAt, digest, proposedTechnical, key],
          });
          if (insert.rowsAffected) {
            await transaction.execute({
              sql: 'INSERT INTO round_opening_decisions(round_key,issued_at,decision) VALUES(?,?,?)',
              args: [key, issuedAt, encode(preRoundDecision)],
            });
            insertedPreRound = true;
          } else {
            const previous = await transaction.execute({
              sql: 'SELECT content_hash FROM round_openings WHERE round_key=?',
              args: [key],
            });
            if (previous.rows.length && previous.rows[0].content_hash !== digest)
              await recordConflict(
                transaction,
                key,
                'technical',
                digest,
                issuedAt,
                proposedTechnical,
              );
          }
        } else if (!isPreRound && observedAt >= schedule.startsAt) {
          await transaction.execute({
            sql: `INSERT INTO round_opening_gaps(round_key,recorded_at)
              SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM round_openings WHERE round_key=?)
              ON CONFLICT(round_key) DO NOTHING`,
            args: [key, issuedAt, key],
          });
        }
        const record = await readRecord(transaction, key, Number.MAX_SAFE_INTEGER);
        const decisionAt = Math.max(issuedAt, now());
        const view = getView(schedule, record, decisionAt);
        if (probabilistic) view.probabilistic = probabilistic.payload;
        else if (!isPreRound) {
          const shadow = await readShadow(transaction, schedule.startsAt, decisionAt);
          if (shadow) view.probabilistic = shadow;
        }
        if (
          view.technical &&
          market &&
          marketAvailableAt <= observedAt &&
          view.technicalIssuedAt <= decisionAt &&
          decisionAt < schedule.expiresAt
        ) {
          if (
            ['round-opening-decision-v2', 'round-opening-decision-v3'].includes(
              view.decision?.schemaVersion,
            )
          ) {
            const reference = createOpeningReference(
              schedule,
              market,
              marketAvailableAt,
              decisionAt,
            );
            await bindPreRoundReference(transaction, view, reference, decisionAt);
          }
        }
        if (insertedPreRound && now() >= schedule.startsAt) {
          // Writing a large snapshot can itself cross the cutoff. Neither half of
          // a new forecast may first become visible with a backdated issue time.
          await transaction.rollback();
          return runResearchConnectionOperation(client, async () =>
            getView(schedule, await readRecord(client, key, now()), now()),
          );
        }
        await transaction.commit();
        if (insertedPreRound && !probabilistic?.production)
          comparisonOpeningHash = record.content_hash;
        return view;
      } finally {
        transaction.close();
      }
    });
    if (comparisonEvidence && comparisonOpeningHash) {
      const input = {
        client,
        now,
        opening,
        openingHash: comparisonOpeningHash,
        evidence: comparisonEvidence,
      };
      await recordOpeningComparison(input).catch(() =>
        console.error('Research comparison unavailable for round ' + schedule.startsAt),
      );
      await recordOpeningGuardComparison(input).catch(() =>
        console.error('Opening guard comparison unavailable for round ' + schedule.startsAt),
      );
    }
    return opening;
  };

  const saveOpeningWarmup = async ({ round, observedAt, evidence }) => {
    const schedule = validateRound(round);
    if (
      !isResearchTimestamp(observedAt) ||
      observedAt < schedule.startsAt - openingWarmupMs ||
      observedAt >= schedule.startsAt ||
      observedAt > now() ||
      !evidence
    )
      throw new ResearchDataError('Invalid pre-opening warmup observation.');
    const incoming = selectOpeningInputs([evidence], observedAt);
    await initialize();
    return runWriteOperation(async () => {
      const transaction = await getResearchWriteTransaction(client);
      try {
        const { rows } = await transaction.execute(
          'SELECT round_key, observed_at, evidence FROM round_opening_warmup WHERE slot=1',
        );
        const current = rows[0];
        const sameRound = current?.round_key === schedule.key;
        if (!sameRound && current?.observed_at >= observedAt) return { written: false };
        const latestAt = sameRound ? Math.max(current.observed_at, observedAt) : observedAt;
        const inputs = sameRound
          ? selectOpeningInputs([JSON.parse(current.evidence), incoming], latestAt)
          : incoming;
        const payload = encode(inputs);
        if (sameRound && latestAt === current.observed_at && payload === current.evidence)
          return { written: false };
        await transaction.execute({
          sql: `INSERT INTO round_opening_warmup(slot,round_key,observed_at,evidence) VALUES(1,?,?,?)
            ON CONFLICT(slot) DO UPDATE SET round_key=excluded.round_key,
            observed_at=excluded.observed_at,evidence=excluded.evidence`,
          args: [schedule.key, latestAt, payload],
        });
        await transaction.commit();
        return { written: true };
      } finally {
        transaction.close();
      }
    });
  };

  const readOpeningWarmup = async (round) => {
    const { key } = validateRound(round);
    if (!(await hasTable('round_opening_warmup'))) return null;
    const { rows } = await client.execute({
      sql: 'SELECT observed_at,evidence FROM round_opening_warmup WHERE slot=1 AND round_key=?',
      args: [key],
    });
    return rows.length
      ? { observedAt: rows[0].observed_at, evidence: JSON.parse(rows[0].evidence) }
      : null;
  };

  return {
    recordOpeningWait,
    readOpeningRound: (...args) =>
      runResearchConnectionOperation(client, () => readOpeningRound(...args)),
    observeOpeningRound,
    saveOpeningWarmup,
    readOpeningWarmup: (round) =>
      runResearchConnectionOperation(client, () => readOpeningWarmup(round)),
  };
};
