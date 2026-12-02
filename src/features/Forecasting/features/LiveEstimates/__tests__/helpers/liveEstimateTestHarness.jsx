import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import useLiveChartForecast from '../../hooks/useLiveChartForecast';
import LiveEstimates from '../../LiveEstimates';

const ChartWorkflow = ({ now, markets, feed, chartModel }) => {
  const { issue, projection } = useLiveChartForecast({
    now,
    marketData: { ...feed, kalshiMarkets: markets },
    kalshiMarket: markets[0],
    model: chartModel?.model,
    modelAvailableAt: chartModel?.modelAvailableAt,
  });
  return (
    <LiveEstimates
      estimates={{
        chartIssue: issue,
        chartSettlement: projection,
        chartModelStatus: chartModel?.status,
      }}
    />
  );
};

export const renderLiveEstimates = ({ now, markets, feedOverrides, chartModel }) => {
  const user = userEvent.setup();
  const view = render(
    <ChartWorkflow now={now} markets={markets} feed={feedOverrides} chartModel={chartModel} />,
  );
  return {
    user,
    unmount: view.unmount,
    update: (time, { markets: currentMarkets = markets, ...feed }) =>
      view.rerender(
        <ChartWorkflow now={time} markets={currentMarkets} feed={feed} chartModel={chartModel} />,
      ),
  };
};
