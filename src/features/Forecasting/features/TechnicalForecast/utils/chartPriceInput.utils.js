// @ts-check
import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { createChartPriceHistory } from './chartPriceHistory.utils';

const seriesBySource = Object.freeze({
  'cf-brti': Object.freeze({
    sourceId: 'cf-brti',
    construction: 'index-seconds',
    instrument: 'BRTI',
    currency: 'USD',
  }),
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
/** @typedef {{kind: string, sourceId: string, instrument: string, currency: string,
 * eventAt: number|null, receivedAt: number, availableAt: number, provenance?: string,
 * price?: string|number, reason?: string, repeatOfPreviousValue?: boolean}} PriceObservation */
/** @typedef {{sourceId:string,eventAt:number,receivedAt:number,availableAt:number}} DisputedPriceEvent */
/** @typedef {StructureSnapshot & {observations?: PriceObservation[], disputedPriceEvents?:DisputedPriceEvent[]}} RecordedChartSnapshot */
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
  const index = series.construction === 'index-seconds';
  if (!index && intervalSeconds < 60) return [];
  const width = intervalSeconds * 1000;
  const expected = index ? intervalSeconds : intervalSeconds / 60;
  const boundary = index ? '(start,end]' : '[start,end)';
  const slots = new Map();
  for (const bar of snapshot.bars[intervalSeconds]) {
    if (
      bar?.sourceId !== series.sourceId ||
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
      bar.firstEventAt !== startAt + (index ? 1000 : 60_000) ||
      bar.lastEventAt !== endAt ||
      !isMarketTime(availableAt) ||
      availableAt < endAt ||
      availableAt > snapshot.decisionAt ||
      ![open, high, low, close].every(positive) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      (!index && (bar.volumeUnit !== 'BTC' || !Number.isFinite(volume) || volume < 0))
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
      volume: index ? null : volume,
      volumeUnit: index ? null : 'BTC',
    });
  }
  return [...slots.values()].filter(Boolean).sort((a, b) => a.startAt - b.startAt);
};

const isAvailableIndexRow = (row, market) =>
  row?.sourceId === 'cf-brti' &&
  row.instrument === 'BRTI' &&
  row.currency === 'USD' &&
  isMarketTime(row.eventAt) &&
  isMarketTime(row.receivedAt) &&
  isMarketTime(row.availableAt) &&
  row.eventAt <= row.receivedAt &&
  row.receivedAt <= row.availableAt &&
  row.availableAt <= market.decisionAt &&
  (row.provenance === undefined || row.provenance === market.provenance);

const isIndexPrice = (row) =>
  row.kind === 'reference' &&
  !row.repeatOfPreviousValue &&
  row.eventAt % 1000 === 0 &&
  (typeof row.price === 'number' ||
    (typeof row.price === 'string' && /^\d+(\.\d+)?$/.test(row.price))) &&
  positive(Number(row.price));

// An index can have usable prices before a complete chart bar exists. Only the
// pre-round predictor needs the individual prices and native candles from both feeds.
const readTrendPrices = (market) => ({
  'cf-brti': (Array.isArray(market.observations) ? market.observations : [])
    .filter(
      (row) =>
        isAvailableIndexRow(row, market) &&
        isIndexPrice(row) &&
        row.eventAt > market.decisionAt - market.lookbackMs,
    )
    .map(({ price, eventAt, receivedAt, availableAt }) => ({
      price: Number(price),
      eventAt,
      receivedAt,
      availableAt,
    })),
  'coinbase-btc-usd': projectBars(market, seriesBySource['coinbase-btc-usd'], 60).map((bar) => ({
    price: bar.close,
    eventAt: bar.endAt,
    availableAt: bar.availableAt,
    open: bar.open,
    barStartsAt: bar.startAt,
  })),
});

const latestIndexPrice = (market, closedPrice) => {
  let latest = closedPrice;
  let conflicting = false;
  let gap = null;
  const observations = Array.isArray(market.observations) ? market.observations : [];
  for (const row of observations) {
    if (!isAvailableIndexRow(row, market)) continue;
    if (row.kind === 'gap' && row.reason !== 'missing_source_timestamp') {
      if (!gap || row.availableAt > gap.availableAt) gap = row;
      continue;
    }
    if (!isIndexPrice(row) || row.eventAt < latest.eventAt) continue;
    const price = Number(row.price);
    if (row.eventAt === latest.eventAt) {
      if (price !== latest.price) conflicting = true;
      else if (row.availableAt < latest.availableAt)
        latest = { ...latest, availableAt: row.availableAt };
    } else {
      conflicting = false;
      latest = { price, eventAt: row.eventAt, availableAt: row.availableAt };
    }
  }
  if (conflicting) return { anchor: null, reason: 'conflicting_chart_reference' };
  if (gap && (latest.eventAt < gap.eventAt || latest.availableAt <= gap.availableAt))
    return { anchor: null, reason: 'chart_reference_gap' };
  return { anchor: latest, reason: null };
};

const hasCurrentClose = (decisionAt, endAt, width) => {
  const expectedEnd = Math.floor(decisionAt / width) * width;
  return (
    endAt === expectedEnd || (expectedEnd - endAt === width && decisionAt - expectedEnd < 5000)
  );
};

// The structure classifier needs seven consecutive closed bars. Prefer a
// source that can describe a chart when the other has only just appeared.
const hasWarmChart = ({ snapshot, anchor }) =>
  anchor &&
  marketIntervals.some((interval) => {
    const tail = snapshot.bars[interval].slice(-7);
    return (
      interval <= 900 &&
      tail.length === 7 &&
      hasCurrentClose(snapshot.decisionAt, tail[6].endAt, interval * 1000) &&
      tail.every((bar, i) => i === 0 || bar.startAt === tail[i - 1].endAt)
    );
  });

const projectSeries = (market, series) => {
  const { decisionAt, lookbackMs, provenance } = market;
  const bars = Object.fromEntries(marketIntervals.map((n) => [n, projectBars(market, series, n)]));
  const disputes = Array.isArray(market.disputedPriceEvents)
    ? market.disputedPriceEvents
        .filter(
          (row) =>
            row?.sourceId === series.sourceId &&
            isMarketTime(row.eventAt) &&
            !(row.eventAt % (series.construction === 'index-seconds' ? 1000 : 60_000)) &&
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
  const snapshot = {
    schemaVersion: 'market-snapshot-v1',
    decisionAt,
    lookbackMs,
    provenance,
    bars,
    ...(disputes.length ? { disputedPriceEvents: disputes } : {}),
  };
  const baseSeconds = series.construction === 'index-seconds' ? 5 : 60;
  const close = bars[baseSeconds].at(-1);
  if (!close) return { decisionAt, snapshot, series, anchor: null, reason: 'missing_chart_bars' };
  const closedPrice = { price: close.close, eventAt: close.endAt, availableAt: close.availableAt };
  const selected =
    baseSeconds === 5
      ? latestIndexPrice(market, closedPrice)
      : { anchor: closedPrice, reason: null };
  const { anchor, reason } = selected;
  if (!anchor) return { decisionAt, snapshot, series, anchor, reason };
  if (
    !hasCurrentClose(decisionAt, close.endAt, baseSeconds * 1000) ||
    (baseSeconds === 5 && decisionAt - anchor.eventAt > 5000)
  )
    return { decisionAt, snapshot, series, anchor: null, reason: 'stale_chart_price' };
  return { decisionAt, snapshot, series, anchor, reason: null };
};

/** One chronological observer retains actual REST publication vintages. Recorded
 * snapshots already carry their own source bar vintages. The anchor is the latest
 * eligible BRTI price or the last closed native Coinbase candle's close.
 * @param {number} [lookbackMs] REST history window. Recorded snapshots carry their own lookback.
 * @param {boolean} [captureTrendPrices] Retain access to the underlying trend observations.
 * @returns {(input?: ChartPriceRequest|RecordedChartSnapshot) => PreparedChartInput}
 */
export const createChartPriceInput = (lookbackMs, captureTrendPrices = false) => {
  const observeHistory = createChartPriceHistory(lookbackMs);
  let previousAt = null;
  return (input = {}) => {
    if (!input || typeof input !== 'object') return empty(null, 'invalid_chart_cutoff');
    /** @type {ChartPriceRequest} */
    const request = 'schemaVersion' in input ? {} : input;
    const recorded = 'schemaVersion' in input ? input : request.snapshot;
    const decisionAt = request.asOf ?? request.now ?? recorded?.decisionAt;
    if (!isMarketTime(decisionAt)) return empty(null, 'invalid_chart_cutoff');
    if (previousAt !== null && decisionAt < previousAt)
      return empty(decisionAt, 'out_of_order_chart_cutoff');
    if (request.sourceId !== undefined && !Object.hasOwn(seriesBySource, request.sourceId))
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
    if (request.sourceId) return projectSeries(market, seriesBySource[request.sourceId]);
    const index = projectSeries(market, seriesBySource['cf-brti']);
    let selected = index;
    if (!hasWarmChart(index)) {
      const spot = projectSeries(market, seriesBySource['coinbase-btc-usd']);
      if (
        (!index.anchor || hasWarmChart(spot)) &&
        (spot.anchor || spot.reason === 'stale_chart_price')
      )
        selected = spot;
    }
    return captureTrendPrices
      ? { ...selected, readTrendPrices: () => readTrendPrices(market) }
      : selected;
  };
};

/** Prepare one independently observed cutoff. Repeated polls use createChartPriceInput.
 * @param {ChartPriceRequest|RecordedChartSnapshot} input @returns {PreparedChartInput} */
export const prepareChartPriceInput = (input) => createChartPriceInput()(input);
