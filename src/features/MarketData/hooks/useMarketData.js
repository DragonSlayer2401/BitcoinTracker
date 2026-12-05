import { useMemo } from 'react';
import { useGetKalshiMarketsQuery } from '@/services/kalshi/kalshi.api';
import useCoinbaseMarketData from '../features/MarketFeeds/hooks/useCoinbaseMarketData';
import { useStructureHistory } from '@/services/marketStructureHistory/marketStructureHistory.api';
import { getCoinbaseChartData } from '../features/PriceChart/utils/coinbaseChart.utils';
import { selectDashboardPrice } from '../utils/dashboardPrice.utils';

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
  const evaluatedAt = now > 0 ? Math.max(now, Date.now()) : now;
  const coinbase = useCoinbaseMarketData(now);
  const spotHistory = useStructureHistory('coinbase-btc-usd');
  const structureHistory = useMemo(
    () => ({
      'coinbase-btc-usd': spotHistory.currentData && {
        ...spotHistory.currentData,
        availableAt: spotHistory.fulfilledTimeStamp,
      },
    }),
    [spotHistory.currentData, spotHistory.fulfilledTimeStamp],
  );
  const coinbaseData = useMemo(
    () =>
      getCoinbaseChartData({
        ...coinbase,
        now: evaluatedAt,
        isQuoteFresh: coinbase.isQuoteFresh && !coinbase.hasQuoteError,
        history: structureHistory['coinbase-btc-usd'],
      }),
    [
      coinbase.candles,
      coinbase.ticker,
      coinbase.tickerSource,
      coinbase.tickerAvailableAt,
      coinbase.candlesAvailableAt,
      coinbase.isQuoteFresh,
      coinbase.hasQuoteError,
      structureHistory,
      evaluatedAt,
    ],
  );
  const dashboardPrice = selectDashboardPrice(coinbaseData);

  return {
    ...coinbase,
    structureHistory,
    kalshiMarkets,
    currentMarket,
    selectedMarket,
    hasContractError: marketsQuery.isError,
    marketAvailableAt: marketsQuery.fulfilledTimeStamp,
    coinbaseData,
    dashboardPrice,
    evaluatedAt,
  };
};

export default useMarketData;
