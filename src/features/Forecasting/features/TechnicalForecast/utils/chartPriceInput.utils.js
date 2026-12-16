// @ts-check
import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import {
  isMarketTime,
  matchesMarketIdentity,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { createChartPriceHistory } from './chartPriceHistory.utils';
import { createStructureHistory } from './structureHistory.utils';

const seriesBySource = Object.freeze({
  'coinbase-btc-usd': Object.freeze({
    sourceId: 'coinbase-btc-usd',
    construction: 'native-minutes',
    instrument: 'BTC-USD',
    currency: 'USD',
  }),
});
export { seriesBySource as chartPriceSeries };
/** @typedef {keyof typeof seriesBySource} ChartSource */
/** @typedef {(typeof seriesBySource)[ChartSource]} ChartSeries */
/** @typedef {import('./marketStructure.utils.js').StructureSnapshot} StructureSnapshot */
/** @typedef {{sourceId:string,eventAt:number,receivedAt:number,availableAt:number}} DisputedPriceEvent */
/** @typedef {StructureSnapshot & {disputedPriceEvents?:DisputedPriceEvent[]}} RecordedChartSnapshot */
/** @typedef {import('./chartPriceHistory.utils.js').DashboardPriceEvidence & {
 * asOf?: number, now?: number, sourceId?: ChartSource, snapshot?: RecordedChartSnapshot}} ChartPriceRequest */
/** @typedef {{price: number, eventAt: number, availableAt: number}} ChartPriceAnchor */
/** @typedef {{decisionAt: number|null, snapshot: StructureSnapshot|null, series: ChartSeries|null,
 * anchor: ChartPriceAnchor|null, reason: string|null,
 * readTrendPrices?: () => ReturnType<typeof readTrendPrices>}} PreparedChartInput */
const positive = (value) => Number.isFinite(value) && value > 0;
const empty = (decisionAt, reason) => ({
  decisionAt,
  snapshot: null,
  series: null,
  anchor: null,
  reason,
});

// A snapshot can hold several constructions, feeds and partial buckets. This
// boundary exposes only completed, observable OHLC(V) from one price series.
const projectBars = (snapshot, series, intervalSeconds) => {
  if (intervalSeconds < 60) return [];
  const width = intervalSeconds * 1000;
  const expected = intervalSeconds / 60;
  const boundary = '[start,end)';
  const slots = new Map();
  for (const bar of snapshot.bars[intervalSeconds]) {
    if (
      bar?.sourceId !== series.sourceId ||
      !matchesObservedPriceSeries(bar, series.sourceId, series.construction, snapshot.provenance) ||
      bar.construction !== series.construction ||
      bar.recordingId !== null ||
      bar.connectionId !== null ||
      !isMarketTime(bar.startAt) ||
      bar.startAt % width ||
      bar.startAt < snapshot.decisionAt - snapshot.lookbackMs ||
      bar.startAt + width > snapshot.decisionAt
    )
      continue;
    const { startAt, endAt, availableAt, open, high, low, close, volume } = bar;
    if (
      slots.has(startAt) ||
      bar.instrument !== series.instrument ||
      bar.currency !== series.currency ||
      bar.state !== 'complete' ||
      bar.reason !== null ||
      bar.intervalSeconds !== intervalSeconds ||
      endAt !== startAt + width ||
      bar.boundary !== boundary ||
      bar.revisionCutoff !== snapshot.decisionAt ||
      bar.sampleCount !== expected ||
      bar.expectedSampleCount !== expected ||
      bar.firstEventAt !== startAt + 60_000 ||
      bar.lastEventAt !== endAt ||
      !isMarketTime(availableAt) ||
      availableAt < endAt ||
      availableAt > snapshot.decisionAt ||
      ![open, high, low, close].every(positive) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      bar.volumeUnit !== 'BTC' ||
      !Number.isFinite(volume) ||
      volume < 0
    ) {
      slots.set(startAt, null);
      continue;
    }
    slots.set(startAt, {
      ...series,
      recordingId: null,
      connectionId: null,
      intervalSeconds,
      startAt,
      endAt,
      boundary,
      revisionCutoff: snapshot.decisionAt,
      state: 'complete',
      reason: null,
      sampleCount: expected,
      expectedSampleCount: expected,
      firstEventAt: bar.firstEventAt,
      lastEventAt: endAt,
      availableAt,
      open,
      high,
      low,
      close,
      volume,
      volumeUnit: 'BTC',
    });
  }
  return [...slots.values()].filter(Boolean).sort((a, b) => a.startAt - b.startAt);
};

const readTrendPrices = (market) => ({
  'coinbase-btc-usd': projectBars(market, seriesBySource['coinbase-btc-usd'], 60).map((bar) => ({
    price: bar.close,
    eventAt: bar.endAt,
    availableAt: bar.availableAt,
    open: bar.open,
    barStartsAt: bar.startAt,
  })),
});

export const hasCurrentClose = (decisionAt, endAt, width) => {
  const expectedEnd = Math.floor(decisionAt / width) * width;
  return (
    endAt === expectedEnd || (expectedEnd - endAt === width && decisionAt - expectedEnd < 5000)
  );
};

const projectSnapshot = (market, series) => {
  const { decisionAt, lookbackMs, provenance } = market;
  const bars = Object.fromEntries(marketIntervals.map((n) => [n, projectBars(market, series, n)]));
  const disputes = Array.isArray(market.disputedPriceEvents)
    ? market.disputedPriceEvents
        .filter(
          (row) =>
            row?.sourceId === series.sourceId &&
            isMarketTime(row.eventAt) &&
            !(row.eventAt % 60_000) &&
            market.decisionAt - lookbackMs < row.eventAt &&
            row.eventAt <= row.receivedAt &&
            isMarketTime(row.receivedAt) &&
            row.receivedAt <= row.availableAt &&
            isMarketTime(row.availableAt) &&
            row.availableAt <= decisionAt,
        )
        .map(({ sourceId, eventAt, receivedAt, availableAt }) => ({
          sourceId,
          eventAt,
          receivedAt,
          availableAt,
        }))
    : [];
  return {
    schemaVersion: 'market-snapshot-v1',
    decisionAt,
    lookbackMs,
    provenance,
    bars,
    ...(disputes.length ? { disputedPriceEvents: disputes } : {}),
  };
};

const prepareSnapshot = (snapshot, series) => {
  const { decisionAt } = snapshot;
  const close = snapshot.bars[60].at(-1);
  if (!close) return { decisionAt, snapshot, series, anchor: null, reason: 'missing_chart_bars' };
  if (!hasCurrentClose(decisionAt, close.endAt, 60_000))
    return { decisionAt, snapshot, series, anchor: null, reason: 'stale_chart_price' };
  const anchor = { price: close.close, eventAt: close.endAt, availableAt: close.availableAt };
  return { decisionAt, snapshot, series, anchor, reason: null };
};

/** One chronological observer retains actual REST publication vintages. Recorded
 * snapshots already carry their own source bar vintages. The anchor is the latest
 * closed Coinbase candle's close.
 * @param {number} [lookbackMs] REST history window. Recorded snapshots carry their own lookback.
 * @param {boolean} [captureTrendPrices] Retain access to the underlying trend observations.
 * @param {(sourceId:ChartSource, provenance:string,cutoff:number)=>object|null} [readSavedPriceHistory] Validated checkpoint price bars, when available.
 * @returns {(input?: ChartPriceRequest|RecordedChartSnapshot, structureHistory?:object)=>PreparedChartInput}
 */
export const createChartPriceInput = (
  lookbackMs,
  captureTrendPrices = false,
  readSavedPriceHistory,
) => {
  const observeHistory = createChartPriceHistory(lookbackMs);
  const histories = new Map();
  let previousAt = null;
  const prepare = (input = {}, structureHistory) => {
    if (!input || typeof input !== 'object') return empty(null, 'invalid_chart_cutoff');
    /** @type {ChartPriceRequest} */
    const request = 'schemaVersion' in input ? {} : input;
    const recorded = 'schemaVersion' in input ? input : request.snapshot;
    const decisionAt = request.asOf ?? request.now ?? recorded?.decisionAt;
    if (!isMarketTime(decisionAt)) return empty(null, 'invalid_chart_cutoff');
    if (previousAt !== null && decisionAt < previousAt)
      return empty(decisionAt, 'out_of_order_chart_cutoff');
    if (
      !matchesMarketIdentity(request, 'coinbase-btc-usd') ||
      (recorded && !matchesMarketIdentity(recorded, 'coinbase-btc-usd'))
    )
      return empty(decisionAt, 'unsupported_chart_source');
    const market = recorded ?? observeHistory(request, decisionAt);
    if (
      market.schemaVersion !== 'market-snapshot-v1' ||
      market.decisionAt !== decisionAt ||
      !isMarketTime(market.lookbackMs) ||
      !['original-recording', 'synthetic-fixture'].includes(market.provenance) ||
      !marketIntervals.every((n) => Array.isArray(market.bars?.[n]))
    )
      return empty(decisionAt, 'invalid_chart_snapshot');
    previousAt = decisionAt;
    const sourceId = 'coinbase-btc-usd';
    const series = seriesBySource[sourceId];
    let snapshot = projectSnapshot(market, series);
    let history = histories.get(market.provenance);
    const saved =
      !history?.seeded && readSavedPriceHistory?.(sourceId, market.provenance, decisionAt);
    if (!history && (saved || structureHistory?.[sourceId])) {
      history = { observe: createStructureHistory(), seeded: false };
      histories.set(market.provenance, history);
    }
    if (history) {
      if (saved) {
        history.observe.restore(saved);
        history.seeded = true;
      }
      // Use the same validated history that supplies formations, clipped to
      // this forecast's own lookback.
      const extended = history.observe(snapshot, series, structureHistory);
      const floor = decisionAt - market.lookbackMs;
      const bars = Object.fromEntries(
        marketIntervals.map((width) => [
          width,
          width < 60
            ? snapshot.bars[width]
            : extended.bars[width].filter((bar) => bar.startAt >= floor),
        ]),
      );
      snapshot = { ...snapshot, bars };
    }
    const selected = prepareSnapshot(snapshot, series);
    return captureTrendPrices
      ? { ...selected, readTrendPrices: () => readTrendPrices(market) }
      : selected;
  };
  return prepare;
};

/** Prepare one independently observed cutoff. Repeated polls use createChartPriceInput.
 * @param {ChartPriceRequest|RecordedChartSnapshot} input @returns {PreparedChartInput} */
export const prepareChartPriceInput = (input) => createChartPriceInput()(input);
