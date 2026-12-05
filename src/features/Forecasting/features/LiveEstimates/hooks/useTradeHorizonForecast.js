import { useGetCoinbaseTradeForecastQuery } from '@/services/coinbase/coinbase.api';
import {
  hasCurrentChartEvidence,
  tradeForecastHorizons,
} from '../../TechnicalForecast/utils/chartHorizonReport.utils';

export const getDisplayHorizon = (selected, settlement) =>
  selected ??
  (settlement?.quality === 'coinbase-close-projection' ? settlement.horizonSeconds : 60);

export const useTradeHorizonForecast = (issue, selected, settlement, now) => {
  const seconds = getDisplayHorizon(selected, settlement);
  const primary = issue?.forecasts.find((row) => row.horizonSeconds === seconds);
  const skip =
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    !tradeForecastHorizons.includes(seconds) ||
    hasCurrentChartEvidence(primary);
  const { data, isError, fulfilledTimeStamp } = useGetCoinbaseTradeForecastQuery(undefined, {
    skip: Boolean(skip),
    pollingInterval: 2000,
  });
  return skip
    ? null
    : {
        issue: data?.issue,
        validUntil: data?.validUntil,
        availableAt: fulfilledTimeStamp,
        reason: isError ? 'The recent Coinbase trade request failed.' : data?.reason,
      };
};
