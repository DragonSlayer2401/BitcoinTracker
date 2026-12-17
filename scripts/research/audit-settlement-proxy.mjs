import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createSettlementHistoryReader } from '../../src/services/coinbase/settlementHistory.service.js';
import { anchorCoinbaseTwap } from '../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/coinbaseTwap.utils.js';
import {
  describeCoinbaseMinute,
  replayCoinbaseMinute,
  summarizeProxyStudy,
} from '../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/settlementProxy.utils.js';

const { values } = parseArgs({
  options: {
    fetch: { type: 'boolean' },
    database: { type: 'string', default: 'data/bitcoin-research.db' },
    cache: {
      type: 'string',
      default: join(tmpdir(), 'BitcoinTracker-V3-Verification', 'public-proxy-v1'),
    },
  },
});

// Freeze the original 24/564 study's cutoffs. Re-run its eligibility checks
// against the current journal, so corrected or invalidated rows can drop out.
const auditAt = 1797462995000;
const sampleQuery = `SELECT a.observed_at,a.issued_at,a.payload AS assessment,r.payload AS review,r.starts_at,r.expires_at,r.outcome
FROM round_learning_reviews r JOIN round_monitoring_assessments a
 ON a.round_key='kalshi/KXBTC15M/BTC-USD/'||r.starts_at||'/'||r.expires_at
WHERE r.issue_status='issued' AND r.outcome_status='verified' AND r.expires_at<=1797462900000 AND a.settled=0
AND a.observed_at>=r.expires_at-15000 AND a.issued_at<r.expires_at
AND NOT EXISTS (SELECT 1 FROM round_learning_dirty WHERE round_key=a.round_key AND refresh_at<=:at)
AND NOT EXISTS (SELECT 1 FROM forecast_journal_dirty WHERE round_key=a.round_key AND refresh_at<=:at)
ORDER BY r.starts_at,a.issued_at DESC,a.sequence DESC`;

const readRounds = () => {
  const db = new DatabaseSync(values.database, { readOnly: true });
  const rounds = new Map();
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout=3000');
    for (const row of db.prepare(sampleQuery).iterate({ at: auditAt })) {
      if (rounds.has(row.starts_at)) continue;
      const assessment = JSON.parse(row.assessment);
      const review = JSON.parse(row.review);
      const receipt = review.officialReceipt;
      const late = assessment.thesis?.settlementRisk;
      if (
        !receipt ||
        !late ||
        assessment.round.startsAt !== row.starts_at ||
        assessment.round.expiresAt !== row.expires_at
      )
        continue;
      const expiry = row.expires_at;
      if (
        review.startsAt !== row.starts_at ||
        review.expiresAt !== expiry ||
        expiry - row.starts_at !== 900000 ||
        review.outcomeStatus !== 'verified' ||
        review.outcome !== row.outcome ||
        receipt.comparison !== 'greater_or_equal' ||
        receipt.status !== 'observed' ||
        receipt.expiresAt !== expiry ||
        receipt.observedAt !== expiry ||
        receipt.outcomeDefinition !== 'kalshi-btc15m-brti-average-v1' ||
        receipt.roundDigits !== 2 ||
        !receipt.marketTicker.startsWith('KXBTC15M-') ||
        !(
          receipt.observedPrice > 0 &&
          receipt.target > 0 &&
          receipt.settledAt >= expiry &&
          receipt.confirmedThrough >= receipt.settledAt &&
          review.officialAvailableAt >= receipt.confirmedThrough &&
          review.officialAvailableAt <= auditAt
        ) ||
        (receipt.observedPrice >= receipt.target ? 'yes' : 'no') !== receipt.result ||
        (receipt.result === 'yes' ? 'UP' : 'DOWN') !== row.outcome
      )
        continue;
      if (
        late.sourceId !== 'coinbase-btc-usd' ||
        late.version !== 'coinbase-minute-close-risk-v1' ||
        late.target !== receipt.target ||
        !Number.isFinite(late.currentPrice) ||
        late.currentPrice <= 0 ||
        assessment.observedAt !== row.observed_at ||
        assessment.issuedAt !== row.issued_at ||
        late.observedAt !== assessment.observedAt ||
        !(
          late.anchorAt >= expiry - 15000 &&
          late.anchorAt <= late.anchorAvailableAt &&
          late.anchorAvailableAt <= late.observedAt &&
          late.observedAt <= row.issued_at &&
          late.remainingMs === expiry - late.observedAt
        )
      )
        continue;
      rounds.set(row.starts_at, {
        start: row.starts_at,
        version: review.modelVersion,
        expiry,
        official: receipt.observedPrice,
        target: receipt.target,
        price: late.currentPrice,
        anchorAt: late.anchorAt,
        observedAt: late.observedAt,
      });
    }
    return [...rounds.values()];
  } finally {
    db.close();
  }
};

// Opt in to public downloads. Keep raw market receipts outside the app and
// out of its training store. File creation is exclusive to preserve reruns.
const pathFor = (name) => join(values.cache, name + '.json.gz');
const read = (name) =>
  existsSync(pathFor(name)) ? JSON.parse(gunzipSync(readFileSync(pathFor(name)))) : null;
const blockFor = (expiry) => Math.ceil(expiry / 14400000) * 14400000;
const rounds = readRounds();
const blocks = new Set(rounds.map((row) => blockFor(row.expiry)));
const windows = new Set(rounds.flatMap((row) => [row.start, row.expiry]));

if (values.fetch) {
  mkdirSync(values.cache, { recursive: true });
  const reader = createSettlementHistoryReader();
  const jobs = [];
  const enqueue = (key, fetchHistory) => {
    if (!existsSync(pathFor(key)))
      jobs.push(async () => {
        try {
          const history = await fetchHistory();
          writeFileSync(pathFor(key), gzipSync(JSON.stringify(history)), { flag: 'wx' });
        } catch (error) {
          console.error('Unavailable public history', key, error.message);
        }
      });
  };
  for (const block of blocks)
    enqueue('candles-' + block, () => reader.candles(block - 14400000 - 32 * 60000, block));
  for (const time of windows) enqueue('trades-' + time, () => reader.trades(time));
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (jobs.length) await jobs.shift()();
    }),
  );
}

const asOf = Date.now();
const candles = new Map();
for (const block of blocks) {
  const page = read('candles-' + block);
  if (
    page?.endsAt !== block ||
    !(block <= page.receivedAt && page.receivedAt <= page.availableAt && page.availableAt <= asOf)
  )
    continue;
  candles.set(block, new Map(page.minutes.map((bar) => [bar.time, bar])));
}
const roundByEnd = new Map(rounds.map((round) => [round.expiry, round]));
const minutes = new Map();
for (const time of windows) {
  const minute = replayCoinbaseMinute(read('trades-' + time), time, asOf, roundByEnd.get(time));
  if (minute) minutes.set(time, minute);
}
const rows = rounds.map((round) => {
  const { start, expiry, target, official } = round;
  const close = minutes.get(expiry);
  const open = minutes.get(start);
  const bars = candles.get(blockFor(expiry)) ?? new Map();
  const candle = bars.get(expiry - 60000);
  return {
    expiry,
    version: round.version,
    target,
    official,
    late: round.price,
    ageMs: round.observedAt - round.anchorAt,
    leadMs: expiry - round.anchorAt,
    ...close,
    ...describeCoinbaseMinute(bars, expiry),
    rangeConflict:
      close && candle && (close.rangeLow !== candle.low || close.rangeHigh !== candle.high),
    carrySeconds: anchorCoinbaseTwap(target, open?.seconds, close?.seconds),
    carryTwap: anchorCoinbaseTwap(target, open?.twap, close?.twap),
  };
});
console.log(
  JSON.stringify(
    {
      auditAt,
      asOf,
      requestedWindows: windows.size,
      validTapes: minutes.size,
      ...summarizeProxyStudy(rows),
    },
    null,
    2,
  ),
);
