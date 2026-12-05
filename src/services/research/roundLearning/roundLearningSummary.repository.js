import 'server-only';
import { getAccuracyScore } from '@/features/ForecastResearch/features/DirectionalLearning/utils/accuracyScore.utils';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { readCandidateLearning } from './candidateLearning.repository';

// Include every closed scheduled round in coverage. Compare direction only when
// both an on-time call and a verified settlement exist. Missing rows on either
// side leave the round unscored.
export const readLearningSummary = async (tx, asOf) => {
  if (!tx)
    return {
      scheduled: 0,
      awaitingReview: 0,
      since: null,
      missing: 0,
      unresolved: 0,
      official: getAccuracyScore(0, 0),
      recurring: [],
      warning: {},
      shock: {},
      candidate: await readCandidateLearning(null, asOf),
    };
  const eligible = "issue_status='issued' AND outcome_status='verified'";
  const [coverage, rules, observations] = await tx.batch([
    {
      sql: `SELECT COUNT(*) AS reviewed, MIN(starts_at) AS since,
        COUNT(CASE WHEN issue_status<>'issued' THEN 1 END) AS missing,
        COUNT(CASE WHEN outcome_status<>'verified' THEN 1 END) AS unresolved,
        COUNT(CASE WHEN ${eligible} THEN 1 END) AS scored,
        COUNT(CASE WHEN ${eligible} AND prediction=outcome THEN 1 END) AS correct
        FROM round_learning_reviews WHERE expires_at<=?`,
      args: [asOf],
    },
    {
      sql: `SELECT json_extract(payload,'$.modelVersion') AS modelVersion,
        json_extract(payload,'$.rule') AS rule, prediction, COUNT(*) AS scored,
        SUM(prediction=outcome) AS correct
        FROM round_learning_reviews WHERE expires_at<=? AND ${eligible}
        GROUP BY modelVersion,rule,prediction
        HAVING scored-correct>=2 ORDER BY (scored-correct) DESC, scored DESC,modelVersion,rule,prediction`,
      args: [asOf],
    },
    {
      sql: `SELECT json_extract(payload,'$.analysis.warning.status') AS warning,
        json_extract(payload,'$.analysis.shock.status') AS shock, COUNT(*) AS n
        FROM round_learning_reviews WHERE expires_at<=? AND issue_status='issued'
        GROUP BY warning,shock`,
      args: [asOf],
    },
  ]);
  const { reviewed, since, missing, unresolved, correct, scored } = coverage.rows[0];
  const scheduled = since == null ? 0 : Math.floor((asOf - since) / openingRoundDurationMs);
  const evidence = { warning: {}, shock: {} };
  for (const row of observations.rows) {
    for (const [key, counts] of Object.entries(evidence)) {
      const status = row[key] ?? 'unknown';
      counts[status] = (counts[status] ?? 0) + row.n;
    }
  }
  return {
    scheduled,
    awaitingReview: scheduled - reviewed,
    since,
    missing,
    unresolved,
    official: getAccuracyScore(correct, scored),
    recurring: rules.rows,
    ...evidence,
    candidate: await readCandidateLearning(tx, asOf),
  };
};
