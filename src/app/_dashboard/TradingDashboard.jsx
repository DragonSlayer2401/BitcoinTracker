'use client';

import { useMemo, useState } from 'react';
import { Alert, Button, Container } from 'react-bootstrap';
import Icon from '@/components/Icon';
import useClock from '@/hooks/useClock';
import useMarketData from '@/features/MarketData/hooks/useMarketData';
import MarketData from '@/features/MarketData/MarketData';
import SimulatedTrading from '@/features/SimulatedTrading/SimulatedTrading';
import useConfiguredChartModel from '@/features/Forecasting/features/TechnicalForecast/hooks/useConfiguredChartModel';
import Forecasting from '@/features/Forecasting/Forecasting';
import useOpeningRound from '@/features/Forecasting/features/RoundForecast/hooks/useOpeningRound';
import useRoundMonitoring from '@/features/Forecasting/features/RoundForecast/hooks/useRoundMonitoring';
import useRoundChartHistory from '@/features/Forecasting/features/RoundForecast/hooks/useRoundChartHistory';
import ChartRoundSelector from '@/features/Forecasting/features/RoundForecast/components/ChartRoundSelector';
import { openingRoundDurationMs } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { chartPriceSeries } from '@/features/Forecasting/features/TechnicalForecast/utils/chartPriceInput.utils';
import { matchesAnnotationSeries } from '@/features/Forecasting/features/ChartAnnotations/utils/chartAnnotationContract.utils';
import useLiveChartForecast from '@/features/Forecasting/features/LiveEstimates/hooks/useLiveChartForecast';
import TrackerHeader from './TrackerHeader';
import Methodology from './Methodology';
import './TradingDashboard.scss';

const TradingDashboard = () => {
  const now = useClock();
  const [preferredTicker, setPreferredTicker] = useState(null);
  const marketData = useMarketData({ now, preferredTicker });
  const opening = useOpeningRound(now, marketData.selectedMarket?.startsAt);
  const monitoring = useRoundMonitoring(now, marketData.selectedMarket?.startsAt);
  const chartModel = useConfiguredChartModel();
  const [reviewStart, setReviewStart] = useState(null);
  const roundHistory = useRoundChartHistory({ now, startsAt: reviewStart });
  const { issue, projection, getAnnotations } = useLiveChartForecast({
    now,
    marketData,
    kalshiMarket: marketData.selectedMarket,
    model: chartModel.model,
    modelAvailableAt: chartModel.modelAvailableAt,
  });
  const liveAnnotations = useMemo(
    () => (reviewStart === null ? getAnnotations?.() : null),
    [getAnnotations, reviewStart],
  );
  const chartSources = useMemo(() => {
    const forSource = (bundle, series) =>
      bundle?.provenance === 'original-recording' && matchesAnnotationSeries(bundle.series, series)
        ? bundle.annotations
        : [];
    return Object.fromEntries(
      Object.entries(chartPriceSeries).map(([key, series]) => [
        key,
        {
          market: forSource(liveAnnotations, series),
          round: forSource(roundHistory.snapshot, series),
        },
      ]),
    );
  }, [liveAnnotations, roundHistory.snapshot]);
  const liveSource = liveAnnotations?.series?.sourceId;
  const roundSource = roundHistory.snapshot?.series?.sourceId;
  const analysisSource = chartSources[liveSource]?.market.length
    ? liveSource
    : (roundSource ?? liveSource);
  const {
    hasStreamTicker,
    hasRequestError,
    isRefreshing,
    refreshMarketData,
    benchmarkData,
    currentMarket,
    hasContractError,
  } = marketData;

  return (
    <div className="bitcoin-tracker">
      <a className="skip-link" href="#main-content">
        Skip to tracker
      </a>
      <main id="main-content" tabIndex={-1}>
        <Container fluid className="tracker-container">
          <TrackerHeader now={now} benchmarkData={benchmarkData} hasStreamTicker={hasStreamTicker}>
            <SimulatedTrading market={currentMarket} now={now} hasMarketError={hasContractError} />
          </TrackerHeader>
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
            <div className="market-panel dashboard-panel">
              <MarketData
                marketData={marketData}
                now={now}
                chartSources={chartSources}
                analysisSource={analysisSource}
                reviewEnd={reviewStart === null ? null : reviewStart + openingRoundDurationMs}
                roundAsOf={roundHistory.snapshot?.asOf}
                historyStatus={roundHistory.status}
                refreshHistory={roundHistory.refresh}
                roundSelector={
                  <ChartRoundSelector now={now} value={reviewStart} onChange={setReviewStart} />
                }
              />
            </div>
            <Forecasting
              now={now}
              opening={opening}
              monitoring={monitoring}
              marketData={marketData}
              onSelectMarket={setPreferredTicker}
              estimates={{
                chartIssue: issue,
                chartSettlement: projection,
                chartModelStatus: chartModel.status,
              }}
            />
            <Methodology />
          </div>
        </Container>
      </main>
    </div>
  );
};

export default TradingDashboard;
