import { useMemo } from 'react';
import {
  useGetKalshiChartBenchmarkQuery,
  useGetKalshiMarketsQuery,
} from '@/services/kalshi/kalshi.api';
import useCoinbaseMarketData from '../features/MarketFeeds/hooks/useCoinbaseMarketData';
import { useStructureHistory } from '@/services/marketStructureHistory/marketStructureHistory.api';
import { getBenchmarkChartData } from '../utils/benchmarkChart.utils';

const EMPTY_MARKETS = [];

const useMarketData = ({ now, preferredTicker }) => {
  const marketsQuery = useGetKalshiMarketsQuery(undefined, {
    pollingInterval: 15_000,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const kalshiMarkets = marketsQuery.data?.markets ?? EMPTY_MARKETS;
  const currentMarket =
    kalshiMarkets.find((market) => market.startsAt <= now && market.expiresAt > now) ?? null;
  const selectedMarket =
    kalshiMarkets.find((market) => market.ticker === preferredTicker && market.expiresAt > now) ??
    currentMarket ??
    kalshiMarkets.find((market) => market.expiresAt > now) ??
    null;
  const benchmarkQuery = useGetKalshiChartBenchmarkQuery(undefined, {
    pollingInterval: 2000,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const benchmark = benchmarkQuery.data?.benchmark;
  const benchmarkData = useMemo(() => getBenchmarkChartData(benchmark, now), [benchmark, now]);
  const coinbase = useCoinbaseMarketData(now);
  const spotHistory = useStructureHistory('coinbase-btc-usd');
  const indexHistory = useStructureHistory(
    'cf-brti',
    ['live', 'stale'].includes(benchmark?.status),
  );
  const structureHistory = useMemo(
    () => ({
      'coinbase-btc-usd': spotHistory.currentData && {
        ...spotHistory.currentData,
        availableAt: spotHistory.fulfilledTimeStamp,
      },
      'cf-brti': indexHistory.currentData && {
        ...indexHistory.currentData,
        availableAt: indexHistory.fulfilledTimeStamp,
      },
    }),
    [
      spotHistory.currentData,
      spotHistory.fulfilledTimeStamp,
      indexHistory.currentData,
      indexHistory.fulfilledTimeStamp,
    ],
  );

  return {
    ...coinbase,
    structureHistory,
    kalshiMarkets,
    currentMarket,
    selectedMarket,
    hasContractError: marketsQuery.isError,
    marketAvailableAt: marketsQuery.fulfilledTimeStamp,
    presentationBenchmark: benchmarkQuery.currentData?.benchmark,
    chartReferenceBatch: benchmarkQuery.currentData?.chartReferenceBatch,
    benchmarkAvailableAt: benchmarkQuery.fulfilledTimeStamp,
    hasBenchmarkError: benchmarkQuery.isError,
    benchmark,
    benchmarkData,
  };
};

export default useMarketData;
