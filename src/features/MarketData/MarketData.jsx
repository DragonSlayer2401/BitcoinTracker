'use client';

import { useId, useMemo, useState } from 'react';
import SearchableSelect from '@/components/SearchableSelect';
import BitcoinPriceSummary from './features/MarketFeeds/components/BitcoinPriceSummary';
import PriceChart from './features/PriceChart/PriceChart';
import { getCoinbaseChartData } from './features/PriceChart/utils/coinbaseChart.utils';

const sourceLabels = { 'coinbase-btc-usd': 'Coinbase BTC/USD', 'cf-brti': 'CF Benchmarks BRTI' };
const sourceOptions = [
  { value: 'auto', label: 'Follow analysis' },
  ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label })),
];
const emptyRows = [];

const MarketData = ({
  marketData,
  now,
  chartSources,
  analysisSource,
  reviewEnd = null,
  roundAsOf,
  historyStatus,
  refreshHistory,
  roundSelector,
}) => {
  const [preferredSource, setPreferredSource] = useState('auto');
  const sourceId = useId();
  const { benchmarkData, candles, ticker, isQuoteFresh, hasQuoteError, currentMarket } = marketData;
  const { chartData, evaluatedAt } = useMemo(() => {
    // A socket update can arrive between clock ticks; evaluate it against the actual current time.
    const evaluatedAt = Number.isFinite(now) && now > 0 ? Math.max(now, Date.now()) : now;
    return {
      chartData: getCoinbaseChartData({
        candles,
        ticker,
        now: evaluatedAt,
        isQuoteFresh: isQuoteFresh && !hasQuoteError,
      }),
      evaluatedAt,
    };
  }, [candles, ticker, now, isQuoteFresh, hasQuoteError]);
  const reviewing = reviewEnd !== null;
  const autoSource = Object.hasOwn(sourceLabels, analysisSource)
    ? analysisSource
    : chartData.candles.length || !benchmarkData?.readings?.length
      ? 'coinbase-btc-usd'
      : 'cf-brti';
  const source = preferredSource === 'auto' ? autoSource : preferredSource;
  const isCoinbase = source === 'coinbase-btc-usd';
  const data = isCoinbase ? chartData : benchmarkData;
  const displayData = useMemo(() => {
    if (!reviewing) return data;
    return {
      ...data,
      status: 'recorded',
      current: null,
      reason: null,
      isFresh: false,
      candles: data?.candles?.filter((candle) => candle.endTime <= reviewEnd) ?? [],
      readings: data?.readings?.filter((reading) => reading.time <= reviewEnd) ?? [],
    };
  }, [data, reviewing, reviewEnd]);
  const rows = chartSources?.[source];
  const roundRows = rows?.round ?? emptyRows;
  const archivedTarget = roundRows.find((row) => row.kind === 'contract-target')?.geometry.points[0]
    ?.price;
  let emptyMessage;
  if (analysisSource && source !== analysisSource && sourceLabels[analysisSource])
    emptyMessage =
      'This analysis uses ' +
      sourceLabels[analysisSource] +
      '. Choose Follow analysis to see its markings.';
  else if (reviewing && historyStatus === 'loading')
    emptyMessage = 'Loading recorded round markings…';
  else if (reviewing && historyStatus === 'missing')
    emptyMessage = 'No opening analysis was recorded for this round.';
  else if (!reviewing && !rows?.market.length && !roundRows.length)
    emptyMessage = 'Waiting for chart evidence on this price feed.';
  return (
    <>
      <BitcoinPriceSummary benchmarkData={benchmarkData} compact />
      <PriceChart
        chartData={isCoinbase ? displayData : undefined}
        benchmarkData={isCoinbase ? undefined : displayData}
        target={reviewing ? (archivedTarget ?? null) : (currentMarket?.target ?? null)}
        deadline={reviewing ? reviewEnd : (currentMarket?.expiresAt ?? null)}
        now={reviewing ? reviewEnd : evaluatedAt}
        reviewing={reviewing}
        roundAsOf={roundAsOf}
        marketRows={rows?.market ?? emptyRows}
        roundRows={roundRows}
        emptyMessage={emptyMessage}
        contextControls={
          <div className="chart-context-controls">
            <div className="chart-context-field">
              <label htmlFor={sourceId}>Price source</label>
              <SearchableSelect
                compact
                inputId={sourceId}
                className="chart-source-select"
                options={sourceOptions}
                value={sourceOptions.find((option) => option.value === preferredSource)}
                onChange={(option) => setPreferredSource(option.value)}
              />
            </div>
            {roundSelector}
            {historyStatus === 'error' && (
              <span role="status">
                Round history could not refresh.{' '}
                <button type="button" className="btn btn-chart" onClick={refreshHistory}>
                  Retry history
                </button>
              </span>
            )}
          </div>
        }
      />
    </>
  );
};

export default MarketData;
