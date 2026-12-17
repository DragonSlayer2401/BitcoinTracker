import {
  getOpeningRound,
  nextRoundLeadMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { getJournalTradeScore } from '@/services/research/forecastJournal/forecastJournalPrices.repository';
import { getTakerFill } from '../../RecoveryResearch/utils/executionSimulation.utils';
import { hasSide } from '../../ProbabilisticLearning/utils/predictionAgreement.utils';

const minute = 60_000;
const micros = 1_000_000;

const tradeRange = ({ highMicros, lowMicros }) =>
  (highMicros === null && lowMicros === null) ||
  ([highMicros, lowMicros].every(Number.isSafeInteger) &&
    lowMicros >= 0 &&
    highMicros <= micros &&
    highMicros >= lowMicros);

// Minutes are complete trade observations, including explicit no-trade
// minutes. An extreme in the issue minute cannot prove when it occurred.
const tradeHits = (minutes, ticker, issuedAt, round) => {
  const byMinute = new Map();
  for (const row of minutes ?? []) {
    if (!row || (row.ticker != null && row.ticker !== ticker)) continue;
    byMinute.set(row.startAt, byMinute.has(row.startAt) || !tradeRange(row) ? null : row);
  }
  const hit = (side) => {
    let ambiguous = false;
    for (let at = round.startsAt; at < round.expiresAt; at += minute) {
      if (at + minute <= issuedAt) continue;
      const interval = byMinute.get(at);
      if (!interval) {
        ambiguous = true;
        continue;
      }
      const status = getJournalTradeScore(side, {
        high_yes_micros: interval.highMicros,
        low_yes_micros: interval.lowMicros,
        complete: true,
      });
      if (status === 'correct') {
        if (at >= issuedAt) return true;
        ambiguous = true;
      }
    }
    return ambiguous ? null : false;
  };
  return { UP: hit('UP'), DOWN: hit('DOWN') };
};

// Take the first post-delay book in observation order. If the fee schedule,
// market identity or available quantity fails, never shop later snapshots.
const firstBook = (quotes, firstAt, expiresAt) => {
  let earliest = null;
  for (const quote of quotes ?? []) {
    if (
      !quote ||
      ![quote.receivedAt, quote.availableAt, quote.observedAt].every(Number.isSafeInteger) ||
      quote.receivedAt < firstAt ||
      quote.receivedAt > quote.availableAt ||
      quote.availableAt > quote.observedAt ||
      quote.observedAt >= expiresAt ||
      quote.observedAt > firstAt + 15_000
    )
      continue;
    if (!earliest || quote.observedAt < earliest.observedAt) earliest = quote;
  }
  return earliest;
};

export const contextExecution = ({ startsAt, issuedAt, ticker, direction, quotes, minutes }) => {
  const round = getOpeningRound(startsAt);
  const eligible =
    round &&
    round.startsAt === startsAt &&
    Number.isSafeInteger(issuedAt) &&
    issuedAt >= startsAt - nextRoundLeadMs &&
    issuedAt < round.expiresAt &&
    typeof ticker === 'string' &&
    ticker;
  const firstAt = Math.max(startsAt, issuedAt + 250);
  const book = eligible ? firstBook(quotes, firstAt, round.expiresAt) : null;
  const hits = eligible ? tradeHits(minutes, ticker, issuedAt, round) : { UP: null, DOWN: null };
  const simulate = (side) => {
    const missing = { entryPrice: null, net: null, hit85: hits[side] };
    if (!book?.usable || book.ticker !== ticker || book.observedAt - book.receivedAt > 5000)
      return missing;
    const entryPrice = side === 'UP' ? book.yesAsk : book.noAsk;
    const size = side === 'UP' ? book.yesAskSize : book.yesBidSize;
    if (!Number.isFinite(size) || size < 1 || !Number.isFinite(entryPrice)) return missing;
    const fill = getTakerFill({ price: entryPrice, quantity: 1 });
    if (!fill) return missing;
    const payout = side === direction ? BigInt(micros) : 0n;
    const net = hasSide(direction) ? Number(fill.net + payout) / micros : null;
    return { entryPrice, net, hit85: hits[side] };
  };
  return { UP: simulate('UP'), DOWN: simulate('DOWN') };
};
