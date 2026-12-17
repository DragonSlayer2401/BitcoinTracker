'use client';

import { useMemo, useState } from 'react';
import { Alert, Button, Container } from 'react-bootstrap';
import Icon from '@/components/Icon';
import useClock from '@/hooks/useClock';
import useMarketData from '@/features/MarketData/hooks/useMarketData';
import MarketData from '@/features/MarketData/MarketData';
import useConfiguredChartModel from '@/features/Forecasting/features/TechnicalForecast/hooks/useConfiguredChartModel';
import Forecasting from '@/features/Forecasting/Forecasting';
import useOpeningRound from '@/features/Forecasting/features/RoundForecast/hooks/useOpeningRound';
import useRoundMonitoring from '@/features/Forecasting/features/RoundForecast/hooks/useRoundMonitoring';
import useRoundChartHistory from '@/features/Forecasting/features/RoundForecast/hooks/useRoundChartHistory';
import ChartRoundSelector from '@/features/Forecasting/features/RoundForecast/components/ChartRoundSelector';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { chartPriceSeries } from '@/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils';
import { matchesAnnotationSeries } from '@/features/Forecasting/features/ChartAnnotations/utils/chartAnnotationContract.utils';
import { createRegimeChartAnnotations } from '@/features/Forecasting/features/ChartAnnotations/utils/regimeChartAnnotations.utils';
import { createContextualChartAnnotations } from '@/features/Forecasting/features/ChartAnnotations/utils/contextualChartAnnotations.utils';
import useMarketRegime from '@/features/Forecasting/features/MarketRegime/hooks/useMarketRegime';
import useLiveChartForecast from '@/features/Forecasting/features/LiveEstimates/hooks/useLiveChartForecast';
import { useTradeHorizonForecast } from '@/features/Forecasting/features/LiveEstimates/hooks/useTradeHorizonForecast';
import TrackerHeader from './TrackerHeader';
import ForecastJournal from '@/features/ForecastResearch/features/ForecastJournal/ForecastJournal';
import TrainingProgress from '@/features/ForecastResearch/features/ProbabilisticLearning/components/TrainingProgress';
import './TradingDashboard.scss';

const TradingDashboard = () => {
  const now = useClock();
  const [preferredTicker, setPreferredTicker] = useState(null);
  const [selectedHorizon, setSelectedHorizon] = useState(null);
  const marketData = useMarketData({ now, preferredTicker });
  const opening = useOpeningRound(now, marketData.selectedMarket?.startsAt);
  const monitoring = useRoundMonitoring(now, marketData.selectedMarket?.startsAt);
  const marketRegime = useMarketRegime(marketData, monitoring.regimePressure);
  const chartModel = useConfiguredChartModel();
  const [reviewStart, setReviewStart] = useState(null);
  const roundHistory = useRoundChartHistory({ now, startsAt: reviewStart });
  const { issue, projection, getAnnotations } = useLiveChartForecast({
    now,
    selectedHorizon,
    marketData,
    kalshiMarket: marketData.selectedMarket,
    model: chartModel.model,
    modelAvailableAt: chartModel.modelAvailableAt,
  });
  const tradeForecast = useTradeHorizonForecast(issue, selectedHorizon, projection, now);
  const liveAnnotations = useMemo(
    () => (reviewStart === null ? getAnnotations?.() : null),
    [getAnnotations, reviewStart],
  );
  const regimeAnnotations = useMemo(
    () => (reviewStart === null ? createRegimeChartAnnotations(marketRegime) : null),
    [marketRegime, reviewStart],
  );
  const chartRows = useMemo(() => {
    const coinbase = chartPriceSeries['coinbase-btc-usd'];
    const contextual =
      reviewStart === null ? createContextualChartAnnotations(opening.record, now) : null;
    const forChart = (bundle) =>
      bundle?.provenance === 'original-recording' &&
      matchesAnnotationSeries(bundle.series, coinbase)
        ? bundle.annotations
        : [];
    return {
      market: [
        ...forChart(liveAnnotations),
        ...forChart(regimeAnnotations),
        ...forChart(contextual),
      ],
      round: forChart(roundHistory.snapshot),
    };
  }, [liveAnnotations, regimeAnnotations, roundHistory.snapshot, reviewStart, opening.record, now]);
  const { dashboardPrice, hasRequestError, isRefreshing, refreshMarketData } = marketData;

  return (
    <div className="bitcoin-tracker">
      <a className="skip-link" href="#main-content">
        Skip to tracker
      </a>
      <main id="main-content" tabIndex={-1}>
        <Container fluid className="tracker-container">
          <TrackerHeader now={now} price={dashboardPrice} />
          {hasRequestError && (
            <Alert
              variant="warning"
              className="d-flex align-items-center justify-content-between gap-3"
            >
              <span>Coinbase market data is reconnecting.</span>
              <Button
                variant="outline-secondary"
                size="sm"
                className="flex-shrink-0"
                disabled={isRefreshing}
                onClick={refreshMarketData}
              >
                <Icon name="refresh" size={15} /> Retry
              </Button>
            </Alert>
          )}
          <div className="tracker-workspace">
            <Forecasting
              trainingProgress={<TrainingProgress />}
              selectedHorizon={selectedHorizon}
              onHorizonChange={setSelectedHorizon}
              now={now}
              opening={opening}
              monitoring={monitoring}
              marketRegime={marketRegime}
              marketData={marketData}
              onSelectMarket={setPreferredTicker}
              estimates={{
                chartIssue: issue,
                chartSettlement: projection,
                chartModelStatus: chartModel.status,
                tradeForecast,
              }}
            />
            <div className="market-panel dashboard-panel">
              <MarketData
                marketData={marketData}
                now={now}
                marketRows={chartRows.market}
                roundRows={chartRows.round}
                archivedSource={roundHistory.snapshot?.series?.sourceId}
                reviewEnd={reviewStart === null ? null : reviewStart + openingRoundDurationMs}
                roundAsOf={roundHistory.snapshot?.asOf}
                historyStatus={roundHistory.status}
                refreshHistory={roundHistory.refresh}
                roundSelector={
                  <ChartRoundSelector now={now} value={reviewStart} onChange={setReviewStart} />
                }
              />
            </div>
            <ForecastJournal />
          </div>
        </Container>
      </main>
    </div>
  );
};

export default TradingDashboard;
