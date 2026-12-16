import { useMemo } from 'react';
import { analyzeMarketRegime, applyRegimePressure } from '../utils/marketRegime.utils';

const useMarketRegime = (marketData, pressure) => {
  const { evaluatedAt, candles, candlesReceivedAt, candlesAvailableAt, structureHistory } =
    marketData;
  // A new trade doesn't close a candle. Refresh the indicator history only
  // on a new minute or publication, while pressure can expire between closes.
  const minute = Math.floor(evaluatedAt / 60_000);
  const candlesReady = candlesAvailableAt <= evaluatedAt;
  const historyReady = structureHistory?.['coinbase-btc-usd']?.availableAt <= evaluatedAt;
  const history = useMemo(
    () =>
      analyzeMarketRegime({
        cutoff: evaluatedAt,
        allowPreviousClose: true,
        marketData: { candles, candlesReceivedAt, candlesAvailableAt, structureHistory },
      }),
    [
      minute,
      candles,
      candlesReceivedAt,
      candlesAvailableAt,
      structureHistory,
      candlesReady,
      historyReady,
    ],
  );
  if (history.delayed || history.current?.volatility !== 'extreme' || !pressure) return history;
  return {
    ...history,
    cutoff: evaluatedAt,
    current: applyRegimePressure(history.current, pressure, evaluatedAt),
  };
};

export default useMarketRegime;
