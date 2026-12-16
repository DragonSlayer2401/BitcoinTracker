import 'server-only';
import {
  INCUMBENT_OPENING_VERSION,
  LEGACY_INCUMBENT_OPENING_VERSION,
  LEGACY_SUPPORT_OPENING_VERSION,
  SUPPORT_OPENING_VERSION,
  SUPPORT_TRIAL_START,
} from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import {
  getOpeningRound,
  nextRoundLeadMs,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  getSupportTrialWindow,
  summarizeSupportTrial,
} from '@/features/ForecastResearch/features/DirectionalLearning/utils/supportTrial.utils';

const versions = [
  INCUMBENT_OPENING_VERSION,
  SUPPORT_OPENING_VERSION,
  LEGACY_INCUMBENT_OPENING_VERSION,
  LEGACY_SUPPORT_OPENING_VERSION,
];
// Keep the recorded promotion or rollback, but always enforce today's pattern rule.
const activeVersionFor = (version) =>
  version === SUPPORT_OPENING_VERSION || version === LEGACY_SUPPORT_OPENING_VERSION
    ? SUPPORT_OPENING_VERSION
    : INCUMBENT_OPENING_VERSION;

const getHistory = async (tx, asOf) =>
  (
    await tx.execute({
      sql: `SELECT version,action,recorded_at AS recordedAt,effective_open AS effectiveOpen,reason
    FROM opening_model_history WHERE recorded_at<=? AND version IN (?,?,?,?) ORDER BY sequence`,
      args: [asOf, ...versions],
    })
  ).rows;

export const getOpeningModelVersion = async (tx, round, decisionAt) => {
  if (round.startsAt < SUPPORT_TRIAL_START) return INCUMBENT_OPENING_VERSION;
  const { rows } = await tx.execute({
    sql: `SELECT version FROM opening_model_history WHERE recorded_at<=? AND effective_open<=? AND version IN (?,?,?,?)
      ORDER BY sequence DESC LIMIT 1`,
    args: [decisionAt, round.startsAt, ...versions],
  });
  return activeVersionFor(rows[0]?.version);
};

const latestBlock = async (tx, asOf) => {
  const { rows } = await tx.execute({
    sql: 'SELECT summary FROM coinbase_opening_trial_blocks WHERE evaluated_at<=? ORDER BY block DESC LIMIT 1',
    args: [asOf],
  });
  return rows.length ? JSON.parse(rows[0].summary) : null;
};

const scoreBlock = async (tx, block, asOf) => {
  const { startAt, endAt } = getSupportTrialWindow(block);
  if (asOf < startAt) return summarizeSupportTrial([], block, asOf);
  const hasPairs =
    (
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='round_opening_guard_comparisons'",
      )
    ).rows.length > 0;
  const prefix = getOpeningRound(startAt).key.split('/').slice(0, -2).join('/') + '/';
  const { rows } = await tx.execute({
    sql: `WITH RECURSIVE opens(at) AS (
      VALUES(:start) UNION ALL SELECT at+:duration FROM opens WHERE at+:duration<:end AND at+:duration<=:asOf
    ), schedule AS (SELECT at,:prefix||CAST(at AS INTEGER)||'/'||CAST(at+:duration AS INTEGER) AS round_key FROM opens)
    SELECT s.at AS startsAt, s.round_key AS roundKey, json_extract(r.payload,'$.cutoffAt') AS cutoff,
      CASE WHEN r.issue_status='issued' AND d.issued_at=json_extract(r.payload,'$.issuedAt') THEN r.prediction END AS live,
      json_extract(r.payload,'$.rule') AS rule,json_extract(r.payload,'$.modelVersion') AS version,
      CASE WHEN s.at+:duration<=:asOf AND r.outcome_status='verified'
        AND json_extract(r.payload,'$.officialAvailableAt')<=:asOf THEN r.outcome END AS outcome,
      p.high_yes_micros,p.low_yes_micros,p.complete,
      ${hasPairs ? 'c.comparison' : 'NULL'} AS comparison
    FROM schedule s
    LEFT JOIN round_learning_reviews r ON r.starts_at=s.at AND r.expires_at=s.at+:duration
      AND NOT EXISTS (SELECT 1 FROM forecast_journal_dirty q WHERE q.round_key=s.round_key AND q.refresh_at<=:asOf)
      AND NOT EXISTS (SELECT 1 FROM round_learning_dirty q WHERE q.round_key=s.round_key AND q.refresh_at<=:asOf)
    LEFT JOIN round_openings o ON o.round_key=s.round_key
      AND o.issued_at>=s.at-:lead AND o.issued_at<s.at AND o.observed_at<=o.issued_at
      AND json_extract(r.payload,'$.cutoffAt') BETWEEN s.at-:lead AND o.observed_at
    LEFT JOIN round_opening_decisions d ON d.round_key=o.round_key AND d.issued_at=o.issued_at
    LEFT JOIN forecast_journal j ON j.starts_at=s.at AND j.expires_at=s.at+:duration
      AND j.prediction=r.prediction AND j.issued_at=d.issued_at
    LEFT JOIN forecast_journal_prices p ON p.starts_at=j.starts_at AND p.expires_at=j.expires_at
      AND p.ticker=j.ticker AND p.through_at>j.starts_at AND p.through_at<=MIN(:asOf,j.expires_at)
      AND (p.complete=0 OR p.through_at=j.expires_at)
    ${
      hasPairs
        ? `LEFT JOIN round_opening_guard_comparisons c ON c.round_key=d.round_key
      AND c.opening_hash=o.content_hash AND c.issued_at>=d.issued_at AND c.issued_at<s.at`
        : ''
    }
    ORDER BY s.at`,
    args: {
      start: startAt,
      end: endAt,
      asOf,
      duration: openingRoundDurationMs,
      lead: nextRoundLeadMs,
      prefix,
    },
  });
  return summarizeSupportTrial(
    rows.map((row) => {
      let pair;
      try {
        pair = JSON.parse(row.comparison);
      } catch {
        /* A damaged comparison is missing. */
      }
      const valid =
        row.live &&
        pair?.schemaVersion === 'opening-guards-v1' &&
        pair.roundKey === row.roundKey &&
        pair.decisionAt === row.cutoff &&
        pair.incumbent?.side === row.live &&
        pair.incumbent?.rule === row.rule &&
        pair.incumbent?.sourceId === 'coinbase-btc-usd' &&
        pair.observedSupport?.sourceId === 'coinbase-btc-usd' &&
        pair.observedSupport?.modelVersion === SUPPORT_OPENING_VERSION &&
        typeof pair.observedSupport.rule === 'string' &&
        ['UP', 'DOWN'].includes(pair.observedSupport.side);
      return { ...row, prices: row, candidate: valid ? pair.observedSupport.side : null };
    }),
    block,
    asOf,
  );
};

export const readCandidateLearning = async (tx, asOf) => {
  const previousBlock = tx ? await latestBlock(tx, asOf) : null;
  const history = tx ? await getHistory(tx, asOf) : [];
  const lastChange = history.at(-1);
  const activeVersion = activeVersionFor(
    history.findLast((row) => row.effectiveOpen <= asOf)?.version,
  );
  // Keep the frozen evidence for the deployment available after switching versions.
  const first = getSupportTrialWindow(1);
  const emptyRows = [];
  if (!tx)
    for (let at = first.startAt; at <= asOf && at < first.endAt; at += openingRoundDurationMs)
      emptyRows.push({ startsAt: at });
  const report =
    lastChange && previousBlock
      ? previousBlock
      : tx
        ? await scoreBlock(tx, (previousBlock?.block ?? 0) + 1, asOf)
        : summarizeSupportTrial(emptyRows, 1, asOf);
  return {
    ...report,
    decision: lastChange?.action ?? report.decision,
    activeVersion,
    history,
    previousBlock,
  };
};

const scheduleVersion = async (tx, version, action, asOf, reason) => {
  // The entire issuance minute of the effective round must still lie in the future.
  const effectiveOpen = getOpeningRound(asOf + nextRoundLeadMs).expiresAt;
  await tx.execute({
    sql: 'INSERT INTO opening_model_history(version,action,recorded_at,effective_open,reason) VALUES(?,?,?,?,?)',
    args: [version, action, asOf, effectiveOpen, reason],
  });
  return { version, action, recordedAt: asOf, effectiveOpen, reason };
};

export const advanceCandidateLearning = async (tx, asOf, now = Date.now) => {
  if (asOf < getSupportTrialWindow(1).evaluateAt) return;
  // A recorder waiting on another writer may carry an earlier review cutoff.
  // Respect every committed transition, including a newer one than that cutoff.
  if ((await getHistory(tx, Number.MAX_SAFE_INTEGER)).length) return;
  const previous = await latestBlock(tx, Number.MAX_SAFE_INTEGER);
  const block = (previous?.block ?? 0) + 1;
  if (asOf < getSupportTrialWindow(block).evaluateAt) return;
  const summary = await scoreBlock(tx, block, asOf);
  const evaluatedAt = Math.max(asOf, now());
  await tx.execute({
    sql: 'INSERT INTO coinbase_opening_trial_blocks(block,evaluated_at,summary) VALUES(?,?,?)',
    args: [block, evaluatedAt, JSON.stringify(summary)],
  });
  if (summary.decision === 'eligible')
    await scheduleVersion(
      tx,
      SUPPORT_OPENING_VERSION,
      'promoted',
      Math.max(evaluatedAt, now()),
      'Registered official settlement criteria met in block ' + block,
    );
};

export const rollbackOpeningModel = async (tx, asOf, reason) => {
  const last = (await getHistory(tx, asOf)).at(-1);
  if (!last || last.action === 'rolled_back') return null;
  if (typeof reason !== 'string' || !reason.trim()) throw new Error('Supply a rollback reason.');
  return scheduleVersion(tx, INCUMBENT_OPENING_VERSION, 'rolled_back', asOf, reason.trim());
};
