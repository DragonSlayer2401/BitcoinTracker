import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { ResearchDataError } from '../researchDataError';
import { SUPPORT_TRIAL_START } from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';

const minute = 60_000;
const upHitMicros = 850_000;
const downHitYesMicros = 1_000_000 - upHitMicros;

// Read the public score from the saved trades. Older journal rows and the
// registered research trials can also credit an official settlement.
export const journalTradeScores = `SELECT j.starts_at,j.expires_at,j.prediction,j.outcome,j.issued_at,j.ticker,
  CASE WHEN (j.prediction='UP' AND p.high_yes_micros>=${upHitMicros})
         OR (j.prediction='DOWN' AND p.low_yes_micros<=${downHitYesMicros}) THEN 'correct'
       WHEN p.complete=1 THEN 'incorrect'
       ELSE 'pending' END AS status
  FROM forecast_journal j LEFT JOIN forecast_journal_prices p
    ON p.starts_at=j.starts_at AND p.expires_at=j.expires_at AND p.ticker=j.ticker`;

// Kalshi trade prices can use six decimal places in dollars. Keep exact integer
// millionths so 84.9999 cents never rounds up to an 85-cent threshold hit.
const priceUnits = (bps) => {
  if (bps === null) return null;
  const units = bps * 100;
  if (!Number.isFinite(bps) || bps < 0 || bps > 10000 || Math.abs(units - Math.round(units)) > 1e-8)
    throw new ResearchDataError(
      'Use a Kalshi trade price from 0 to 10000 basis points at exchange precision.',
    );
  return Math.round(units);
};

export const getJournalPriceObservation = (input, now) => {
  const { ticker, startsAt, expiresAt, throughAt, highYesBps, lowYesBps, complete } = input ?? {};
  const round = getOpeningRound(startsAt);
  if (
    !round ||
    round.startsAt !== startsAt ||
    round.expiresAt !== expiresAt ||
    typeof ticker !== 'string' ||
    !/^KXBTC15M-[A-Z0-9-]{1,80}$/.test(ticker) ||
    !isMarketTime(throughAt) ||
    throughAt % minute !== 0 ||
    throughAt < startsAt ||
    throughAt > expiresAt ||
    throughAt > now ||
    typeof complete !== 'boolean' ||
    (complete && throughAt !== expiresAt)
  )
    throw new ResearchDataError(
      'The price check must match one scheduled Kalshi round and use only published minutes.',
    );
  const high = priceUnits(highYesBps);
  const low = priceUnits(lowYesBps);
  if (
    (high === null) !== (low === null) ||
    (high !== null && (low > high || throughAt === startsAt))
  )
    throw new ResearchDataError(
      'Supply the observed low and high trades together, or null when none were observed.',
    );
  return { ticker, startsAt, expiresAt, throughAt, high, low, complete: Number(complete) };
};

// Registered research trials grade either a traded threshold or a settlement win.
export const getJournalScore = (prediction, outcome, prices) => {
  const hit =
    prediction === 'UP'
      ? prices?.high_yes_micros != null && prices.high_yes_micros >= upHitMicros
      : prices?.low_yes_micros != null && prices.low_yes_micros <= downHitYesMicros;
  if (hit) return { status: 'correct', reason: 'price_threshold' };
  if (prediction === outcome) return { status: 'correct', reason: 'settlement' };
  if (outcome && prices?.complete) return { status: 'incorrect', reason: 'settlement' };
  return { status: 'pending', reason: null };
};

// Only a newly issued disagreement can request extra tape. Keeping its round
// start separately lets the scheduler use the journal's primary key.
export const queueOpeningGuardPriceCheck = async (tx, startsAt, comparison) => {
  const variants = [
    comparison.midpointOnly,
    comparison.flatOnly,
    comparison.combined,
    comparison.observedSupport,
  ].filter(Boolean);
  // Both constant-side baselines require a verdict on the registered trial rounds.
  if (
    (!comparison.observedSupport || startsAt < SUPPORT_TRIAL_START) &&
    variants.every((variant) => variant.side === comparison.incumbent.side)
  )
    return;
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS opening_guard_price_checks (starts_at INTEGER PRIMARY KEY)',
  );
  await tx.execute({
    sql: 'INSERT OR IGNORE INTO opening_guard_price_checks(starts_at) VALUES (?)',
    args: [startsAt],
  });
};

const hasGuardQueue = async (tx) =>
  (
    await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='opening_guard_price_checks'",
    )
  ).rows.length > 0;

export const finishOpeningGuardPriceCheck = async (tx, startsAt, prediction, outcome, prices) => {
  const opposite = prediction === 'UP' ? 'DOWN' : 'UP';
  if (!prices?.complete && getJournalScore(opposite, outcome, prices).status === 'pending') return;
  if (await hasGuardQueue(tx))
    await tx.execute({
      sql: 'DELETE FROM opening_guard_price_checks WHERE starts_at=?',
      args: [startsAt],
    });
};

export const readJournalPrices = async (tx, round, ticker) => {
  if (!ticker) return null;
  const { rows } = await tx.execute({
    sql: `SELECT high_yes_micros,low_yes_micros,complete FROM forecast_journal_prices
    WHERE starts_at=? AND expires_at=? AND ticker=?`,
    args: [round.startsAt, round.expiresAt, ticker],
  });
  return rows[0];
};

export const saveJournalPrices = async (tx, observation) => {
  const { ticker, startsAt, expiresAt, throughAt, high, low, complete } = observation;
  const { rows } = await tx.execute({
    sql: 'SELECT prediction,outcome FROM forecast_journal WHERE starts_at=? AND expires_at=? AND ticker=?',
    args: [startsAt, expiresAt, ticker],
  });
  if (!rows.length) return { recorded: false };
  const proof = await tx.execute({
    sql: `INSERT INTO forecast_journal_prices AS p(starts_at,expires_at,ticker,through_at,high_yes_micros,low_yes_micros,complete)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(starts_at,expires_at,ticker) DO UPDATE SET
        through_at=MAX(p.through_at,excluded.through_at),complete=MAX(p.complete,excluded.complete),
        high_yes_micros=COALESCE(MAX(p.high_yes_micros,excluded.high_yes_micros),p.high_yes_micros,excluded.high_yes_micros),
        low_yes_micros=COALESCE(MIN(p.low_yes_micros,excluded.low_yes_micros),p.low_yes_micros,excluded.low_yes_micros)
      WHERE excluded.through_at>p.through_at OR excluded.complete>p.complete
        OR excluded.high_yes_micros>COALESCE(p.high_yes_micros,-1)
        OR excluded.low_yes_micros<COALESCE(p.low_yes_micros,1000001)
      RETURNING high_yes_micros,low_yes_micros,complete`,
    args: [startsAt, expiresAt, ticker, throughAt, high, low, complete],
  });
  if (!proof.rows.length) return { recorded: false };
  const { status, reason } = getJournalScore(rows[0].prediction, rows[0].outcome, proof.rows[0]);
  await tx.execute({
    sql: 'UPDATE forecast_journal SET status=?,result_reason=? WHERE starts_at=?',
    args: [status, reason, startsAt],
  });
  await finishOpeningGuardPriceCheck(
    tx,
    startsAt,
    rows[0].prediction,
    rows[0].outcome,
    proof.rows[0],
  );
  return { recorded: true };
};

export const findJournalPriceCheck = async (tx, now) => {
  const latestMinute = Math.floor(now / minute) * minute;
  const recentlyClosedSince = now - 5 * minute;
  const guardRounds = (await hasGuardQueue(tx))
    ? 'UNION SELECT starts_at FROM opening_guard_price_checks WHERE starts_at<:latestMinute'
    : '';
  // Closing publishes a new, final candle. Give recently closed and live rounds
  // the same priority so a lagging live candle cannot consume every retry.
  const { rows } = await tx.execute({
    sql: `WITH candidates AS MATERIALIZED (
        SELECT starts_at FROM forecast_journal INDEXED BY journal_price_queue
        WHERE status='pending' AND ticker IS NOT NULL AND starts_at<:latestMinute
        UNION SELECT starts_at FROM forecast_journal
        WHERE status='correct' AND result_reason IS NOT 'price_threshold'
          AND ticker IS NOT NULL AND starts_at<:latestMinute
        ${guardRounds}
      )
      SELECT j.starts_at AS startsAt,j.expires_at AS expiresAt,j.ticker
      FROM candidates c CROSS JOIN forecast_journal j ON j.starts_at=c.starts_at
      LEFT JOIN forecast_journal_prices p
        ON p.starts_at=j.starts_at AND p.expires_at=j.expires_at AND p.ticker=j.ticker
      WHERE j.ticker IS NOT NULL AND (j.result_reason IS NOT 'price_threshold' OR (j.expires_at<=:now
        AND (j.outcome IS NULL OR j.outcome=j.prediction)
        AND CASE j.prediction WHEN 'UP' THEN COALESCE(p.low_yes_micros,1000001)>${downHitYesMicros}
          ELSE COALESCE(p.high_yes_micros,-1)<${upHitMicros} END))
        AND COALESCE(p.complete,0)=0
        AND (j.expires_at<=:now OR COALESCE(p.through_at,0)<:latestMinute)
        AND (j.price_attempt_at IS NULL OR (j.expires_at<=:now AND j.price_attempt_at<j.expires_at)
          OR j.price_attempt_at <= CASE
            WHEN j.expires_at>:now THEN :liveRetryBefore
            WHEN j.expires_at>=:recentlyClosedSince THEN :closedRetryBefore
            ELSE :archiveRetryBefore END)
      ORDER BY (j.expires_at>=:recentlyClosedSince) DESC, j.price_attempt_at ASC, j.starts_at DESC LIMIT 1`,
    args: {
      now,
      latestMinute,
      recentlyClosedSince,
      liveRetryBefore: now - 15_000,
      closedRetryBefore: now - 30_000,
      archiveRetryBefore: now - 5 * minute,
    },
  });
  return rows[0] ?? null;
};
