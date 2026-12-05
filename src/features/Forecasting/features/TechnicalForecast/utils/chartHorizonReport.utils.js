import {
  isCoinbaseMinuteSeries,
  matchesObservedPriceSeries,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { readCoinbaseIssueTrade } from '@/features/MarketData/utils/coinbaseTrade.utils';

export const tradeForecastHorizons = [15, 30, 60];
const usable = (row) => ['issued', 'uncertain'].includes(row?.status);
export const hasCurrentChartEvidence = (row) => usable(row) && row.recentMovement !== false;

export const readTradeForecastAnchor = ({ issue, validUntil }, availableAt, now) => {
  const trade = readCoinbaseIssueTrade(issue, availableAt, now);
  return trade && Number.isSafeInteger(validUntil) && now < validUntil && now - trade.time < 10_000
    ? trade
    : null;
};

const belongsToPrices = (row, construction, provenance) => {
  const matches = (price) =>
    matchesObservedPriceSeries(price, 'coinbase-btc-usd', construction, provenance);
  return (
    matches(row) && (!row.series || matches(row.series)) && (!row.anchor || matches(row.anchor))
  );
};

// The aggregate report never becomes a chart input. Each row carries the price
// series, original anchor and cutoff that actually produced its own forecast.
export const getHorizonForecasts = (issue, tradeQuote, tradeAvailableAt) => {
  if (
    !belongsToPrices(issue, 'native-minutes', issue?.provenance) ||
    (issue.series && !isCoinbaseMinuteSeries(issue.series))
  )
    return [];
  const trades =
    issue.provenance === 'original-recording' &&
    tradeQuote &&
    readTradeForecastAnchor(tradeQuote, tradeAvailableAt, issue.decisionAt)
      ? tradeQuote.issue
      : null;
  return issue.forecasts
    .filter((row) => belongsToPrices(row, 'native-minutes', issue.provenance))
    .map((row) => {
      let source = issue,
        forecast = row;
      if (
        !hasCurrentChartEvidence(forecast) &&
        tradeForecastHorizons.includes(row.horizonSeconds)
      ) {
        const tape = trades?.forecasts.find((item) => item.horizonSeconds === row.horizonSeconds);
        if (
          belongsToPrices(tape, 'trade-history', trades?.provenance) &&
          usable(tape) &&
          tape.intervalSeconds > 0 &&
          tape.intervalSeconds <= tape.horizonSeconds
        ) {
          source = trades;
          forecast = tape;
        }
      }
      return {
        ...forecast,
        series: source.series,
        anchor: source.anchor,
        decisionAt: source.decisionAt,
        provenance: source.provenance,
        ...(source === trades && {
          availableAt: tradeAvailableAt,
          validUntil: tradeQuote.validUntil,
        }),
      };
    });
};
