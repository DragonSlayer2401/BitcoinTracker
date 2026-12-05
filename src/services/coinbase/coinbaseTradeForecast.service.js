import {
  matchesCoinbaseTradeSource,
  readFreshCoinbaseTrade,
} from '@/features/MarketData/utils/coinbaseTrade.utils';
import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import { createChartForecastTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils';
import {
  analyzeMarketStructure,
  getStructureSeries,
} from '@/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils';
import { fetchCoinbaseTradePage } from './coinbase.service';

const lookbackMs = 180_000;
const quoteLifetimeMs = 10_000;
const intervals = [5, 15, 30];
const series = getStructureSeries({ sourceId: 'coinbase-btc-usd', construction: 'trade-history' });
const positiveDecimal = (value) =>
  typeof value === 'string' &&
  /^\d+(?:\.\d+)?$/.test(value) &&
  Number.isFinite(+value) &&
  +value > 0;

const readPage = ({ trades, receivedAt }, cutoff) => {
  if (
    !Number.isSafeInteger(receivedAt) ||
    receivedAt <= 0 ||
    receivedAt > cutoff ||
    !Array.isArray(trades) ||
    trades.length > 1000
  )
    throw new Error('Invalid trade page.');
  return trades.map((row) => {
    const time = Date.parse(row?.time);
    if (
      !Number.isSafeInteger(row?.trade_id) ||
      !matchesCoinbaseTradeSource(row) ||
      row.trade_id < 1 ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(row.time) ||
      !Number.isSafeInteger(time) ||
      new Date(time).toISOString().slice(0, 19) !== row.time.slice(0, 19) ||
      time <= 0 ||
      time > receivedAt ||
      !positiveDecimal(row.price) ||
      !positiveDecimal(row.size) ||
      !['buy', 'sell'].includes(row.side)
    )
      throw new Error('Invalid BTC-USD trade.');
    return { id: row.trade_id, time, price: Number(row.price), size: Number(row.size), receivedAt };
  });
};

// Two trades on opposite sides of a bucket, with unbroken IDs between them,
// establish exactly which executions belong to that UTC interval.
const tradeSnapshot = (trades, cutoff) => {
  const bars = Object.fromEntries(marketIntervals.map((interval) => [interval, []]));
  for (const intervalSeconds of intervals) {
    const width = intervalSeconds * 1000;
    let i = 0;
    for (
      let startAt = Math.floor(trades[0].time / width) * width + width;
      startAt + width <= trades.at(-1).time;
      startAt += width
    ) {
      const endAt = startAt + width;
      while (trades[i].time < startAt) i++;
      const first = i;
      let high = 0,
        low = Infinity,
        volume = 0,
        availableAt = trades[i - 1].receivedAt;
      while (trades[i].time < endAt) {
        const trade = trades[i++];
        high = Math.max(high, trade.price);
        low = Math.min(low, trade.price);
        volume += trade.size;
        availableAt = Math.max(availableAt, trade.receivedAt);
      }
      if (i === first || !Number.isFinite(volume)) continue;
      bars[intervalSeconds].push({
        ...series,
        startAt,
        endAt,
        intervalSeconds,
        revisionCutoff: cutoff,
        boundary: '[start,end)',
        state: 'complete',
        reason: null,
        sampleCount: i - first,
        expectedSampleCount: null,
        firstEventAt: trades[first].time,
        lastEventAt: trades[i - 1].time,
        availableAt: Math.max(availableAt, trades[i].receivedAt),
        open: trades[first].price,
        high,
        low,
        close: trades[i - 1].price,
        volume,
        volumeUnit: 'BTC',
      });
    }
  }
  return {
    schemaVersion: 'market-snapshot-v1',
    decisionAt: cutoff,
    lookbackMs,
    provenance: 'original-recording',
    bars,
  };
};

export const createCoinbaseTradeForecast = ({
  load = fetchCoinbaseTradePage,
  now = () => Date.now(),
} = {}) => {
  const prices = new Map();
  const cursors = new Map();
  let tracker = null,
    latestId = 0,
    nextRequestAt = 0,
    pending = null,
    result = null;
  let firstPage;
  let pendingFirstPage;
  let nextPageAt = 0;
  const reset = () => {
    prices.clear();
    cursors.clear();
    tracker = null;
    latestId = 0;
    result = null;
  };
  const loadPage = async (cursor) => {
    const page = await load(cursor);
    const cutoff = now();
    const rows = readPage(page, cutoff);
    if (!rows.length) return false;
    for (const row of rows) {
      const prior = prices.get(row.id);
      if (
        prior &&
        (prior.price !== row.price || prior.size !== row.size || prior.time !== row.time)
      ) {
        reset();
        throw new Error('Conflicting BTC-USD trade.');
      }
      if (!prior) prices.set(row.id, row);
      latestId = Math.max(latestId, row.id);
    }
    if (typeof page.after === 'string' && /^\d{1,24}$/.test(page.after))
      cursors.set(Math.min(...rows.map((row) => row.id)), page.after);
    for (const [id, trade] of prices) {
      if (trade.time < cutoff - lookbackMs - 30_000 || id < latestId - 50_000) {
        prices.delete(id);
        cursors.delete(id);
      }
    }
    return true;
  };
  // The headline and round monitor can use the first verified trade while
  // the forecast is still paging backward to establish complete candles.
  const loadLatestPage = () => {
    if (pendingFirstPage) return pendingFirstPage;
    if (firstPage && now() < nextPageAt) return firstPage;
    nextPageAt = now() + 5000;
    firstPage = loadPage()
      .catch((error) => {
        if (error.status === 429) nextPageAt = now() + Math.max(15_000, error.retryAfterMs ?? 0);
        throw error;
      })
      .finally(() => {
        pendingFirstPage = null;
      });
    pendingFirstPage = firstPage;
    return firstPage;
  };
  const latestTrade = () => {
    const row = prices.get(latestId);
    return row ? readFreshCoinbaseTrade(row, row.receivedAt, now()) : null;
  };
  const currentTape = (cutoff) => {
    const rows = [];
    for (let id = latestId; prices.has(id); id--) {
      const row = prices.get(id);
      if (row.receivedAt > cutoff || (rows.length && row.time > rows.at(-1).time)) break;
      rows.push(row);
      if (row.time <= rows[0].time - lookbackMs) break;
    }
    return rows.reverse();
  };
  const refresh = async () => {
    const startedAt = now();
    const unavailable = (reason) => ({ issue: null, reason });
    try {
      if (!(await loadLatestPage()))
        return unavailable('Coinbase returned no recent BTC-USD trades.');
      let tape = currentTape(now());
      const visited = new Set();
      while (
        tape.length &&
        tape[0].time > tape.at(-1).time - lookbackMs &&
        visited.size < 5 &&
        now() - startedAt < 3000
      ) {
        const cursor = cursors.get(tape[0].id);
        if (!cursor || visited.has(cursor)) break;
        visited.add(cursor);
        try {
          if (!(await loadPage(cursor))) break;
        } catch (error) {
          if (error.status === 429) {
            nextRequestAt = now() + Math.max(15_000, error.retryAfterMs ?? 0);
            nextPageAt = Math.max(nextPageAt, nextRequestAt);
          }
          break;
        }
        tape = currentTape(now());
      }
      const decisionAt = now();
      tape = currentTape(decisionAt);
      const last = tape.at(-1);
      if (!last || decisionAt - last.time >= quoteLifetimeMs)
        return unavailable('A fresh Coinbase BTC-USD trade is unavailable.');
      const hasMinuteHistory =
        last.time - tape[0].time >= lookbackMs &&
        tape.every((row, i) => !i || row.time - tape[i - 1].time <= 15_000);
      const snapshot = tradeSnapshot(tape, decisionAt);
      const input = {
        decisionAt,
        snapshot,
        series,
        anchor: { price: last.price, eventAt: last.time, availableAt: last.receivedAt },
        reason: null,
      };
      tracker ??= createChartForecastTracker({
        prepareInput: (prepared) => prepared,
        observeStructure: (prepared) => analyzeMarketStructure(prepared.snapshot, prepared.series),
      });
      const issue = tracker.observe(input);
      return {
        issue: {
          ...issue,
          forecasts: issue.forecasts.filter(
            (forecast) =>
              forecast.horizonSeconds <= 30 || (forecast.horizonSeconds === 60 && hasMinuteHistory),
          ),
        },
        validUntil: last.time + quoteLifetimeMs,
      };
    } catch (error) {
      nextRequestAt =
        now() + (error.status === 429 ? Math.max(15_000, error.retryAfterMs ?? 0) : 5000);
      return unavailable(
        error.status === 429
          ? 'Coinbase trade history is rate limited.'
          : 'Recent Coinbase trades could not be verified.',
      );
    }
  };
  const readForecast = async () => {
    if (pending) return pending;
    if (result?.issue && result.issue.decisionAt > now()) {
      reset();
      firstPage = null;
      nextPageAt = 0;
    }
    if (result && now() < nextRequestAt) {
      const cached =
        result.validUntil <= now()
          ? { issue: null, reason: 'A fresh Coinbase BTC-USD trade is unavailable.' }
          : result;
      return { ...cached, trade: latestTrade() };
    }
    nextRequestAt = now() + 5000;
    pending = refresh()
      .then((next) => {
        result = next;
        return { ...next, trade: latestTrade() };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
  const readTrade = async () => {
    const cached = latestTrade();
    const page = loadLatestPage();
    if (cached) {
      // Refresh for the next read without making this visitor wait for a
      // newer execution when the exchange already supplied a current one.
      page.catch(() => {});
      return cached;
    }
    try {
      await page;
    } catch {
      // An earlier trade remains eligible only through its original clocks.
    }
    return latestTrade();
  };
  return Object.assign(readForecast, { readTrade });
};

export const fetchCoinbaseTradeForecast = createCoinbaseTradeForecast();
export const fetchCoinbaseFallbackTrade = fetchCoinbaseTradeForecast.readTrade;
