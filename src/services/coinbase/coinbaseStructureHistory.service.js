import 'server-only';
import {
  readCoinbaseRecoveryHistory,
  refreshCoinbaseRecoveryHistory,
  restoreCoinbaseRecoveryHistory,
} from './coinbaseRecoveryHistory.service';

// Charts, opening calls and recovery comparisons share the same public candles.
// Keep each page's original receipt even when it was restored on a later visit.
export const fetchCoinbaseStructureHistory = async ({
  read = readCoinbaseRecoveryHistory,
  refresh = refreshCoinbaseRecoveryHistory,
  restore = restoreCoinbaseRecoveryHistory,
  now = Date.now,
  schedule = (work) => {
    void work().catch(() => {});
  },
} = {}) => {
  let history = read(now(), 12);
  if (!history.availableHours) {
    await restore(12);
    history = read(now(), 12);
  }
  if (history.status !== 'ready') {
    if (history.availableHours) {
      schedule(() => refresh(12));
    } else {
      await refresh(12);
      history = read(now(), 12);
    }
  }
  const cutoff = now();
  const pages = [...history.pages].sort((a, b) => a.startsAt - b.startsAt);
  const minutes = [];
  const coverage = [];
  const conflicts = [];
  for (const page of pages) {
    minutes.push(...page.minutes.map((candle) => ({ ...candle, receivedAt: page.receivedAt })));
    coverage.push({ startAt: page.startsAt, endAt: page.endsAt, receivedAt: page.receivedAt });
    conflicts.push(...page.conflicts);
  }
  return {
    sourceId: 'coinbase-btc-usd',
    status: history.status === 'ready' ? 'available' : minutes.length ? 'partial' : 'unavailable',
    reason: history.reason,
    receivedAt: pages.length ? Math.max(...pages.map((page) => page.receivedAt)) : cutoff,
    minutes,
    coverage,
    conflicts,
  };
};
