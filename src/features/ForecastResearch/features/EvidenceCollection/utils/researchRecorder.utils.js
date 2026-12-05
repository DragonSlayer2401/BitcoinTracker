import {
  getKalshiContract,
  getKalshiOutcome,
  isKalshiContract,
  isSameKalshiContract,
  isVerifiedKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';

import {
  isCoinbaseMinuteSeries,
  matchesMarketIdentity,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const stateVersion = 'chart-collector-state-v1';
export const chartCollectorEventVersion = 'chart-collector-event-v1';
export const isChartRecorderId = (value) =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const minute = 60_000;
const validTime = (value) => Number.isSafeInteger(value) && value > 0;
const eventFields = [
  'version',
  'recorderId',
  'eventId',
  'event',
  'contractTicker',
  'recordedAt',
  'contract',
];
const outcomeFields = new Set([...eventFields, 'outcome']);
const forecastFields = new Set([...eventFields, 'chartIssue', 'settlement', 'horizonForecasts']);
const isCoinbaseSeries = (series) =>
  isCoinbaseMinuteSeries(series) ||
  (series?.sourceId === 'coinbase-btc-usd' &&
    series.instrument === 'BTC-USD' &&
    series.currency === 'USD' &&
    series.construction === 'trade-history' &&
    matchesMarketIdentity(series, 'coinbase-btc-usd'));
const isCoinbaseForecast = (forecast) =>
  matchesMarketIdentity(forecast, 'coinbase-btc-usd') &&
  (forecast.anchor == null || matchesMarketIdentity(forecast.anchor, 'coinbase-btc-usd')) &&
  (forecast.series == null || isCoinbaseSeries(forecast.series));

export const isChartCollectorEvent = (row, recorderId) => {
  if (
    !isChartRecorderId(recorderId) ||
    row?.recorderId !== recorderId ||
    row.version !== chartCollectorEventVersion ||
    !validTime(row.recordedAt) ||
    !isKalshiContract(row.contract) ||
    row.contractTicker !== row.contract.ticker
  )
    return false;
  const prefix = `chart:${recorderId}:${row.contractTicker}:`;
  if (row.event === 'outcome')
    return (
      Object.keys(row).every((key) => outcomeFields.has(key)) &&
      row.eventId === prefix + 'outcome' &&
      isVerifiedKalshiOutcome(row.outcome, row.contract, row.recordedAt)
    );
  const { settlement } = row;
  if (
    !Object.keys(row).every((key) => forecastFields.has(key)) ||
    settlement?.version !== 'coinbase-close-estimate-v1' ||
    settlement.sourceId !== 'coinbase-btc-usd' ||
    !matchesMarketIdentity(settlement, 'coinbase-btc-usd') ||
    !isCoinbaseSeries(row.chartIssue?.series) ||
    !isCoinbaseForecast(row.chartIssue) ||
    !Array.isArray(row.chartIssue.forecasts) ||
    !row.chartIssue.forecasts.every(isCoinbaseForecast) ||
    (row.horizonForecasts !== undefined &&
      (!Array.isArray(row.horizonForecasts) ||
        !row.horizonForecasts.every(
          (forecast) => forecast?.series && isCoinbaseForecast(forecast),
        )))
  )
    return false;
  const { probabilityYes, probabilityNo } = settlement;
  const hasNoProbabilities = probabilityYes === null && probabilityNo === null;
  const hasProbabilities =
    [probabilityYes, probabilityNo].every((p) => Number.isFinite(p) && p >= 0 && p <= 1) &&
    Math.abs(probabilityYes + probabilityNo - 1) <= 1e-9;
  const validEstimate =
    settlement.status === 'unavailable'
      ? hasNoProbabilities
      : settlement.status === 'available' &&
        settlement.contractTicker === row.contractTicker &&
        settlement.target === row.contract.target &&
        settlement.quality === 'coinbase-close-projection' &&
        Number.isFinite(settlement.expectedSpotClose) &&
        settlement.expectedSpotClose > 0 &&
        (hasProbabilities || hasNoProbabilities);
  return (
    row.event === 'forecast' &&
    validEstimate &&
    row.eventId === prefix + 'forecast:' + Math.floor(row.recordedAt / minute) &&
    row.contract.startsAt <= row.recordedAt &&
    row.recordedAt < row.contract.expiresAt &&
    row.chartIssue?.schemaVersion === 'chart-price-forecast-v2' &&
    row.chartIssue.decisionAt === row.recordedAt &&
    row.settlement.cutoff === row.recordedAt &&
    (row.settlement.contractTicker === null || row.settlement.contractTicker === row.contractTicker)
  );
};

const isRecorderState = (state, recorderId) =>
  state?.version === stateVersion &&
  state.recorderId === recorderId &&
  Array.isArray(state.markets) &&
  new Set(state.markets.map((row) => row?.contract?.ticker)).size === state.markets.length &&
  state.markets.every(
    (row) =>
      isKalshiContract(row?.contract) &&
      Number.isSafeInteger(row.lastMinute) &&
      row.lastMinute >= Math.floor(row.contract.startsAt / minute) &&
      row.lastMinute <= Math.floor((row.contract.expiresAt - 1) / minute),
  );

/** Record the first available issue in a contract minute. An offline minute has no replacement.
 * Original issue and settlement payloads are persisted together before a retry or clock advance. */
export const createResearchRecorder = ({ recorderId, state, pendingRows = [] }) => {
  if (
    !isChartRecorderId(recorderId) ||
    !pendingRows.every((row) => isChartCollectorEvent(row, recorderId)) ||
    new Set(pendingRows.map((row) => row.eventId)).size !== pendingRows.length ||
    (state !== null && !isRecorderState(state, recorderId))
  )
    throw new Error('Chart recorder state is invalid; the original file was retained.');
  const current = state ?? { version: stateVersion, recorderId, markets: [] };
  const advance = ({
    now,
    market,
    chartIssue,
    settlement,
    readHorizonForecasts,
    outcomes = [],
  }) => {
    if (!validTime(now)) throw new Error('A valid chart recording time is required.');
    const markets = new Map(current.markets.map((row) => [row.contract.ticker, row]));
    const rows = [];
    for (const value of outcomes) {
      const saved = markets.get(value?.ticker);
      if (!saved || !isSameKalshiContract(value, saved.contract)) continue;
      const outcome = getKalshiOutcome(value, now);
      if (!outcome) continue;
      const contract = saved.contract;
      rows.push({
        version: chartCollectorEventVersion,
        recorderId,
        eventId: `chart:${recorderId}:${contract.ticker}:outcome`,
        event: 'outcome',
        contractTicker: contract.ticker,
        recordedAt: now,
        contract,
        outcome,
      });
      markets.delete(contract.ticker);
    }
    const contract = getKalshiContract(market);
    const bucket = Math.floor(now / minute);
    if (
      contract &&
      ['open', 'active'].includes(market.status) &&
      validTime(market.receivedAt) &&
      market.receivedAt <= now &&
      now - market.receivedAt <= minute &&
      contract.startsAt <= now &&
      now < contract.expiresAt &&
      chartIssue?.schemaVersion === 'chart-price-forecast-v2' &&
      chartIssue.decisionAt === now &&
      settlement?.version === 'coinbase-close-estimate-v1' &&
      settlement.cutoff === now &&
      (settlement.contractTicker === null || settlement.contractTicker === contract.ticker)
    ) {
      const saved = markets.get(contract.ticker);
      if (!saved || (isSameKalshiContract(contract, saved.contract) && bucket > saved.lastMinute)) {
        const event = {
          version: chartCollectorEventVersion,
          recorderId,
          eventId: `chart:${recorderId}:${contract.ticker}:forecast:${bucket}`,
          event: 'forecast',
          contractTicker: contract.ticker,
          recordedAt: now,
          contract,
          chartIssue,
          ...(readHorizonForecasts && { horizonForecasts: readHorizonForecasts() }),
          settlement,
        };
        if (isChartCollectorEvent(event, recorderId)) {
          markets.set(contract.ticker, { contract, lastMinute: bucket });
          rows.push(event);
        }
      }
    }
    return {
      state: { version: stateVersion, recorderId, markets: [...markets.values()] },
      rows,
      status: { pendingContracts: markets.size },
    };
  };
  return { advance };
};
