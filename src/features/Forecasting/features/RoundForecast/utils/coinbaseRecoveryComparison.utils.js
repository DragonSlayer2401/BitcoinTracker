import { COINBASE_RECOVERY_HISTORY_HOURS as recoveryHistoryTiers } from './recoveryHistory.config';

const minute = 60_000;
const hour = 60 * minute;
const volatilityMinutes = 5;
const time = (value) => Number.isSafeInteger(value) && value > 0;
const validBar = (bar) =>
  bar &&
  time(bar.time) &&
  !(bar.time % minute) &&
  [bar.low, bar.open, bar.close, bar.high].every((price) => Number.isFinite(price) && price > 0) &&
  bar.low <= Math.min(bar.open, bar.close) &&
  bar.high >= Math.max(bar.open, bar.close);
const same = (a, b) =>
  a && b && a.low === b.low && a.high === b.high && a.open === b.open && a.close === b.close;

// Archive pages are immutable. A conflicting minute, including a disagreement
// with the independently received live candle, cannot support a comparison.
export const createRecoveryCandleIndex = () => {
  const indexed = new WeakMap();
  const live = new Map();
  let lastReceipt = 0;
  let pruneAt = 0;
  return (feeds, cutoff, archive, liveOnly = false) => {
    if (liveOnly) {
      archive = {
        pages: [],
        requestedHours: recoveryHistoryTiers[0],
        status: 'unavailable',
        reason: 'Only the locally received Coinbase minutes are available.',
      };
    } else if (
      archive?.sourceId !== 'coinbase-btc-usd' ||
      archive.provenance !== 'official-historical' ||
      archive.intervalSeconds !== 60
    )
      return null;
    const pages = new Map();
    const oldest = cutoff - recoveryHistoryTiers.at(-1) * hour;
    for (const page of archive.pages) {
      if (
        !time(page?.startsAt) ||
        page.startsAt % hour ||
        page.endsAt !== page.startsAt + hour ||
        page.endsAt <= oldest ||
        !time(page.receivedAt) ||
        !time(page.availableAt) ||
        page.endsAt > page.receivedAt ||
        page.receivedAt > page.availableAt ||
        page.availableAt > cutoff
      )
        continue;
      let values = indexed.get(page);
      if (!values) {
        values = new Map();
        for (const bar of page.minutes) {
          if (!validBar(bar) || bar.time < page.startsAt || bar.time >= page.endsAt) continue;
          values.set(
            bar.time,
            !values.has(bar.time) || same(values.get(bar.time), bar) ? bar : null,
          );
        }
        for (const invalid of page.conflicts ?? []) values.set(invalid, null);
        indexed.set(page, values);
      }
      pages.set(page.startsAt, values);
    }
    const arrival = feeds?.candlesAvailableAt;
    const receipt = feeds?.candlesReceivedAt ?? arrival;
    if (
      time(receipt) &&
      time(arrival) &&
      receipt <= arrival &&
      arrival <= cutoff &&
      arrival > lastReceipt
    ) {
      for (const bar of feeds.candles ?? []) {
        const received = bar?.receivedAt ?? receipt;
        const available = bar?.availableAt ?? arrival;
        if (
          !validBar(bar) ||
          (bar.sourceId !== undefined && bar.sourceId !== 'coinbase-btc-usd') ||
          (bar.provenance !== undefined && bar.provenance !== 'original-recording') ||
          !time(received) ||
          !time(available) ||
          bar.time < oldest ||
          bar.time + minute > received ||
          received > receipt ||
          available > arrival ||
          received > available
        )
          continue;
        live.set(bar.time, !live.has(bar.time) || same(live.get(bar.time), bar) ? bar : null);
      }
      lastReceipt = arrival;
    }
    if (cutoff >= pruneAt) {
      for (const start of live.keys()) if (start < oldest) live.delete(start);
      pruneAt = cutoff + hour;
    }
    return {
      history: {
        status: archive.status === 'idle' ? 'loading' : archive.status,
        reason: archive.reason ?? null,
        requestedHours: archive.requestedHours,
        availableHours: archive.availableHours,
        completedHours: archive.completedHours,
        unavailableHours: archive.unavailableHours,
      },
      maximumHours: archive.comparisonHours ?? archive.requestedHours,
      candles: {
        get: (start) => {
          const historical = pages.get(Math.floor(start / hour) * hour)?.get(start);
          const recent = live.get(start);
          if (historical === undefined) return recent;
          return recent === undefined || same(historical, recent) ? historical : null;
        },
      },
    };
  };
};

export const getCoinbaseVolatility = (candles, start) => {
  let squares = 0;
  for (let i = 1; i <= volatilityMinutes; i++) {
    const bar = candles.get(start - i * minute);
    if (!bar) return null;
    squares += Math.log(bar.high / bar.low) ** 2;
  }
  return squares > 0 ? Math.sqrt(squares / volatilityMinutes) : null;
};
