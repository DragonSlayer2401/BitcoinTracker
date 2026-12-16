import 'server-only';
import { createNextRoundComparison } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundCandidate.utils';
import { isDownContinuationComparison } from '@/features/Forecasting/features/RoundForecast/utils/downContinuationComparison.utils';
import {
  createOpeningGuardComparison,
  isNextRoundCutoff,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getResearchWriteTransaction } from '../research.connection';
import { getCanonicalResearchJson } from '../research.validation';

// Only the winning recorder has the original input packet. Store its research pair
// after the live call commits, under a separate deadline and immutable key.
const writeComparison = async ({ client, now, opening, openingHash }, table, comparison) => {
  const { round, technicalIssuedAt } = opening;
  const payload = getCanonicalResearchJson(comparison);
  const transaction = await getResearchWriteTransaction(client);
  try {
    const issuedAt = now();
    if (issuedAt < technicalIssuedAt || !isNextRoundCutoff(round, issuedAt)) return;
    // Creating the optional research table never requires a journal migration.
    await transaction.execute(`CREATE TABLE IF NOT EXISTS ${table} (
      round_key TEXT PRIMARY KEY REFERENCES round_openings(round_key),
      opening_hash TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      comparison TEXT NOT NULL
    )`);
    const insert = await transaction.execute({
      sql: `INSERT INTO ${table}(round_key, opening_hash, issued_at, comparison)
        VALUES (?, ?, ?, ?) ON CONFLICT(round_key) DO NOTHING`,
      args: [round.key, openingHash, issuedAt, payload],
    });
    if (insert.rowsAffected && comparison.schemaVersion === 'opening-guards-v1') {
      await transaction.execute({
        sql: `INSERT INTO round_learning_dirty(round_key,refresh_at) VALUES(?,0)
          ON CONFLICT(round_key) DO UPDATE SET refresh_at=0`,
        args: [round.key],
      });
    }
    if (now() < round.startsAt) await transaction.commit();
  } finally {
    transaction.close();
  }
};

export const recordOpeningComparison = async (input) => {
  const { round, technical } = input.opening;
  if (!isNextRoundCutoff(round, input.now())) return;
  const comparison = createNextRoundComparison(round, technical.decisionAt, input.evidence);
  if (
    comparison?.schemaVersion !== 'next-round-comparison-v1' ||
    comparison.roundKey !== round.key ||
    comparison.decisionAt !== technical.decisionAt ||
    !['UP', 'DOWN'].includes(comparison.incumbent?.side) ||
    !['UP', 'DOWN'].includes(comparison.candidate?.side)
  )
    throw new Error('Missing paired pre-open forecast.');
  await writeComparison(input, 'round_opening_comparisons', comparison);
};

export const recordOpeningGuardComparison = async (input) => {
  const { round, technical } = input.opening;
  const { sample, observedPrices } = input.evidence;
  if (!sample || !isNextRoundCutoff(round, input.now())) return;
  const comparison = createOpeningGuardComparison(
    round,
    sample,
    sample.structure,
    observedPrices,
    technical.modelVersion,
    input.evidence.marketData,
  );
  if (!isDownContinuationComparison(comparison, technical))
    throw new Error('Opening guards could not reproduce the issued forecast.');
  // Keep the exact minute receipts in the optional research row, outside the
  // live decision and the payload served to every dashboard poll.
  const { regimeMinutes } = input.evidence;
  await writeComparison(
    input,
    'round_opening_guard_comparisons',
    regimeMinutes ? { ...comparison, regimeMinutes } : comparison,
  );
};
