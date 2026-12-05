import ChartSettlement from './components/ChartSettlement';
import IndependentChartForecast from './components/IndependentChartForecast';
import { formatPrice, formatTime } from '@/utils/format.utils';
import { outlookLabel, signedPrice } from '../../utils/outlookDisplay.utils';

const MarketPosition = ({ issue, target }) => {
  const anchor = issue?.anchor;
  const difference = anchor && Number.isFinite(target) ? anchor.price - target : null;
  const source = issue?.series?.sourceId;
  const position =
    difference == null
      ? 'Unavailable'
      : difference === 0
        ? 'At target'
        : difference > 0
          ? 'Above target'
          : 'Below target';
  const sourceLabel = source === 'coinbase-btc-usd' ? 'Coinbase BTC-USD' : outlookLabel(source);
  return (
    <section className="chart-position" aria-label="Current market position">
      <h3>Current market position</h3>
      <dl className="chart-metrics">
        <div>
          <dt>Reference price</dt>
          <dd>{formatPrice(anchor?.price)}</dd>
        </div>
        <div>
          <dt>Official target</dt>
          <dd>{formatPrice(target)}</dd>
        </div>
        <div>
          <dt>Position</dt>
          <dd>{position}</dd>
        </div>
        {difference != null && (
          <div>
            <dt>Distance to target</dt>
            <dd>{signedPrice(difference)}</dd>
          </div>
        )}
      </dl>
      <p className="chart-note">
        {anchor ? (
          <>
            {sourceLabel} · Observed {formatTime(anchor.eventAt)}
          </>
        ) : (
          'Waiting for a fresh reference price.'
        )}
      </p>
    </section>
  );
};

const LiveEstimates = ({ estimates, now, compact = false, selectedHorizon, onHorizonChange }) => {
  const { chartIssue, chartSettlement, chartModelStatus } = estimates;
  return (
    <div className="chart-live-estimates">
      {!compact && <MarketPosition issue={chartIssue} target={chartSettlement?.target} />}
      <IndependentChartForecast
        issue={chartIssue}
        now={now}
        compact={compact}
        selectedHorizon={selectedHorizon}
        onHorizonChange={onHorizonChange}
        modelStatus={chartModelStatus}
        tradeResult={estimates.tradeForecast}
        settlementHorizon={
          chartSettlement?.quality === 'coinbase-close-projection'
            ? chartSettlement.horizonSeconds
            : null
        }
      />
      {!compact && <ChartSettlement projection={chartSettlement} />}
    </div>
  );
};

export default LiveEstimates;
