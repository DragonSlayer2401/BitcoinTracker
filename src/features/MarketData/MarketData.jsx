'use client';

import { useCallback, useMemo, useState } from 'react';
import BitcoinPriceSummary from './features/MarketFeeds/components/BitcoinPriceSummary';
import PriceChart from './features/PriceChart/PriceChart';
const emptyRows = [];

const MarketData = ({
  marketData,
  now,
  marketRows = emptyRows,
  roundRows = emptyRows,
  archivedSource,
  reviewEnd = null,
  roundAsOf,
  historyStatus,
  refreshHistory,
  roundSelector,
}) => {
  const { coinbaseData, dashboardPrice, evaluatedAt = now, currentMarket } = marketData;
  const reviewing = reviewEnd !== null;
  const [historyChoice, setHistoryChoice] = useState(null);
  const [storedViewport, setStoredViewport] = useState({});
  const viewport = storedViewport.reviewEnd === reviewEnd ? storedViewport : {};
  const updateViewport = useCallback(
    (change) =>
      setStoredViewport((previous) => ({
        ...(previous.reviewEnd === reviewEnd ? previous : {}),
        ...change,
        reviewEnd,
      })),
    [reviewEnd],
  );
  const windowMinutes =
    historyChoice?.reviewEnd === reviewEnd ? historyChoice.windowMinutes : reviewing ? 30 : 60;
  const displayData = useMemo(() => {
    if (!reviewing) return coinbaseData;
    return {
      ...coinbaseData,
      status: 'recorded',
      current: null,
      reason: null,
      isFresh: false,
      candles: coinbaseData?.candles?.filter((candle) => candle.endTime <= reviewEnd) ?? [],
      readings: coinbaseData?.readings?.filter((reading) => reading.time <= reviewEnd) ?? [],
    };
  }, [coinbaseData, reviewing, reviewEnd]);
  const archivedTarget = roundRows.find((row) => row.kind === 'contract-target')?.geometry.points[0]
    ?.price;
  let emptyMessage;
  if (reviewing && archivedSource && archivedSource !== 'coinbase-btc-usd')
    emptyMessage =
      'This round was recorded on a different price feed. Its original call is available in the forecast journal.';
  else if (reviewing && historyStatus === 'loading')
    emptyMessage = 'Loading recorded round markings…';
  else if (reviewing && historyStatus === 'missing')
    emptyMessage = 'No opening analysis was recorded for this round.';
  else if (!reviewing && !marketRows.length && !roundRows.length)
    emptyMessage = 'Waiting for chart evidence on this price feed.';
  return (
    <>
      <BitcoinPriceSummary price={dashboardPrice} compact />
      <PriceChart
        chartData={displayData}
        target={reviewing ? (archivedTarget ?? null) : (currentMarket?.target ?? null)}
        deadline={reviewing ? reviewEnd : (currentMarket?.expiresAt ?? null)}
        now={reviewing ? reviewEnd : evaluatedAt}
        reviewing={reviewing}
        historyWindow={windowMinutes}
        viewport={viewport}
        onViewportChange={updateViewport}
        onHistoryWindowChange={(minutes) => setHistoryChoice({ reviewEnd, windowMinutes: minutes })}
        roundAsOf={roundAsOf}
        marketRows={marketRows}
        roundRows={roundRows}
        emptyMessage={emptyMessage}
        contextControls={
          <div className="chart-context-controls">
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
