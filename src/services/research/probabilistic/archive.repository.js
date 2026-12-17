import 'server-only';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getStoredRoundContract } from '@/features/Forecasting/features/RoundForecast/utils/roundOpeningContract.utils';
import { isVerifiedKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { reconstructChart } from '@/features/Forecasting/features/ProbabilisticForecast/utils/reconstructedFeatures.utils';
import { digest } from './receipts.repository';

const classify = (row, asOf) => {
  const round = getOpeningRound(row.starts_at);
  const partial = (reason) => ({ startsAt: row.starts_at, reason, category: 'partial' });
  if (!row.technical || row.technical === 'null')
    return { startsAt: row.starts_at, category: 'unusable', reason: 'no_opening_inputs' };
  if (digest(row.technical) !== row.content_hash || row.conflicted)
    return {
      startsAt: row.starts_at,
      category: 'unusable',
      reason: 'damaged_or_conflicting_opening',
    };
  const technical = JSON.parse(row.technical);
  const decisionAt = technical.decisionAt;
  if (
    technical.provenance !== 'original-recording' ||
    technical.roundKey !== round.key ||
    technical.schemaVersion !== 'round-opening-technical-v2' ||
    row.issue_status !== 'issued'
  )
    return partial('unsupported_record');
  if (
    !Number.isSafeInteger(decisionAt) ||
    decisionAt < round.startsAt - 60000 ||
    decisionAt > row.issued_at ||
    row.issued_at >= round.startsAt ||
    !Number.isSafeInteger(technical.inputAvailability?.candlesAt) ||
    Object.values(technical.inputAvailability).some(
      (at) => at !== null && (!Number.isSafeInteger(at) || at <= 0 || at > decisionAt),
    )
  )
    return partial('invalid_input_clock');
  const features = reconstructChart(technical, decisionAt);
  if (!features) return partial('missing_comparable_chart');
  const review = JSON.parse(row.payload);
  const official = review.officialReceipt;
  const contract = getStoredRoundContract(round, row.reference && JSON.parse(row.reference), asOf);
  const settledAt = Math.max(row.recorded_at, review.officialAvailableAt);
  if (
    row.dirty ||
    row.outcome_status !== 'verified' ||
    !contract ||
    row.starts_at !== row.reference_start ||
    !Number.isSafeInteger(settledAt) ||
    settledAt > asOf ||
    !isVerifiedKalshiOutcome(official, contract, review.officialAvailableAt) ||
    row.outcome !== (official.result === 'yes' ? 'UP' : 'DOWN') ||
    official.observedPrice >= contract.target !== (row.outcome === 'UP')
  )
    return partial('missing_verified_label');
  return {
    ...round,
    category: 'reconstructed',
    features,
    decisionAt,
    settledAt,
    outcome: row.outcome,
    sourceHash: row.content_hash,
    settlementHash: digest(
      JSON.stringify([row.reference, official, review.officialAvailableAt, row.recorded_at]),
    ),
  };
};

// End the archive before the first native packet. Live rounds can never be
// counted again as historical examples, even when a native receipt is damaged.
export const readArchive = async (tx, asOf) => {
  const {
    rows: [{ first }],
  } = await tx.execute({
    sql: 'SELECT MIN(starts_at) AS first FROM probabilistic_openings WHERE issued_at<=?',
    args: [asOf],
  });
  const archive = [];
  let after = 0;
  for (;;) {
    const { rows } = await tx.execute({
      sql: `WITH reviews AS (SELECT *, 'kalshi/KXBTC15M/BTC-USD/'||starts_at||'/'||expires_at AS key
 FROM round_learning_reviews WHERE starts_at>:after AND starts_at<:first AND expires_at<=:at ORDER BY starts_at LIMIT 32)
 SELECT r.starts_at,r.payload,r.issue_status,r.outcome_status,r.outcome,
 o.technical,o.content_hash,o.issued_at,ref.reference,ref.starts_at AS reference_start,ref.recorded_at,
 EXISTS(SELECT 1 FROM round_opening_conflicts c WHERE c.round_key=r.key AND c.observed_at<=:at) AS conflicted,
 EXISTS(SELECT 1 FROM round_learning_dirty d WHERE d.round_key=r.key AND d.refresh_at<=:at) OR
 EXISTS(SELECT 1 FROM forecast_journal_dirty d WHERE d.round_key=r.key AND d.refresh_at<=:at) AS dirty
 FROM reviews r LEFT JOIN round_openings o ON o.round_key=r.key AND o.issued_at<=:at
 LEFT JOIN round_opening_references ref ON ref.round_key=r.key AND ref.recorded_at<=:at ORDER BY r.starts_at`,
      args: { after, first: first ?? asOf, at: asOf },
    });
    for (const row of rows) {
      try {
        archive.push(classify(row, asOf));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        archive.push({
          startsAt: row.starts_at,
          category: 'unusable',
          reason: 'unreadable_record',
        });
      }
    }
    if (rows.length < 32) break;
    after = rows.at(-1).starts_at;
  }
  return archive;
};
