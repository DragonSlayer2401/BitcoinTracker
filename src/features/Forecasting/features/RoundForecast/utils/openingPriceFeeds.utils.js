import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import { sameMonitoringSeries } from './roundStructureAssessment.utils';

const minute = 60_000;

const matchesFeed = (row, sourceId) => {
  const series = chartPriceSeries[sourceId];
  return (
    row &&
    (row.provenance === undefined || row.provenance === 'original-recording') &&
    sameMonitoringSeries({ ...series, ...row }, series)
  );
};

// Feed envelopes identify unlabeled rows. When a row also declares its own
// identity or receipt, both must agree with the envelope before either rule sees it.
export const getOpeningFeedsAtCutoff = (feeds, cutoff) => {
  const readRows = (rows, sourceId, receivedAt, availableAt, duration) => {
    if (
      !Array.isArray(rows) ||
      !isMarketTime(receivedAt) ||
      !isMarketTime(availableAt) ||
      receivedAt > availableAt ||
      availableAt > cutoff
    )
      return [];
    return rows.filter((row) => {
      if (!matchesFeed(row, sourceId) || !isMarketTime(row.time)) return false;
      const receipt = row.receivedAt ?? receivedAt;
      const arrival = row.availableAt ?? availableAt;
      return (
        isMarketTime(receipt) &&
        isMarketTime(arrival) &&
        row.time + duration <= receipt &&
        receipt <= receivedAt &&
        receipt <= arrival &&
        arrival <= availableAt
      );
    });
  };
  const spot = 'coinbase-btc-usd';
  const structureHistory = {};
  for (const [sourceId, batch] of Object.entries(feeds.structureHistory ?? {})) {
    if (
      sourceId !== spot ||
      batch?.sourceId !== sourceId ||
      !matchesFeed(batch, sourceId) ||
      !isMarketTime(batch.receivedAt) ||
      !isMarketTime(batch.availableAt) ||
      batch.receivedAt > batch.availableAt ||
      batch.availableAt > cutoff
    )
      continue;
    const minutes = readRows(batch.minutes, sourceId, batch.receivedAt, batch.availableAt, minute);
    // The persistent collector recognizes an already processed native-history batch by identity.
    structureHistory[sourceId] =
      minutes.length === batch.minutes?.length ? batch : { ...batch, minutes };
  }
  return {
    spotTicker: feeds.spotTicker,
    spotTickerAvailableAt: feeds.spotTickerAvailableAt,
    spotTrades: feeds.spotTrades,
    tradeForecast: feeds.tradeForecast,
    tradeForecastAvailableAt: feeds.tradeForecastAvailableAt,
    candlesReceivedAt: feeds.candlesReceivedAt,
    candlesAvailableAt: feeds.candlesAvailableAt,
    candles: readRows(
      feeds.candles,
      spot,
      feeds.candlesReceivedAt ?? feeds.candlesAvailableAt,
      feeds.candlesAvailableAt,
      minute,
    ),
    structureHistory,
  };
};
